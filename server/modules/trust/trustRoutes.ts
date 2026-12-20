import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, requireAuth, writeAuditLog } from '../shared/authMiddleware';

export const trustRouter = Router();

// Jurisdiction-configurable age thresholds (PRD Hard Constraint #8)
const JURISDICTION_AGE_THRESHOLDS: Record<string, number> = {
  GLOBAL: 16,
  US: 13,
  UK: 13,
  EU: 16,
  IN: 18,
  AU: 15,
};

export function computeIsMinor(dobString: string, jurisdiction = 'GLOBAL'): boolean {
  const dob = new Date(dobString);
  if (Number.isNaN(dob.getTime())) return false;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age--;
  }
  const threshold = JURISDICTION_AGE_THRESHOLDS[jurisdiction.toUpperCase()] ?? 16;
  return age < threshold;
}

// GET /api/v1/trust/overview — privacy, consents, guardian status, roles
trustRouter.get('/overview', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const [userRes, rolesRes, privacyRes, consentsRes, guardianRes] = await Promise.all([
      pool.query(
        'SELECT id, full_name, email, date_of_birth, jurisdiction, is_minor, guardian_verified, active_role, verification_status, city, country FROM users WHERE id = $1',
        [userId]
      ),
      pool.query('SELECT role_name, status, created_at FROM user_roles WHERE user_id = $1', [userId]),
      pool.query('SELECT * FROM privacy_settings WHERE user_id = $1', [userId]),
      pool.query('SELECT * FROM consent_records WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [userId]),
      pool.query('SELECT * FROM guardian_relationships WHERE minor_user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId]),
    ]);

    res.json({
      account: userRes.rows[0],
      roles: rolesRes.rows,
      privacy: privacyRes.rows[0] ?? null,
      consents: consentsRes.rows,
      guardian: guardianRes.rows[0] ?? null,
      jurisdictionThreshold:
        JURISDICTION_AGE_THRESHOLDS[(userRes.rows[0]?.jurisdiction || 'GLOBAL').toUpperCase()] ?? 16,
    });
  } catch (err) {
    console.error('Trust overview error:', err);
    res.status(500).json({ error: 'Failed to load trust overview.' });
  }
});

// POST /api/v1/trust/age-profile — set DOB + jurisdiction; enforces conservative minor defaults
trustRouter.post('/age-profile', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { dateOfBirth, jurisdiction = 'GLOBAL', guardianEmail } = req.body ?? {};
    if (!dateOfBirth) {
      res.status(400).json({ error: 'dateOfBirth (YYYY-MM-DD) is required.' });
      return;
    }

    const cleanJurisdiction = String(jurisdiction || 'GLOBAL').toUpperCase();
    const isMinor = computeIsMinor(String(dateOfBirth), cleanJurisdiction);

    if (isMinor && (!guardianEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(guardianEmail)))) {
      res.status(400).json({
        error: 'Parent/guardian email is required for users below the jurisdiction age threshold.',
      });
      return;
    }

    await pool.query(
      'UPDATE users SET date_of_birth = $1, jurisdiction = $2, is_minor = $3 WHERE id = $4',
      [dateOfBirth, cleanJurisdiction, isMinor, userId]
    );

    if (isMinor) {
      // Conservative minor-safe defaults
      await pool.query(
        `
        INSERT INTO privacy_settings (
          user_id, profile_visibility, messaging_policy,
          allow_ai_processing, allow_ai_voice_training, allow_marketplace, coarse_location_only
        ) VALUES ($1, 'connections', 'guardian_approved_only', FALSE, FALSE, FALSE, TRUE)
        ON CONFLICT (user_id) DO UPDATE SET
          profile_visibility = 'connections',
          messaging_policy = 'guardian_approved_only',
          allow_marketplace = FALSE,
          coarse_location_only = TRUE,
          updated_at = NOW()
        `,
        [userId]
      );

      await pool.query(
        `INSERT INTO guardian_relationships (minor_user_id, guardian_email, relationship_type, consent_granted)
         VALUES ($1, $2, 'parent', FALSE)`,
        [userId, String(guardianEmail).trim().toLowerCase()]
      );
    } else {
      await pool.query(
        `INSERT INTO privacy_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [userId]
      );
    }

    await writeAuditLog(userId, 'age_profile_updated', 'user', userId, {
      jurisdiction: cleanJurisdiction,
      isMinor,
    });

    res.json({ ok: true, isMinor, jurisdiction: cleanJurisdiction, minorSafeDefaultsApplied: isMinor });
  } catch (err) {
    console.error('Age profile error:', err);
    res.status(500).json({ error: 'Failed to update age profile.' });
  }
});

// POST /api/v1/trust/guardian-approve — guardian verifies & grants consent for minor
trustRouter.post('/guardian-approve', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { minorUserId, approve = true } = req.body ?? {};
    const targetMinorId = Number(minorUserId) || userId;

    await pool.query(
      `UPDATE guardian_relationships SET consent_granted = $1, verified_at = NOW()
       WHERE minor_user_id = $2`,
      [Boolean(approve), targetMinorId]
    );
    await pool.query(`UPDATE users SET guardian_verified = $1 WHERE id = $2`, [
      Boolean(approve),
      targetMinorId,
    ]);

    await pool.query(
      `INSERT INTO consent_records (user_id, consent_type, granted, granted_by_user_id, metadata)
       VALUES ($1, 'guardian_account_consent', $2, $3, $4)`,
      [targetMinorId, Boolean(approve), userId, JSON.stringify({ role: 'parent_guardian' })]
    );

    await writeAuditLog(userId, 'guardian_consent_recorded', 'user', targetMinorId, {
      approved: Boolean(approve),
    });

    res.json({ ok: true, minorUserId: targetMinorId, guardianVerified: Boolean(approve) });
  } catch (err) {
    console.error('Guardian approve error:', err);
    res.status(500).json({ error: 'Failed to record guardian approval.' });
  }
});

// POST /api/v1/trust/consents — record explicit ConsentRecord with audit trail
trustRouter.post('/consents', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { consentType, granted, metadata = {} } = req.body ?? {};
    const allowedTypes = new Set([
      'visibility',
      'messaging',
      'media',
      'ai_processing',
      'ai_voice_training',
      'marketplace',
      'face_voice_biometric',
      'session_recording',
    ]);

    if (!allowedTypes.has(String(consentType))) {
      res.status(400).json({ error: 'Unsupported consentType.' });
      return;
    }

    const inserted = await pool.query(
      `INSERT INTO consent_records (user_id, consent_type, granted, granted_by_user_id, metadata)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [userId, String(consentType), Boolean(granted), userId, JSON.stringify(metadata)]
    );

    // Sync privacy_settings flags where applicable
    if (consentType === 'ai_processing') {
      await pool.query(
        `INSERT INTO privacy_settings (user_id, allow_ai_processing) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET allow_ai_processing = $2, updated_at = NOW()`,
        [userId, Boolean(granted)]
      );
    } else if (consentType === 'ai_voice_training') {
      await pool.query(
        `INSERT INTO privacy_settings (user_id, allow_ai_voice_training) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET allow_ai_voice_training = $2, updated_at = NOW()`,
        [userId, Boolean(granted)]
      );
    }

    await writeAuditLog(userId, 'consent_recorded', 'consent_record', inserted.rows[0].id, {
      consentType,
      granted: Boolean(granted),
    });

    res.status(201).json({ consent: inserted.rows[0] });
  } catch (err) {
    console.error('Consent record error:', err);
    res.status(500).json({ error: 'Failed to record consent.' });
  }
});

// PUT /api/v1/trust/privacy — update field/content visibility
trustRouter.put('/privacy', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { profileVisibility = 'public', messagingPolicy = 'connections_only' } = req.body ?? {};

    // Minors cannot set open unsolicited public messaging
    const finalMessaging =
      req.authUser!.isMinor && messagingPolicy === 'everyone'
        ? 'guardian_approved_only'
        : String(messagingPolicy);

    const r = await pool.query(
      `INSERT INTO privacy_settings (user_id, profile_visibility, messaging_policy)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         profile_visibility = EXCLUDED.profile_visibility,
         messaging_policy = EXCLUDED.messaging_policy,
         updated_at = NOW()
       RETURNING *`,
      [userId, String(profileVisibility), finalMessaging]
    );
    res.json({ privacy: r.rows[0] });
  } catch (err) {
    console.error('Privacy update error:', err);
    res.status(500).json({ error: 'Failed to update privacy settings.' });
  }
});

// POST /api/v1/trust/block & /report — Trust & Safety baseline
trustRouter.post('/block', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { blockedUserId, reason = '' } = req.body ?? {};
    if (!blockedUserId || Number(blockedUserId) === userId) {
      res.status(400).json({ error: 'Valid blockedUserId is required.' });
      return;
    }
    await pool.query(
      `INSERT INTO user_blocks (blocker_id, blocked_id, reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [userId, Number(blockedUserId), String(reason)]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('Block error:', err);
    res.status(500).json({ error: 'Failed to block user.' });
  }
});

trustRouter.post('/report', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { targetType, targetId, category, details, severity = 'normal' } = req.body ?? {};
    if (!targetType || !targetId || !category || !details) {
      res.status(400).json({ error: 'targetType, targetId, category, and details are required.' });
      return;
    }
    const isSafeguarding = String(category).toLowerCase().includes('minor') || severity === 'critical';
    const slaTargetHours = isSafeguarding ? 2 : 24;

    const r = await pool.query(
      `INSERT INTO safety_reports (reporter_id, target_type, target_id, category, details, severity, sla_target_hours)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [userId, String(targetType), String(targetId), String(category), String(details), isSafeguarding ? 'critical' : String(severity), slaTargetHours]
    );
    await writeAuditLog(userId, 'safety_report_submitted', 'safety_report', r.rows[0].id, {
      category,
      slaTargetHours,
    });
    res.status(201).json({ report: r.rows[0] });
  } catch (err) {
    console.error('Report error:', err);
    res.status(500).json({ error: 'Failed to submit report.' });
  }
});
