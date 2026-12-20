import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, optionalAuth, requireAuth, requireFeatureFlag, writeAuditLog } from '../shared/authMiddleware';

export const connectRouter = Router();

const VALID_PRD_ROLES = new Set([
  'aspiring_athlete',
  'amateur_athlete',
  'pro_athlete',
  'retired_pro',
  'athlete',
  'coach',
  'analyst',
  'scout',
  'academy',
  'fan',
  'collector',
  'parent_guardian',
]);

// POST /api/v1/connect/roles/add — attach additional role to same account
connectRouter.post('/roles/add', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const roleName = String(req.body?.roleName || '').trim();
    if (!VALID_PRD_ROLES.has(roleName)) {
      res.status(400).json({ error: 'Invalid PRD role name.' });
      return;
    }

    await pool.query(
      `INSERT INTO user_roles (user_id, role_name, permissions) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, role_name) DO UPDATE SET status = 'active'`,
      [userId, roleName, JSON.stringify([`${roleName}:read`, `${roleName}:write`])]
    );
    await writeAuditLog(userId, 'role_added', 'user_role', roleName);

    const roles = await pool.query('SELECT role_name, status FROM user_roles WHERE user_id = $1', [userId]);
    res.json({ ok: true, roles: roles.rows });
  } catch (err) {
    console.error('Add role error:', err);
    res.status(500).json({ error: 'Could not add role.' });
  }
});

// POST /api/v1/connect/roles/switch — switch active role without separate login
connectRouter.post('/roles/switch', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const roleName = String(req.body?.roleName || '').trim();
    if (!VALID_PRD_ROLES.has(roleName)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }

    const hasRole = await pool.query(
      `SELECT 1 FROM user_roles WHERE user_id = $1 AND role_name = $2 AND status = 'active'`,
      [userId, roleName]
    );
    if (hasRole.rows.length === 0) {
      await pool.query(
        `INSERT INTO user_roles (user_id, role_name, permissions) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [userId, roleName, JSON.stringify([`${roleName}:read`])]
      );
    }

    await pool.query('UPDATE users SET active_role = $1 WHERE id = $2', [roleName, userId]);
    await writeAuditLog(userId, 'role_switched', 'user', userId, { activeRole: roleName });

    res.json({ ok: true, activeRole: roleName });
  } catch (err) {
    console.error('Switch role error:', err);
    res.status(500).json({ error: 'Could not switch role.' });
  }
});

// POST /api/v1/connect/follow — follow or request mutual connection
connectRouter.post('/follow', requireAuth, requireFeatureFlag('connect_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const targetId = Number(req.body?.targetUserId);
    const kind = req.body?.kind === 'connection' ? 'connection' : 'follow';
    if (!targetId || targetId === userId) {
      res.status(400).json({ error: 'Valid targetUserId is required.' });
      return;
    }

    const r = await pool.query(
      `INSERT INTO user_connections (requester_id, recipient_id, kind, status)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (requester_id, recipient_id, kind) DO UPDATE SET status = EXCLUDED.status
       RETURNING *`,
      [userId, targetId, kind, kind === 'follow' ? 'active' : 'pending']
    );
    res.status(201).json({ connection: r.rows[0] });
  } catch (err) {
    console.error('Follow error:', err);
    res.status(500).json({ error: 'Could not follow user.' });
  }
});

// POST /api/v1/connect/messages — minor-safe direct messaging (Hard Constraint #1)
connectRouter.post('/messages', requireAuth, requireFeatureFlag('connect_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const senderId = req.authUser!.id;
    const recipientId = Number(req.body?.recipientId);
    const body = String(req.body?.body || '').trim();

    if (!recipientId || !body) {
      res.status(400).json({ error: 'recipientId and body are required.' });
      return;
    }

    // Check blocks
    const blocked = await pool.query(
      `SELECT 1 FROM user_blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
      [senderId, recipientId]
    );
    if (blocked.rows.length > 0) {
      res.status(403).json({ error: 'Messaging is blocked between these accounts.' });
      return;
    }

    const recipientRes = await pool.query(
      `SELECT u.id, u.is_minor, u.guardian_verified, p.messaging_policy
       FROM users u LEFT JOIN privacy_settings p ON p.user_id = u.id
       WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [recipientId]
    );
    if (recipientRes.rows.length === 0) {
      res.status(404).json({ error: 'Recipient not found.' });
      return;
    }
    const recipient = recipientRes.rows[0];

    // Minor Safeguarding Check:
    // Unsolicited adult-to-minor messaging is restricted unless a policy-approved guardian relationship exists.
    if (recipient.is_minor && !req.authUser!.isMinor) {
      const approvedRel = await pool.query(
        `SELECT 1 FROM guardian_relationships
         WHERE minor_user_id = $1 AND guardian_user_id = $2 AND consent_granted = TRUE`,
        [recipientId, senderId]
      );
      if (approvedRel.rows.length === 0) {
        await writeAuditLog(senderId, 'blocked_adult_to_minor_dm', 'user', recipientId, {
          reason: 'minor_safeguarding_policy',
        });
        res.status(403).json({
          error:
            'Safeguarding policy: Unsolicited adult-to-minor messaging is disabled. Guardian approval is required.',
          safeguardingBlocked: true,
        });
        return;
      }
    }

    const inserted = await pool.query(
      `INSERT INTO direct_messages (sender_id, recipient_id, body) VALUES ($1, $2, $3) RETURNING *`,
      [senderId, recipientId, body]
    );
    res.status(201).json({ message: inserted.rows[0] });
  } catch (err) {
    console.error('Send message error:', err);
    res.status(500).json({ error: 'Could not send message.' });
  }
});

// GET /api/v1/connect/messages — list recent DMs for current user
connectRouter.get('/messages', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const r = await pool.query(
      `SELECT m.*, s.full_name AS sender_name, rec.full_name AS recipient_name
       FROM direct_messages m
       JOIN users s ON s.id = m.sender_id
       JOIN users rec ON rec.id = m.recipient_id
       WHERE m.sender_id = $1 OR m.recipient_id = $1
       ORDER BY m.created_at DESC LIMIT 50`,
      [userId]
    );
    res.json({ messages: r.rows });
  } catch (err) {
    console.error('List messages error:', err);
    res.status(500).json({ error: 'Failed to load messages.' });
  }
});

// GET & POST /api/v1/connect/communities
connectRouter.get('/communities', optionalAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const sport = String(req.query.sport || '').trim();
    const r = sport
      ? await pool.query('SELECT * FROM communities WHERE sport_slug = $1 ORDER BY created_at DESC', [sport])
      : await pool.query('SELECT * FROM communities ORDER BY created_at DESC LIMIT 50');
    res.json({ communities: r.rows });
  } catch (err) {
    console.error('Communities list error:', err);
    res.status(500).json({ error: 'Failed to load communities.' });
  }
});

connectRouter.post('/communities', requireAuth, requireFeatureFlag('connect_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { name, sportSlug = null, locationLabel = '', description = '' } = req.body ?? {};
    if (!name || String(name).trim().length < 3) {
      res.status(400).json({ error: 'Community name (min 3 chars) is required.' });
      return;
    }
    const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString().slice(-4);
    const r = await pool.query(
      `INSERT INTO communities (slug, name, sport_slug, location_label, description, creator_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [slug, String(name).trim(), sportSlug, String(locationLabel), String(description), userId]
    );
    res.status(201).json({ community: r.rows[0] });
  } catch (err) {
    console.error('Create community error:', err);
    res.status(500).json({ error: 'Could not create community.' });
  }
});

// GET /api/v1/connect/search — contextual multi-target search (respects minor & privacy visibility)
connectRouter.get('/search', optionalAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const target = String(req.query.type || 'athletes');
    const q = String(req.query.q || '').trim();
    const sport = String(req.query.sport || '').trim();

    if (target === 'events') {
      const r = await pool.query(
        `SELECT * FROM sport_events
         WHERE ($1 = '' OR title ILIKE '%' || $1 || '%')
           AND ($2 = '' OR sport_slug = $2)
         ORDER BY starts_at ASC LIMIT 30`,
        [q, sport]
      );
      res.json({ type: 'events', results: r.rows });
      return;
    }

    if (target === 'communities') {
      const r = await pool.query(
        `SELECT * FROM communities
         WHERE ($1 = '' OR name ILIKE '%' || $1 || '%')
           AND ($2 = '' OR sport_slug = $2)
         ORDER BY created_at DESC LIMIT 30`,
        [q, sport]
      );
      res.json({ type: 'communities', results: r.rows });
      return;
    }

    // Profiles search: hide private accounts & minors from public unauthenticated/non-connected discovery
    const roleFilter = target === 'coaches' ? 'coach' : target === 'academies' ? 'academy' : 'athlete';
    const r = await pool.query(
      `SELECT u.id, u.full_name, u.username, u.role, u.active_role, u.sport, u.city, u.country, u.verification_status
       FROM users u
       LEFT JOIN privacy_settings p ON p.user_id = u.id
       WHERE u.deleted_at IS NULL
         AND u.is_verified = TRUE
         AND u.is_minor = FALSE
         AND COALESCE(p.profile_visibility, 'public') = 'public'
         AND (u.role = $1 OR u.active_role = $1)
         AND ($2 = '' OR u.full_name ILIKE '%' || $2 || '%' OR COALESCE(u.city,'') ILIKE '%' || $2 || '%')
         AND ($3 = '' OR LOWER(COALESCE(u.sport,'')) LIKE '%' || LOWER($3) || '%')
       ORDER BY u.created_at DESC LIMIT 30`,
      [roleFilter, q, sport]
    );
    res.json({ type: target, results: r.rows });
  } catch (err) {
    console.error('Contextual search error:', err);
    res.status(500).json({ error: 'Search failed.' });
  }
});
