import { Response, Router } from 'express';
import { pool } from '../../db';
import { AuthedRequest, requireAdminRole, requireAuth, writeAuditLog } from '../shared/authMiddleware';

export const adminRouter = Router();

// GET /api/v1/admin/flags — public-safe read of feature flags so UI knows what modules are active
adminRouter.get('/flags', async (_req, res: Response) => {
  try {
    const r = await pool.query('SELECT key, enabled, description, updated_at FROM feature_flags ORDER BY key ASC');
    res.json({ flags: r.rows });
  } catch (err) {
    console.error('Flags list error:', err);
    res.status(500).json({ error: 'Failed to load feature flags.' });
  }
});

// PUT /api/v1/admin/flags/:key — least-privilege RBAC toggle with audit log
adminRouter.put('/flags/:key', requireAuth, requireAdminRole, async (req: AuthedRequest, res: Response) => {
  try {
    const key = String(req.params.key);
    const enabled = Boolean(req.body?.enabled);
    const r = await pool.query(
      `UPDATE feature_flags SET enabled = $1, updated_by = $2, updated_at = NOW() WHERE key = $3 RETURNING *`,
      [enabled, req.authUser!.id, key]
    );
    if (r.rows.length === 0) {
      res.status(404).json({ error: 'Feature flag not found.' });
      return;
    }
    await writeAuditLog(req.authUser!.id, 'feature_flag_updated', 'feature_flag', key, { enabled });
    res.json({ flag: r.rows[0] });
  } catch (err) {
    console.error('Update flag error:', err);
    res.status(500).json({ error: 'Failed to update feature flag.' });
  }
});

// GET /api/v1/admin/console — audit logs, safety reports, verification queue
adminRouter.get('/console', requireAuth, requireAdminRole, async (_req: AuthedRequest, res: Response) => {
  try {
    const [reportsRes, auditRes, verificationsRes] = await Promise.all([
      pool.query('SELECT * FROM safety_reports ORDER BY created_at DESC LIMIT 30'),
      pool.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50'),
      pool.query('SELECT * FROM verification_records ORDER BY created_at DESC LIMIT 30'),
    ]);
    res.json({
      reports: reportsRes.rows,
      auditLogs: auditRes.rows,
      verifications: verificationsRes.rows,
    });
  } catch (err) {
    console.error('Admin console error:', err);
    res.status(500).json({ error: 'Failed to load admin console.' });
  }
});
