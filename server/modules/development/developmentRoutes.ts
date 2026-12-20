import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, requireAuth, requireFeatureFlag, writeAuditLog } from '../shared/authMiddleware';

export const developmentRouter = Router();

// GET /api/v1/development/dashboard — training logs + goals + plans + consistency summary
developmentRouter.get('/dashboard', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const [logsRes, goalsRes, plansRes, notesRes] = await Promise.all([
      pool.query('SELECT * FROM training_logs WHERE user_id = $1 ORDER BY logged_at DESC LIMIT 30', [userId]),
      pool.query('SELECT * FROM athlete_goals WHERE user_id = $1 ORDER BY created_at DESC', [userId]),
      pool.query('SELECT * FROM development_plans WHERE athlete_id = $1 OR coach_id = $1 ORDER BY created_at DESC', [userId]),
      pool.query('SELECT * FROM session_notes WHERE (athlete_id = $1 OR author_id = $1) AND deleted_at IS NULL ORDER BY created_at DESC', [userId]),
    ]);

    const totalMinutes = logsRes.rows.reduce((sum, l) => sum + Number(l.duration_minutes || 0), 0);
    res.json({
      summary: {
        sessionsLogged: logsRes.rows.length,
        totalMinutes,
        activeGoals: goalsRes.rows.filter((g) => g.status === 'active').length,
      },
      trainingLogs: logsRes.rows,
      goals: goalsRes.rows,
      developmentPlans: plansRes.rows,
      sessionNotes: notesRes.rows,
    });
  } catch (err) {
    console.error('Development dashboard error:', err);
    res.status(500).json({ error: 'Failed to load development dashboard.' });
  }
});

// POST /api/v1/development/logs
developmentRouter.post('/logs', requireAuth, requireFeatureFlag('development_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { sportSlug = 'football-soccer', activityType, durationMinutes, intensity = 'moderate', notes = '', metrics = {} } = req.body ?? {};
    if (!activityType || !durationMinutes || Number(durationMinutes) <= 0) {
      res.status(400).json({ error: 'activityType and positive durationMinutes are required.' });
      return;
    }
    const r = await pool.query(
      `INSERT INTO training_logs (user_id, sport_slug, activity_type, duration_minutes, intensity, notes, metrics)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [userId, String(sportSlug), String(activityType), Number(durationMinutes), String(intensity), String(notes), JSON.stringify(metrics)]
    );
    res.status(201).json({ trainingLog: r.rows[0] });
  } catch (err) {
    console.error('Training log error:', err);
    res.status(500).json({ error: 'Could not save training log.' });
  }
});

// POST /api/v1/development/goals
developmentRouter.post('/goals', requireAuth, requireFeatureFlag('development_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { sportSlug = 'football-soccer', title, targetValue, currentValue = '0', unit = '', reviewDate = null } = req.body ?? {};
    if (!title || !targetValue) {
      res.status(400).json({ error: 'title and targetValue are required.' });
      return;
    }
    const r = await pool.query(
      `INSERT INTO athlete_goals (user_id, sport_slug, title, target_value, current_value, unit, review_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [userId, String(sportSlug), String(title), String(targetValue), String(currentValue), String(unit), reviewDate]
    );
    res.status(201).json({ goal: r.rows[0] });
  } catch (err) {
    console.error('Create goal error:', err);
    res.status(500).json({ error: 'Could not create goal.' });
  }
});

// POST /api/v1/development/session-notes — enforces explicit participant consent for voice recordings
developmentRouter.post('/session-notes', requireAuth, requireFeatureFlag('development_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const authorId = req.authUser!.id;
    const {
      athleteId,
      bookingId = null,
      summary,
      actionItems = [],
      hasVoiceRecording = false,
      allParticipantsConsented = false,
      aiTrainingAllowed = false,
      transcript = null,
    } = req.body ?? {};

    if (!summary) {
      res.status(400).json({ error: 'summary is required.' });
      return;
    }

    // PRD Phase 2 Hard Rule:
    // Voice recordings ONLY with clear consent from ALL required participants.
    if (hasVoiceRecording && !allParticipantsConsented) {
      res.status(403).json({
        error: 'Consent policy: Voice/session recordings require explicit consent from all required participants.',
        consentRequired: true,
      });
      return;
    }

    // NEVER train general AI on private audio without separate explicit lawful consent
    let finalAiTrainingAllowed = false;
    if (aiTrainingAllowed) {
      const consentCheck = await pool.query(
        `SELECT granted FROM consent_records WHERE user_id = $1 AND consent_type = 'ai_voice_training' ORDER BY created_at DESC LIMIT 1`,
        [Number(athleteId) || authorId]
      );
      if (!consentCheck.rows[0]?.granted) {
        res.status(403).json({
          error: 'Separate explicit ai_voice_training consent record is required before allowing AI training on session audio.',
        });
        return;
      }
      finalAiTrainingAllowed = true;
    }

    const r = await pool.query(
      `INSERT INTO session_notes (
        booking_id, author_id, athlete_id, summary, action_items,
        has_voice_recording, all_participants_consented, ai_training_allowed, transcript
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [
        bookingId,
        authorId,
        Number(athleteId) || authorId,
        String(summary),
        JSON.stringify(actionItems),
        Boolean(hasVoiceRecording),
        Boolean(allParticipantsConsented),
        finalAiTrainingAllowed,
        transcript ? String(transcript) : null,
      ]
    );
    await writeAuditLog(authorId, 'session_note_created', 'session_note', r.rows[0].id, {
      hasVoiceRecording: Boolean(hasVoiceRecording),
      aiTrainingAllowed: finalAiTrainingAllowed,
    });
    res.status(201).json({ sessionNote: r.rows[0] });
  } catch (err) {
    console.error('Session note error:', err);
    res.status(500).json({ error: 'Could not save session note.' });
  }
});

// DELETE /api/v1/development/session-notes/:id — user deletion control
developmentRouter.delete('/session-notes/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const r = await pool.query(
      `UPDATE session_notes SET deleted_at = NOW(), transcript = NULL WHERE id = $1 AND (author_id = $2 OR athlete_id = $2) RETURNING id`,
      [Number(req.params.id), userId]
    );
    if (r.rows.length === 0) {
      res.status(404).json({ error: 'Session note not found.' });
      return;
    }
    res.json({ ok: true, deletedId: r.rows[0].id });
  } catch (err) {
    console.error('Delete session note error:', err);
    res.status(500).json({ error: 'Could not delete session note.' });
  }
});
