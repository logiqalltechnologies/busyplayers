import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, optionalAuth, requireAuth, requireFeatureFlag, writeAuditLog } from '../shared/authMiddleware';

export const academyRouter = Router();

export function calculateBookingBreakdown(
  priceCents: number,
  taxRateBps: number,
  platformFeeBps: number
) {
  const subtotalCents = priceCents;
  const taxCents = Math.round((subtotalCents * taxRateBps) / 10000);
  const platformFeeCents = Math.round((subtotalCents * platformFeeBps) / 10000);
  const totalCents = subtotalCents + taxCents + platformFeeCents;
  return { subtotalCents, taxCents, platformFeeCents, totalCents };
}

// GET /api/v1/academy/offerings — coach service discovery with explainable match score
academyRouter.get('/offerings', optionalAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const sport = String(req.query.sport || '').trim();
    const mode = String(req.query.mode || '').trim();

    let userSport = '';
    if (req.authUser) {
      const u = await pool.query('SELECT sport FROM users WHERE id = $1', [req.authUser.id]);
      userSport = String(u.rows[0]?.sport || '').toLowerCase();
    }

    const r = await pool.query(
      `SELECT o.*, u.full_name AS coach_name, u.username AS coach_username,
              u.city AS coach_city, u.country AS coach_country, u.verification_status
       FROM service_offerings o
       JOIN users u ON u.id = o.coach_id
       WHERE o.active = TRUE
         AND ($1 = '' OR o.sport_slug = $1)
         AND ($2 = '' OR o.delivery_mode = $2)
       ORDER BY o.created_at DESC LIMIT 40`,
      [sport, mode]
    );

    const offerings = r.rows.map((row) => {
      const breakdown = calculateBookingBreakdown(row.price_cents, row.tax_rate_bps, row.platform_fee_bps);
      const hasEnoughData = Boolean(userSport);
      const sportMatches = hasEnoughData && row.sport_slug.replace(/-/g, ' ').includes(userSport);

      return {
        ...row,
        pricingBreakdown: breakdown,
        recommendation: hasEnoughData
          ? {
              matchScore: sportMatches ? 92 : 68,
              label: 'Assistive recommendation — not a performance guarantee',
              basis: [
                sportMatches ? `Sport match (${row.sport_slug})` : 'Cross-sport fundamentals',
                `Delivery mode: ${row.delivery_mode}`,
                `Coach verification: ${row.verification_status}`,
              ],
            }
          : null,
      };
    });

    res.json({ offerings });
  } catch (err) {
    console.error('Academy offerings error:', err);
    res.status(500).json({ error: 'Failed to load offerings.' });
  }
});

// POST /api/v1/academy/offerings — coach creates a service offering
academyRouter.post('/offerings', requireAuth, requireFeatureFlag('academy_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const coachId = req.authUser!.id;
    const {
      title,
      sportSlug,
      deliveryMode = 'online',
      durationMinutes = 60,
      priceCents,
      currency = 'USD',
      cancellationPolicy = 'Free cancellation up to 24 hours before session start.',
    } = req.body ?? {};

    if (!title || !sportSlug || priceCents === undefined || Number(priceCents) < 0) {
      res.status(400).json({ error: 'title, sportSlug, and non-negative priceCents are required.' });
      return;
    }

    const r = await pool.query(
      `INSERT INTO service_offerings (
        coach_id, title, sport_slug, delivery_mode, duration_minutes, price_cents, currency, cancellation_policy
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        coachId,
        String(title).trim(),
        String(sportSlug).trim(),
        String(deliveryMode),
        Number(durationMinutes) || 60,
        Number(priceCents),
        String(currency).toUpperCase(),
        String(cancellationPolicy),
      ]
    );
    res.status(201).json({ offering: r.rows[0] });
  } catch (err) {
    console.error('Create offering error:', err);
    res.status(500).json({ error: 'Could not create service offering.' });
  }
});

// POST /api/v1/academy/bookings — atomic booking + transparent payment breakdown + ledger entries
academyRouter.post('/bookings', requireAuth, requireFeatureFlag('academy_enabled'), async (req: AuthedRequest, res: Response) => {
  const client = await pool.connect();
  let inTx = false;
  try {
    const athleteId = req.authUser!.id;
    const { offeringId, scheduledFor, paymentToken = 'tok_hosted_checkout' } = req.body ?? {};

    if (!offeringId || !scheduledFor) {
      res.status(400).json({ error: 'offeringId and scheduledFor are required.' });
      return;
    }

    // Never store raw card numbers (reject PAN-like payloads)
    if (req.body?.cardNumber || req.body?.cvv) {
      res.status(400).json({
        error: 'Security policy: Raw card details are never accepted. Use tokenized hosted payment components.',
      });
      return;
    }

    const offeringRes = await client.query('SELECT * FROM service_offerings WHERE id = $1 AND active = TRUE', [
      Number(offeringId),
    ]);
    if (offeringRes.rows.length === 0) {
      res.status(404).json({ error: 'Service offering not found.' });
      return;
    }
    const offering = offeringRes.rows[0];
    const { subtotalCents, taxCents, platformFeeCents, totalCents } = calculateBookingBreakdown(
      offering.price_cents,
      offering.tax_rate_bps,
      offering.platform_fee_bps
    );

    await client.query('BEGIN');
    inTx = true;

    const bookingRes = await client.query(
      `INSERT INTO bookings (
        offering_id, athlete_id, coach_id, scheduled_for, status, payment_status,
        subtotal_cents, tax_cents, platform_fee_cents, total_cents, currency, payment_provider, provider_ref
      ) VALUES ($1, $2, $3, $4, 'confirmed', 'paid', $5, $6, $7, $8, $9, 'stripe_tokenized', $10)
      RETURNING *`,
      [
        offering.id,
        athleteId,
        offering.coach_id,
        scheduledFor,
        subtotalCents,
        taxCents,
        platformFeeCents,
        totalCents,
        offering.currency,
        String(paymentToken),
      ]
    );
    const booking = bookingRes.rows[0];

    await client.query(
      `INSERT INTO ledger_entries (booking_id, user_id, entry_type, amount_cents, currency, description)
       VALUES
         ($1, $2, 'booking_charge', $3, $4, 'Total payment authorised via tokenized provider'),
         ($1, $5, 'coach_payout_pending', $6, $4, 'Coach net session earnings'),
         ($1, NULL, 'platform_fee', $7, $4, 'Busy Academy platform fee'),
         ($1, NULL, 'tax_collected', $8, $4, 'Applicable tax collected')`,
      [
        booking.id,
        athleteId,
        totalCents,
        offering.currency,
        offering.coach_id,
        subtotalCents,
        platformFeeCents,
        taxCents,
      ]
    );

    await client.query('COMMIT');
    inTx = false;

    await writeAuditLog(athleteId, 'academy_booking_created', 'booking', booking.id, {
      totalCents,
      currency: offering.currency,
    });

    res.status(201).json({
      booking,
      breakdown: { subtotalCents, taxCents, platformFeeCents, totalCents, currency: offering.currency },
      cancellationPolicy: offering.cancellation_policy,
    });
  } catch (err) {
    if (inTx) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    }
    console.error('Booking error:', err);
    res.status(500).json({ error: 'Could not complete booking.' });
  } finally {
    client.release();
  }
});

// GET /api/v1/academy/bookings — user's bookings (consistent status across athlete/coach)
academyRouter.get('/bookings', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const r = await pool.query(
      `SELECT b.*, o.title AS offering_title, o.sport_slug, o.cancellation_policy,
              c.full_name AS coach_name, a.full_name AS athlete_name
       FROM bookings b
       JOIN service_offerings o ON o.id = b.offering_id
       JOIN users c ON c.id = b.coach_id
       JOIN users a ON a.id = b.athlete_id
       WHERE b.athlete_id = $1 OR b.coach_id = $1
       ORDER BY b.created_at DESC`,
      [userId]
    );
    res.json({ bookings: r.rows });
  } catch (err) {
    console.error('List bookings error:', err);
    res.status(500).json({ error: 'Failed to load bookings.' });
  }
});

// POST /api/v1/academy/reviews — post-session review
academyRouter.post('/reviews', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { bookingId, rating, comment } = req.body ?? {};
    const b = await pool.query('SELECT * FROM bookings WHERE id = $1 AND athlete_id = $2', [
      Number(bookingId),
      userId,
    ]);
    if (b.rows.length === 0) {
      res.status(404).json({ error: 'Booking not found for this user.' });
      return;
    }
    const r = await pool.query(
      `INSERT INTO session_reviews (booking_id, reviewer_id, coach_id, rating, comment)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [Number(bookingId), userId, b.rows[0].coach_id, Number(rating), String(comment || '').trim()]
    );
    res.status(201).json({ review: r.rows[0] });
  } catch (err) {
    console.error('Review error:', err);
    res.status(500).json({ error: 'Could not submit review.' });
  }
});
