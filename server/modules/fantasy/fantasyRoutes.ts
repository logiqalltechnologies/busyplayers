import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, optionalAuth, requireAuth, requireFeatureFlag, writeAuditLog } from '../shared/authMiddleware';

export const fantasyRouter = Router();

// PRD Hard Constraint #5: VIRTUAL POINTS ONLY — block any wagering, cash entry, cash prize, or cashout
function rejectCashOrWagering(body: Record<string, unknown>, res: Response): boolean {
  const entryFee = Number(body?.entryFeeCents ?? 0);
  const cashPrize = Number(body?.cashPrizeCents ?? 0);
  if (entryFee > 0 || cashPrize > 0 || body?.allowCashOut || body?.wageringEnabled || body?.stakeAmount) {
    res.status(400).json({
      error:
        'Virtual-points-only policy: Busy Fantasy strictly prohibits cash stakes, paid entry fees, cash prizes, wagering, or point cash-out.',
      virtualOnlyViolation: true,
    });
    return true;
  }
  return false;
}

// GET /api/v1/fantasy/leagues
fantasyRouter.get('/leagues', optionalAuth, requireFeatureFlag('fantasy_enabled'), async (_req: AuthedRequest, res: Response) => {
  try {
    const r = await pool.query(
      `SELECT l.*, COUNT(m.id)::int AS member_count
       FROM fantasy_leagues l
       LEFT JOIN fantasy_members m ON m.league_id = l.id
       GROUP BY l.id
       ORDER BY l.created_at DESC LIMIT 30`
    );
    res.json({
      leagues: r.rows,
      policy: 'Virtual points only. Non-transferable and non-redeemable for money or prizes.',
    });
  } catch (err) {
    console.error('Fantasy leagues list error:', err);
    res.status(500).json({ error: 'Failed to load fantasy leagues.' });
  }
});

// POST /api/v1/fantasy/leagues — create virtual-points-only league with published scoring rules
fantasyRouter.post('/leagues', requireAuth, requireFeatureFlag('fantasy_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    if (rejectCashOrWagering(req.body ?? {}, res)) return;

    const commissionerId = req.authUser!.id;
    const {
      name,
      sportSlug = 'football-soccer',
      season = '2026-27',
      visibility = 'public',
      maxMembers = 12,
      virtualBudget = 1000,
      scoringRules = { goal: 5, assist: 3, clean_sheet: 4, yellow_card: -1 },
    } = req.body ?? {};

    if (!name) {
      res.status(400).json({ error: 'League name is required.' });
      return;
    }

    const r = await pool.query(
      `INSERT INTO fantasy_leagues (
        commissioner_id, name, sport_slug, season, visibility, max_members,
        virtual_budget, entry_fee_cents, cash_prize_cents, virtual_only, scoring_rules, rules_version
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, TRUE, $8, 1) RETURNING *`,
      [
        commissionerId,
        String(name).trim(),
        String(sportSlug),
        String(season),
        String(visibility),
        Number(maxMembers) || 12,
        Number(virtualBudget) || 1000,
        JSON.stringify(scoringRules),
      ]
    );

    await writeAuditLog(commissionerId, 'fantasy_league_created', 'fantasy_league', r.rows[0].id, {
      virtualOnly: true,
    });
    res.status(201).json({ league: r.rows[0] });
  } catch (err) {
    console.error('Create fantasy league error:', err);
    res.status(500).json({ error: 'Could not create fantasy league.' });
  }
});

// POST /api/v1/fantasy/leagues/:id/join — join with virtual budget
fantasyRouter.post('/leagues/:id/join', requireAuth, requireFeatureFlag('fantasy_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    if (rejectCashOrWagering(req.body ?? {}, res)) return;
    const leagueId = Number(req.params.id);
    const userId = req.authUser!.id;
    const teamName = String(req.body?.teamName || 'My Squad').trim();

    const leagueRes = await pool.query('SELECT * FROM fantasy_leagues WHERE id = $1', [leagueId]);
    if (leagueRes.rows.length === 0) {
      res.status(404).json({ error: 'League not found.' });
      return;
    }
    const league = leagueRes.rows[0];

    const r = await pool.query(
      `INSERT INTO fantasy_members (league_id, user_id, team_name, remaining_budget)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (league_id, user_id) DO UPDATE SET team_name = EXCLUDED.team_name
       RETURNING *`,
      [leagueId, userId, teamName, league.virtual_budget]
    );
    res.status(201).json({ member: r.rows[0] });
  } catch (err) {
    console.error('Join fantasy league error:', err);
    res.status(500).json({ error: 'Could not join league.' });
  }
});

// POST /api/v1/fantasy/transfer-points — explicitly forbidden (non-transferable & non-redeemable)
fantasyRouter.post('/transfer-points', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.status(400).json({
    error: 'Virtual-points-only policy: Fantasy virtual points are non-transferable and non-redeemable.',
  });
});

// GET /api/v1/fantasy/leagues/:id/leaderboard
fantasyRouter.get('/leagues/:id/leaderboard', optionalAuth, requireFeatureFlag('fantasy_enabled'), async (req: AuthedRequest, res: Response) => {
  try {
    const leagueId = Number(req.params.id);
    const [leagueRes, membersRes, eventsRes] = await Promise.all([
      pool.query('SELECT * FROM fantasy_leagues WHERE id = $1', [leagueId]),
      pool.query(
        `SELECT m.*, u.full_name FROM fantasy_members m JOIN users u ON u.id = m.user_id
         WHERE m.league_id = $1 ORDER BY m.virtual_points DESC`,
        [leagueId]
      ),
      pool.query('SELECT * FROM fantasy_scoring_events WHERE league_id = $1 ORDER BY recorded_at DESC LIMIT 30', [leagueId]),
    ]);

    if (leagueRes.rows.length === 0) {
      res.status(404).json({ error: 'League not found.' });
      return;
    }

    res.json({
      league: leagueRes.rows[0],
      leaderboard: membersRes.rows,
      scoringAuditHistory: eventsRes.rows,
    });
  } catch (err) {
    console.error('Leaderboard error:', err);
    res.status(500).json({ error: 'Failed to load leaderboard.' });
  }
});
