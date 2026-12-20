import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { initDatabase, pool } from './db';
import { COOKIE_NAME, IS_PRODUCTION, JWT_SECRET, VALID_ROLES } from './config';
import { authRouter } from './routes/auth';
import { sportsRouter } from './modules/sports/sportsRoutes';
import { trustRouter } from './modules/trust/trustRoutes';
import { connectRouter } from './modules/connect/connectRoutes';
import { academyRouter } from './modules/academy/academyRoutes';
import { developmentRouter } from './modules/development/developmentRoutes';
import { eventsRouter } from './modules/events/eventsRoutes';
import { intelligenceRouter } from './modules/intelligence/intelligenceRoutes';
import { collectiblesRouter } from './modules/collectibles/collectiblesRoutes';
import { fantasyRouter } from './modules/fantasy/fantasyRoutes';
import { adminRouter } from './modules/admin/adminRoutes';
import {
  generateUniqueUsername,
  getPublicProfile,
  getRegisteredProfiles,
  serializeUser,
  setSessionCookie,
  signSessionToken,
} from './controllers/authController';
import {
  DbUserRow,
  insertCreditLedgerEntry,
  insertRegisteredUser,
  updateUnverifiedUserRegistration,
  updateUserCreditBalance,
} from './db/queries/authQueries';
import { sendOtpEmail, sendWelcomeEmail } from './utils/mailer';

const STRONG_PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;

export const app = express();
const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || (IS_PRODUCTION ? '0.0.0.0' : '127.0.0.1');

// Trust proxy in production (Hostingial reverse proxy / load balancer)
if (IS_PRODUCTION) {
  app.set('trust proxy', 1);
}

// Security headers
app.use((_req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (IS_PRODUCTION) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.use('/api/auth', authRouter);
app.use('/api/v1/sports', sportsRouter);
app.use('/api/v1/trust', trustRouter);
app.use('/api/v1/connect', connectRouter);
app.use('/api/v1/academy', academyRouter);
app.use('/api/v1/development', developmentRouter);
app.use('/api/v1/events', eventsRouter);
app.use('/api/v1/intelligence', intelligenceRouter);
app.use('/api/v1/collectibles', collectiblesRouter);
app.use('/api/v1/fantasy', fantasyRouter);
app.use('/api/v1/admin', adminRouter);
app.get('/api/profiles', getRegisteredProfiles);
app.get('/api/profiles/:username', getPublicProfile);

app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    const result = await pool.query('SELECT NOW() AS server_time');
    res.json({
      ok: true,
      database: 'neon-postgresql',
      serverTime: result.rows[0].server_time,
    });
  } catch (err) {
    console.error('Database health check failed:', err);
    res.status(500).json({ ok: false, error: 'Database connection failed' });
  }
});

app.post('/api/auth/signup', async (req: Request, res: Response) => {
  try {
    const {
      role,
      fullName,
      email,
      password,
      sport,
      gradYear,
      programLevel,
    } = req.body ?? {};

    if (!role || !VALID_ROLES.has(String(role))) {
      res.status(400).json({ error: 'Please select a valid role (athlete, coach, or academy).' });
      return;
    }

    const cleanName = String(fullName || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }

    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const rawPassword = String(password || '');
    if (!STRONG_PASSWORD_REGEX.test(rawPassword)) {
      res.status(400).json({
        error:
          'Password must be at least 8 characters and include an uppercase letter, lowercase letter, number, and special character (@$!%*?&).',
      });
      return;
    }

    const cleanSport = String(sport || 'Baseball').trim();
    const cleanProgramLevel = String(programLevel || 'High School');

    // Check for existing user
    const existingResult = await pool.query<DbUserRow>('SELECT * FROM users WHERE email = $1', [cleanEmail]);
    const existing = existingResult.rows[0] ?? null;

    if (existing && existing.is_verified) {
      res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
      return;
    }

    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const otpCode = String(crypto.randomInt(100000, 999999));
    const OTP_EXPIRY_MINUTES = 10;

    if (existing && !existing.is_verified) {
      // Re-send OTP for existing unverified user, update their details
      const client = await pool.connect();
      try {
        await updateUnverifiedUserRegistration(
          {
            email: cleanEmail,
            fullName: cleanName,
            username: existing.username ?? await generateUniqueUsername(cleanName, client),
            passwordHash,
            role: role as 'athlete' | 'coach' | 'academy',
            sport: cleanSport,
            programLevel: cleanProgramLevel,
            otpCode,
            otpExpiryMinutes: OTP_EXPIRY_MINUTES,
          },
          client
        );
      } finally {
        client.release();
      }
    } else {
      // New user — insert with is_verified=false, no credits yet
      const client = await pool.connect();
      try {
        const username = await generateUniqueUsername(cleanName, client);
        await insertRegisteredUser(
          {
            fullName: cleanName,
            username,
            email: cleanEmail,
            passwordHash,
            role: role as 'athlete' | 'coach' | 'academy',
            sport: cleanSport,
            gradYear: gradYear ? String(gradYear) : null,
            programLevel: cleanProgramLevel,
            isVerified: false,
            otpCode,
            otpExpiresMinutes: OTP_EXPIRY_MINUTES,
          },
          client
        );
      } finally {
        client.release();
      }
    }

    // Send OTP email (non-blocking)
    sendOtpEmail(cleanEmail, cleanName, otpCode).catch((err) => {
      console.error('[mailer] Failed to send OTP email to', cleanEmail, '—', err?.message ?? err);
    });

    res.status(200).json({ message: 'OTP sent to email. Please verify.' });
  } catch (err) {
    console.error('Signup error:', err);
    res.status(500).json({ error: 'Could not create account. Please try again.' });
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const { email, password, rememberMe = true } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');

    if (!cleanEmail || !rawPassword) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const found = await pool.query<DbUserRow>('SELECT * FROM users WHERE email = $1', [cleanEmail]);
    if (found.rows.length === 0) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const userRow = found.rows[0];
    if (userRow.is_verified === false) {
      res.status(403).json({
        error: 'Please verify your email with the 6-digit OTP sent to your inbox before logging in.',
      });
      return;
    }
    const isMatch = await bcrypt.compare(rawPassword, userRow.password_hash);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const updated = await pool.query<DbUserRow>(
      'UPDATE users SET last_login_at = NOW() WHERE id = $1 RETURNING *',
      [userRow.id]
    );

    const freshRow = updated.rows[0];
    const token = signSessionToken(freshRow, Boolean(rememberMe));
    setSessionCookie(res, token, Boolean(rememberMe));

    res.json({ token, user: serializeUser(freshRow) });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

app.get('/api/auth/me', async (req: Request, res: Response) => {
  try {
    const cookieToken = req.cookies?.[COOKIE_NAME];
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const token = cookieToken || bearerToken;

    if (!token) {
      res.status(401).json({ user: null });
      return;
    }

    const decoded = jwt.verify(token, JWT_SECRET) as { sub?: number };
    if (!decoded?.sub) {
      res.status(401).json({ user: null });
      return;
    }

    const found = await pool.query<DbUserRow>('SELECT * FROM users WHERE id = $1', [decoded.sub]);
    if (found.rows.length === 0) {
      res.clearCookie(COOKIE_NAME, { path: '/' });
      res.status(401).json({ user: null });
      return;
    }

    res.json({ user: serializeUser(found.rows[0]) });
  } catch {
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.status(401).json({ user: null });
  }
});

app.post('/api/auth/logout', (_req: Request, res: Response) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', async (req: Request, res: Response) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const found = await pool.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [cleanEmail]);
    let devResetCode: string | undefined;

    if (found.rows.length > 0) {
      const code = crypto.randomInt(100000, 999999).toString();
      await pool.query(
        `INSERT INTO password_resets (user_id, token, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '15 minutes')`,
        [found.rows[0].id, code]
      );
      if (process.env.NODE_ENV !== 'production') {
        devResetCode = code;
      }
    }

    res.json({
      ok: true,
      message: 'If an account matches that email, a 6-digit reset code has been generated.',
      ...(devResetCode ? { devResetCode } : {}),
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Could not process password reset request.' });
  }
});

app.post('/api/auth/reset-password', async (req: Request, res: Response) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    const newPassword = String(req.body?.newPassword || '');

    if (!cleanEmail || !code || newPassword.length < 6) {
      res.status(400).json({ error: 'Valid email, 6-digit code, and password (6+ chars) are required.' });
      return;
    }

    const resetQuery = await pool.query<{ reset_id: number; user_id: number }>(
      `SELECT pr.id AS reset_id, u.id AS user_id
       FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE u.email = $1 AND pr.token = $2 AND pr.used = FALSE AND pr.expires_at > NOW()
       ORDER BY pr.created_at DESC
       LIMIT 1`,
      [cleanEmail, code]
    );

    if (resetQuery.rows.length === 0) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const { reset_id, user_id } = resetQuery.rows[0];
    const passwordHash = await bcrypt.hash(newPassword, 10);

    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user_id]);
    await pool.query('UPDATE password_resets SET used = TRUE WHERE id = $1', [reset_id]);

    res.json({ ok: true, message: 'Password updated successfully. You can now log in.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Could not reset password.' });
  }
});

// Serve built frontend assets in production if dist/ exists
const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  // Static assets with caching (hashed filenames get long cache)
  app.use('/assets', express.static(path.join(distDir, 'assets'), {
    maxAge: IS_PRODUCTION ? '1y' : 0,
    immutable: IS_PRODUCTION,
  }));
  app.use(express.static(distDir, {
    maxAge: IS_PRODUCTION ? '1h' : 0,
    index: false, // We handle index.html via the SPA fallback below
  }));
  // SPA fallback: all non-API GET requests serve index.html
  app.use((req: Request, res: Response, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

async function startServer() {
  await initDatabase();
  console.log('Connected to Neon PostgreSQL and verified auth tables.');

  const server = app.listen(PORT, HOST, () => {
    console.log(`Busy Players server running on http://${HOST}:${PORT} [${IS_PRODUCTION ? 'production' : 'development'}]`);
  });

  // Graceful shutdown
  const shutdown = (signal: string) => {
    console.log(`\n${signal} received — shutting down gracefully...`);
    server.close(async () => {
      try { await pool.end(); } catch { /* ignore */ }
      console.log('Server closed.');
      process.exit(0);
    });
    // Force exit after 10 seconds
    setTimeout(() => { process.exit(1); }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Global error safety nets
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  process.exit(1);
});

if (process.env.DISABLE_AUTO_LISTEN !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
