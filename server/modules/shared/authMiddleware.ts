import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { COOKIE_NAME, JWT_SECRET } from '../../config';
import { pool } from '../../db';

export interface AuthContextUser {
  id: number;
  email: string;
  role: string;
  isMinor: boolean;
  guardianVerified: boolean;
}

export interface AuthedRequest extends Request {
  authUser?: AuthContextUser;
}

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearer || req.cookies?.[COOKIE_NAME];

    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const decoded = jwt.verify(token, JWT_SECRET) as { sub: number; email: string; role: string };
    const found = await pool.query(
      'SELECT id, email, role, active_role, is_minor, guardian_verified FROM users WHERE id = $1 AND deleted_at IS NULL',
      [decoded.sub]
    );
    if (found.rows.length === 0) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }

    const row = found.rows[0];
    req.authUser = {
      id: row.id,
      email: row.email,
      role: row.active_role || row.role || 'athlete',
      isMinor: Boolean(row.is_minor),
      guardianVerified: Boolean(row.guardian_verified),
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

export async function optionalAuth(
  req: AuthedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearer || req.cookies?.[COOKIE_NAME];
    if (!token) {
      next();
      return;
    }
    const decoded = jwt.verify(token, JWT_SECRET) as { sub: number };
    const found = await pool.query(
      'SELECT id, email, role, active_role, is_minor, guardian_verified FROM users WHERE id = $1 AND deleted_at IS NULL',
      [decoded.sub]
    );
    if (found.rows.length > 0) {
      const row = found.rows[0];
      req.authUser = {
        id: row.id,
        email: row.email,
        role: row.active_role || row.role || 'athlete',
        isMinor: Boolean(row.is_minor),
        guardianVerified: Boolean(row.guardian_verified),
      };
    }
  } catch {
    // ignore invalid optional token
  }
  next();
}

export function requireFeatureFlag(flagKey: string) {
  return async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const r = await pool.query('SELECT enabled FROM feature_flags WHERE key = $1', [flagKey]);
      if (r.rows.length === 0 || !r.rows[0].enabled) {
        res.status(403).json({
          error: `Feature "${flagKey}" is currently disabled behind a platform feature flag.`,
          featureFlag: flagKey,
          enabled: false,
        });
        return;
      }
      next();
    } catch (err) {
      console.error('Feature flag check error:', err);
      res.status(500).json({ error: 'Failed to check feature availability.' });
    }
  };
}

export async function requireAdminRole(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const r = await pool.query(
    `SELECT 1 FROM user_roles WHERE user_id = $1 AND role_name IN ('admin', 'moderator') AND status = 'active'`,
    [req.authUser.id]
  );
  if (r.rows.length === 0) {
    res.status(403).json({ error: 'Least-privilege RBAC: admin or moderator role required.' });
    return;
  }
  next();
}

export async function writeAuditLog(
  actorId: number | null,
  action: string,
  targetType: string,
  targetId: string | number | null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await pool.query(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, metadata) VALUES ($1, $2, $3, $4, $5)`,
    [actorId, action, targetType, targetId !== null ? String(targetId) : null, JSON.stringify(metadata)]
  );
}
