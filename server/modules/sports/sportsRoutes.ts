import { Request, Response, Router } from 'express';
import { pool } from '../../db';

export const sportsRouter = Router();

// GET /api/v1/sports — list all 25 seeded sports with configurable taxonomies
sportsRouter.get('/', async (req: Request, res: Response) => {
  try {
    const category = String(req.query.category || '').trim();
    const aiOnly = req.query.aiSupported === 'true';
    const fantasyOnly = req.query.fantasySupported === 'true';

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (category) {
      params.push(category);
      conditions.push(`category = $${params.length}`);
    }
    if (aiOnly) conditions.push('ai_supported = TRUE');
    if (fantasyOnly) conditions.push('fantasy_supported = TRUE');

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(`SELECT * FROM sports ${where} ORDER BY id ASC`, params);
    res.json({ count: result.rows.length, sports: result.rows });
  } catch (err) {
    console.error('Sports list error:', err);
    res.status(500).json({ error: 'Could not load sports catalogue.' });
  }
});

// GET /api/v1/sports/:slug — single sport taxonomy
sportsRouter.get('/:slug', async (req: Request, res: Response) => {
  try {
    const result = await pool.query('SELECT * FROM sports WHERE slug = $1', [req.params.slug]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Sport not found in catalogue.' });
      return;
    }
    res.json({ sport: result.rows[0] });
  } catch (err) {
    console.error('Sport detail error:', err);
    res.status(500).json({ error: 'Could not load sport.' });
  }
});
