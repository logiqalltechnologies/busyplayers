import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, optionalAuth, requireAuth, requireFeatureFlag } from '../shared/authMiddleware';

export const eventsRouter = Router();

// GET /api/v1/events
eventsRouter.get('/', optionalAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const sport = String(req.query.sport || '').trim();
    const type = String(req.query.eventType || '').trim();
    const r = await pool.query(
      `SELECT e.*, u.full_name AS organiser_name, u.verification_status AS organiser_verified
       FROM sport_events e
       LEFT JOIN users u ON u.id = e.organiser_id
       WHERE ($1 = '' OR e.sport_slug = $1)
         AND ($2 = '' OR e.event_type = $2)
       ORDER BY e.starts_at ASC LIMIT 40`,
      [sport, type]
    );
    res.json({ events: r.rows });
  } catch (err) {
    console.error('Events list error:', err);
    res.status(500).json({ error: 'Failed to load events.' });
  }
});

// POST /api/v1/events
eventsRouter.post('/', requireAuth, requireFeatureFlag('events_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const organiserId = req.authUser!.id;
    const {
      title,
      eventType = 'tournament',
      sportSlug,
      venueLabel,
      isOnline = false,
      startsAt,
      endsAt = null,
      feeCents = 0,
      eligibilityNote = 'Open registration',
      policySummary = 'Standard event safety & safeguarding policy applies.',
    } = req.body ?? {};

    if (!title || !sportSlug || !venueLabel || !startsAt) {
      res.status(400).json({ error: 'title, sportSlug, venueLabel, and startsAt are required.' });
      return;
    }

    const r = await pool.query(
      `INSERT INTO sport_events (
        organiser_id, title, event_type, sport_slug, venue_label, is_online,
        starts_at, ends_at, fee_cents, eligibility_note, policy_summary
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [
        organiserId,
        String(title),
        String(eventType),
        String(sportSlug),
        String(venueLabel),
        Boolean(isOnline),
        startsAt,
        endsAt,
        Number(feeCents) || 0,
        String(eligibilityNote),
        String(policySummary),
      ]
    );
    res.status(201).json({ event: r.rows[0] });
  } catch (err) {
    console.error('Create event error:', err);
    res.status(500).json({ error: 'Could not create event.' });
  }
});

// POST /api/v1/events/:id/register — requires consent + emergency contact (+ guardian approval if minor)
eventsRouter.post('/:id/register', requireAuth, requireFeatureFlag('events_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const eventId = Number(req.params.id);
    const { emergencyContact, consentAccepted } = req.body ?? {};

    if (!emergencyContact || !consentAccepted) {
      res.status(400).json({ error: 'emergencyContact and consentAccepted=true are required for event registration.' });
      return;
    }

    if (req.authUser!.isMinor && !req.authUser!.guardianVerified) {
      res.status(403).json({
        error: 'Safeguarding policy: Guardian consent verification is required before a minor can register for events.',
      });
      return;
    }

    const r = await pool.query(
      `INSERT INTO event_registrations (event_id, user_id, emergency_contact, consent_accepted, guardian_approved)
       VALUES ($1, $2, $3, TRUE, $4)
       ON CONFLICT (event_id, user_id) DO UPDATE SET emergency_contact = EXCLUDED.emergency_contact
       RETURNING *`,
      [eventId, userId, String(emergencyContact), !req.authUser!.isMinor || req.authUser!.guardianVerified]
    );
    res.status(201).json({ registration: r.rows[0] });
  } catch (err) {
    console.error('Event registration error:', err);
    res.status(500).json({ error: 'Could not register for event.' });
  }
});
