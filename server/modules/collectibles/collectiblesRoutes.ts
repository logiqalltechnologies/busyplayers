import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, optionalAuth, requireAuth, requireFeatureFlag, writeAuditLog } from '../shared/authMiddleware';

export const collectiblesRouter = Router();

// Reject speculative financial promises (PRD Hard Constraint #6)
const SPECULATIVE_REGEX =
  /\b(guaranteed\s+return|guaranteed\s+profit|100x|moon|investment\s+return|guaranteed\s+resale|guaranteed\s+appreciation|financial\s+investment)\b/i;

// GET /api/v1/collectibles — non-blockchain catalogue
collectiblesRouter.get('/', optionalAuth, requireFeatureFlag('collectibles_enabled'), async (_req: AuthedRequest, res: Response) => {
  try {
    const r = await pool.query(
      `SELECT c.*, u.full_name AS creator_name
       FROM collectibles c
       JOIN users u ON u.id = c.creator_id
       WHERE c.status = 'active'
       ORDER BY c.created_at DESC LIMIT 40`
    );
    res.json({
      collectibles: r.rows,
      blockchainAdapterEnabled: false,
      legalNotice:
        'Collectibles grant personal non-commercial digital viewing access only. No investment return, appreciation, or resale value is promised.',
    });
  } catch (err) {
    console.error('Collectibles list error:', err);
    res.status(500).json({ error: 'Failed to load collectibles.' });
  }
});

// POST /api/v1/collectibles — create collectible with strict IP, likeness, and minor guardian checks
collectiblesRouter.post('/', requireAuth, requireFeatureFlag('collectibles_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const creatorId = req.authUser!.id;
    const {
      subjectUserId = null,
      sportSlug,
      collectibleType = 'achievement_card',
      title,
      description,
      editionSize = 100,
      priceCents = 0,
      ipRightsDeclared = false,
      likenessPermissionGranted = false,
      guardianApproved = false,
    } = req.body ?? {};

    if (!sportSlug || !title || !description) {
      res.status(400).json({ error: 'sportSlug, title, and description are required.' });
      return;
    }

    if (SPECULATIVE_REGEX.test(`${title} ${description}`)) {
      res.status(400).json({
        error:
          'Policy violation: Collectibles must not contain speculative investment promises, guaranteed returns, or guaranteed resale language.',
      });
      return;
    }

    if (!ipRightsDeclared || !likenessPermissionGranted) {
      res.status(400).json({
        error: 'IP rights declaration and athlete likeness permission are required before issuing a collectible.',
      });
      return;
    }

    // Check if subject is a minor
    let subjectIsMinor = false;
    if (subjectUserId) {
      const subRes = await pool.query('SELECT is_minor FROM users WHERE id = $1', [Number(subjectUserId)]);
      subjectIsMinor = Boolean(subRes.rows[0]?.is_minor);
    }

    if (subjectIsMinor && !guardianApproved) {
      res.status(403).json({
        error: 'Safeguarding policy: Explicit parent/guardian approval is required before issuing collectibles featuring a minor.',
        guardianApprovalRequired: true,
      });
      return;
    }

    const r = await pool.query(
      `INSERT INTO collectibles (
        creator_id, subject_user_id, sport_slug, collectible_type, title, description,
        edition_size, remaining_count, price_cents, ip_rights_declared,
        likeness_permission_granted, subject_is_minor, guardian_approved
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, TRUE, TRUE, $9, $10) RETURNING *`,
      [
        creatorId,
        subjectUserId ? Number(subjectUserId) : null,
        String(sportSlug),
        String(collectibleType),
        String(title),
        String(description),
        Number(editionSize) || 100,
        Number(priceCents) || 0,
        subjectIsMinor,
        Boolean(guardianApproved),
      ]
    );

    await writeAuditLog(creatorId, 'collectible_created', 'collectible', r.rows[0].id, {
      subjectIsMinor,
      guardianApproved: Boolean(guardianApproved),
    });

    res.status(201).json({ collectible: r.rows[0] });
  } catch (err) {
    console.error('Create collectible error:', err);
    res.status(500).json({ error: 'Could not create collectible.' });
  }
});

// POST /api/v1/collectibles/:id/acquire — record non-blockchain ownership + provenance
collectiblesRouter.post('/:id/acquire', requireAuth, requireFeatureFlag('collectibles_enabled'), async (req: AuthedRequest, res: Response) => {
  const client = await pool.connect();
  let inTx = false;
  try {
    const ownerId = req.authUser!.id;
    const collectibleId = Number(req.params.id);

    await client.query('BEGIN');
    inTx = true;

    const colRes = await client.query(
      'SELECT * FROM collectibles WHERE id = $1 AND status = \'active\' FOR UPDATE',
      [collectibleId]
    );
    if (colRes.rows.length === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Collectible not found.' });
      return;
    }
    const col = colRes.rows[0];
    if (col.remaining_count <= 0) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'Edition sold out.' });
      return;
    }

    const editionNumber = col.edition_size - col.remaining_count + 1;
    await client.query('UPDATE collectibles SET remaining_count = remaining_count - 1 WHERE id = $1', [collectibleId]);

    const ownRes = await client.query(
      `INSERT INTO collectible_ownership (collectible_id, owner_id, edition_number, purchase_price_cents)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [collectibleId, ownerId, editionNumber, col.price_cents]
    );

    await client.query('COMMIT');
    inTx = false;

    res.status(201).json({
      ownership: ownRes.rows[0],
      licenceTerms: col.licence_terms,
    });
  } catch (err) {
    if (inTx) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    }
    console.error('Acquire collectible error:', err);
    res.status(500).json({ error: 'Could not acquire collectible.' });
  } finally {
    client.release();
  }
});
