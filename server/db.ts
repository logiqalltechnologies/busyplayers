import 'dotenv/config';
import { Pool } from 'pg';
import { runPrdMigrations } from './db/migrations/prdSchema';
import { seedSportsCatalogue } from './db/seeds/sportsCatalogue';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL environment variable is required');
}

export const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
});

// Log pool errors without crashing
pool.on('error', (err) => {
  console.error('PostgreSQL pool background error:', err.message);
});

let initPromise: Promise<void> | null = null;

export function initDatabase(): Promise<void> {
  if (!initPromise) {
    initPromise = runInitDatabase().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function runInitDatabase(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      role VARCHAR(20) DEFAULT 'pending' CHECK (role IN ('pending', 'athlete', 'coach', 'academy')),
      full_name VARCHAR(150) NOT NULL,
      username VARCHAR(80) UNIQUE,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      sport_category VARCHAR(80),
      sport VARCHAR(100),
      career_level VARCHAR(100),
      level VARCHAR(100),
      grad_year VARCHAR(10),
      program_level VARCHAR(100),
      city VARCHAR(120),
      country VARCHAR(120),
      credit_balance INTEGER NOT NULL DEFAULT 0,
      is_verified BOOLEAN NOT NULL DEFAULT FALSE,
      otp_code VARCHAR(6),
      otp_expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ
    );
  `);

  // Safe additive migrations for pre-existing tables without dropping data
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(80);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS sport_category VARCHAR(80);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS career_level VARCHAR(100);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS level VARCHAR(100);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS city VARCHAR(120);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS country VARCHAR(120);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS credit_balance INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_code VARCHAR(6);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ;
    ALTER TABLE users ALTER COLUMN role SET DEFAULT 'pending';
    ALTER TABLE users ALTER COLUMN role DROP NOT NULL;
    ALTER TABLE users ALTER COLUMN sport DROP NOT NULL;
  `);

  // Add is_verified on first upgrade and mark pre-existing active accounts verified
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_verified'
      ) THEN
        ALTER TABLE users ADD COLUMN is_verified BOOLEAN NOT NULL DEFAULT FALSE;
        UPDATE users SET is_verified = TRUE WHERE credit_balance > 0 OR last_login_at IS NOT NULL;
      END IF;
    END $$;
  `);

  await pool.query(`
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('pending', 'athlete', 'coach', 'academy'));
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username) WHERE username IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS credit_ledger (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delta INTEGER NOT NULL,
      reason VARCHAR(80) NOT NULL,
      reference_id VARCHAR(120),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_id ON credit_ledger (user_id);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token VARCHAR(128) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await runPrdMigrations(pool);
  await seedSportsCatalogue(pool);
}
