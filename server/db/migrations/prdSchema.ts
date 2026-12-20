import { Pool } from 'pg';

export async function runPrdMigrations(pool: Pool): Promise<void> {
  // 1. Extend users table for PRD Phase 1: age-aware, multi-role switching, coarse location, jurisdiction
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS date_of_birth DATE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS jurisdiction VARCHAR(16) NOT NULL DEFAULT 'GLOBAL';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_minor BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS guardian_verified BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS active_role VARCHAR(40) NOT NULL DEFAULT 'athlete';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(32);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS languages JSONB NOT NULL DEFAULT '["English"]'::jsonb;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  `);

  // 2. Multi-role assignments per user + RBAC
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_roles (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_name VARCHAR(40) NOT NULL,
      permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, role_name)
    );
  `);

  // 3. Guardian relationships & minor safeguarding
  await pool.query(`
    CREATE TABLE IF NOT EXISTS guardian_relationships (
      id SERIAL PRIMARY KEY,
      minor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      guardian_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      guardian_email VARCHAR(255) NOT NULL,
      relationship_type VARCHAR(40) NOT NULL DEFAULT 'parent',
      consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
      verified_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 4. ConsentRecord with audit trail
  await pool.query(`
    CREATE TABLE IF NOT EXISTS consent_records (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      consent_type VARCHAR(60) NOT NULL,
      granted BOOLEAN NOT NULL,
      granted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      jurisdiction VARCHAR(16) NOT NULL DEFAULT 'GLOBAL',
      policy_version VARCHAR(24) NOT NULL DEFAULT 'v1.0',
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_consent_user_type ON consent_records (user_id, consent_type, created_at DESC);
  `);

  // 5. Privacy settings (field & content visibility + conservative minor defaults)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS privacy_settings (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      profile_visibility VARCHAR(24) NOT NULL DEFAULT 'public',
      messaging_policy VARCHAR(32) NOT NULL DEFAULT 'connections_only',
      allow_ai_processing BOOLEAN NOT NULL DEFAULT FALSE,
      allow_ai_voice_training BOOLEAN NOT NULL DEFAULT FALSE,
      allow_marketplace BOOLEAN NOT NULL DEFAULT FALSE,
      coarse_location_only BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 6. Verification records
  await pool.query(`
    CREATE TABLE IF NOT EXISTS verification_records (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      verification_type VARCHAR(40) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'pending',
      evidence_summary TEXT,
      reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 7. 25-Sport Catalogue & Configurable Taxonomy
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sports (
      id SERIAL PRIMARY KEY,
      slug VARCHAR(64) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      category VARCHAR(80) NOT NULL,
      disciplines JSONB NOT NULL DEFAULT '[]'::jsonb,
      positions JSONB NOT NULL DEFAULT '[]'::jsonb,
      skill_levels JSONB NOT NULL DEFAULT '[]'::jsonb,
      achievement_types JSONB NOT NULL DEFAULT '[]'::jsonb,
      competition_formats JSONB NOT NULL DEFAULT '[]'::jsonb,
      ai_supported BOOLEAN NOT NULL DEFAULT FALSE,
      fantasy_supported BOOLEAN NOT NULL DEFAULT FALSE,
      config_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 8. Feature flags (Collectibles & Fantasy disabled by default at MVP until enabled)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS feature_flags (
      key VARCHAR(80) PRIMARY KEY,
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      description TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    INSERT INTO feature_flags (key, enabled, description) VALUES
      ('connect_enabled', TRUE, 'Phase 1: Busy Connect social graph, messaging, communities'),
      ('academy_enabled', TRUE, 'Phase 1: Busy Academy coach discovery, services, bookings'),
      ('development_enabled', TRUE, 'Phase 2: Training logs, goals, session notes, development plans'),
      ('events_enabled', TRUE, 'Phase 2: Busy Events tournaments, trials, camps, fixtures'),
      ('intelligence_enabled', TRUE, 'Phase 3: Busy Intelligence staged AI analysis (4 sports)'),
      ('collectibles_enabled', FALSE, 'Phase 4: Busy Collect non-blockchain digital/physical marketplace'),
      ('fantasy_enabled', FALSE, 'Phase 5: Busy Fantasy virtual-points-only leagues'),
      ('blockchain_adapter_enabled', FALSE, 'Optional blockchain adapter (requires legal/security review)')
    ON CONFLICT (key) DO NOTHING;
  `);

  // 9. Audit logs
  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action VARCHAR(80) NOT NULL,
      target_type VARCHAR(60) NOT NULL,
      target_id VARCHAR(80),
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
  `);

  // 10. Busy Connect: Connections, Follows, Blocks, Reports, Messages, Communities
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_connections (
      id SERIAL PRIMARY KEY,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind VARCHAR(20) NOT NULL DEFAULT 'follow',
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (requester_id, recipient_id, kind)
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS safety_reports (
      id SERIAL PRIMARY KEY,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type VARCHAR(40) NOT NULL,
      target_id VARCHAR(80) NOT NULL,
      category VARCHAR(60) NOT NULL,
      details TEXT NOT NULL,
      severity VARCHAR(20) NOT NULL DEFAULT 'normal',
      status VARCHAR(24) NOT NULL DEFAULT 'open',
      sla_target_hours INTEGER NOT NULL DEFAULT 24,
      resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS direct_messages (
      id SERIAL PRIMARY KEY,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS communities (
      id SERIAL PRIMARY KEY,
      slug VARCHAR(80) UNIQUE NOT NULL,
      name VARCHAR(120) NOT NULL,
      sport_slug VARCHAR(64),
      location_label VARCHAR(120),
      description TEXT,
      creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS community_posts (
      id SERIAL PRIMARY KEY,
      community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 11. Busy Academy: ServiceOfferings, Bookings, Payments, Ledger, Reviews
  await pool.query(`
    CREATE TABLE IF NOT EXISTS service_offerings (
      id SERIAL PRIMARY KEY,
      coach_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(160) NOT NULL,
      sport_slug VARCHAR(64) NOT NULL,
      delivery_mode VARCHAR(24) NOT NULL DEFAULT 'online',
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      currency VARCHAR(8) NOT NULL DEFAULT 'USD',
      tax_rate_bps INTEGER NOT NULL DEFAULT 800,
      platform_fee_bps INTEGER NOT NULL DEFAULT 1000,
      cancellation_policy TEXT NOT NULL DEFAULT 'Free cancellation up to 24 hours before session start.',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id SERIAL PRIMARY KEY,
      offering_id INTEGER NOT NULL REFERENCES service_offerings(id) ON DELETE CASCADE,
      athlete_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coach_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scheduled_for TIMESTAMPTZ NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'confirmed',
      payment_status VARCHAR(24) NOT NULL DEFAULT 'paid',
      subtotal_cents INTEGER NOT NULL,
      tax_cents INTEGER NOT NULL,
      platform_fee_cents INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      currency VARCHAR(8) NOT NULL DEFAULT 'USD',
      payment_provider VARCHAR(40) NOT NULL DEFAULT 'stripe_tokenized',
      provider_ref VARCHAR(120),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id SERIAL PRIMARY KEY,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      entry_type VARCHAR(40) NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency VARCHAR(8) NOT NULL DEFAULT 'USD',
      description TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS session_reviews (
      id SERIAL PRIMARY KEY,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coach_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL,
      moderation_status VARCHAR(24) NOT NULL DEFAULT 'published',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 12. Phase 2: Training Logs, Goals, Development Plans, Session Notes/Recordings, Events
  await pool.query(`
    CREATE TABLE IF NOT EXISTS training_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sport_slug VARCHAR(64) NOT NULL,
      activity_type VARCHAR(80) NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
      intensity VARCHAR(24) NOT NULL DEFAULT 'moderate',
      notes TEXT,
      metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
      logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS athlete_goals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sport_slug VARCHAR(64) NOT NULL,
      title VARCHAR(160) NOT NULL,
      target_value VARCHAR(60) NOT NULL,
      current_value VARCHAR(60) DEFAULT '0',
      unit VARCHAR(40),
      review_date DATE,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS development_plans (
      id SERIAL PRIMARY KEY,
      athlete_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coach_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title VARCHAR(160) NOT NULL,
      focus_areas JSONB NOT NULL DEFAULT '[]'::jsonb,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS session_notes (
      id SERIAL PRIMARY KEY,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      athlete_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      summary TEXT NOT NULL,
      action_items JSONB NOT NULL DEFAULT '[]'::jsonb,
      has_voice_recording BOOLEAN NOT NULL DEFAULT FALSE,
      all_participants_consented BOOLEAN NOT NULL DEFAULT FALSE,
      ai_training_allowed BOOLEAN NOT NULL DEFAULT FALSE,
      transcript TEXT,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sport_events (
      id SERIAL PRIMARY KEY,
      organiser_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title VARCHAR(180) NOT NULL,
      event_type VARCHAR(40) NOT NULL DEFAULT 'tournament',
      sport_slug VARCHAR(64) NOT NULL,
      venue_label VARCHAR(160) NOT NULL,
      is_online BOOLEAN NOT NULL DEFAULT FALSE,
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ,
      fee_cents INTEGER NOT NULL DEFAULT 0,
      currency VARCHAR(8) NOT NULL DEFAULT 'USD',
      eligibility_note TEXT,
      policy_summary TEXT,
      status VARCHAR(24) NOT NULL DEFAULT 'published',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS event_registrations (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES sport_events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emergency_contact VARCHAR(160) NOT NULL,
      consent_accepted BOOLEAN NOT NULL DEFAULT FALSE,
      guardian_approved BOOLEAN NOT NULL DEFAULT FALSE,
      status VARCHAR(24) NOT NULL DEFAULT 'registered',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (event_id, user_id)
    );
  `);

  // 13. Phase 3: Busy Intelligence (Staged AI Analysis)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_analysis_reports (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sport_slug VARCHAR(64) NOT NULL,
      media_label VARCHAR(180) NOT NULL,
      model_version VARCHAR(40) NOT NULL DEFAULT 'bp-vision-v1.0-staged',
      data_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
      confidence_score NUMERIC(4,2) NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 1),
      uncertainty_note TEXT NOT NULL,
      limitations TEXT NOT NULL,
      observations JSONB NOT NULL DEFAULT '[]'::jsonb,
      drill_suggestions JSONB NOT NULL DEFAULT '[]'::jsonb,
      medical_disclaimer TEXT NOT NULL DEFAULT 'Assistive performance insight only. Does not diagnose injuries or medical conditions. Consult a qualified medical professional for pain or injury.',
      coach_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
      coach_reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_corrections JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 14. Phase 4: Busy Collect (Non-blockchain Catalogue First)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collectibles (
      id SERIAL PRIMARY KEY,
      creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sport_slug VARCHAR(64) NOT NULL,
      collectible_type VARCHAR(40) NOT NULL DEFAULT 'achievement_card',
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL,
      edition_size INTEGER NOT NULL DEFAULT 100 CHECK (edition_size > 0),
      remaining_count INTEGER NOT NULL DEFAULT 100 CHECK (remaining_count >= 0),
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      currency VARCHAR(8) NOT NULL DEFAULT 'USD',
      sale_mode VARCHAR(24) NOT NULL DEFAULT 'fixed_price',
      ip_rights_declared BOOLEAN NOT NULL DEFAULT FALSE,
      likeness_permission_granted BOOLEAN NOT NULL DEFAULT FALSE,
      subject_is_minor BOOLEAN NOT NULL DEFAULT FALSE,
      guardian_approved BOOLEAN NOT NULL DEFAULT FALSE,
      licence_terms TEXT NOT NULL DEFAULT 'Personal non-commercial digital viewing access only. Platform does not transfer underlying copyright.',
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS collectible_ownership (
      id SERIAL PRIMARY KEY,
      collectible_id INTEGER NOT NULL REFERENCES collectibles(id) ON DELETE CASCADE,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      edition_number INTEGER NOT NULL,
      purchase_price_cents INTEGER NOT NULL,
      acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 15. Phase 5: Busy Fantasy (Virtual Points Only — enforced at DB & API)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fantasy_leagues (
      id SERIAL PRIMARY KEY,
      commissioner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name VARCHAR(140) NOT NULL,
      sport_slug VARCHAR(64) NOT NULL,
      season VARCHAR(40) NOT NULL DEFAULT '2026-27',
      visibility VARCHAR(20) NOT NULL DEFAULT 'public',
      max_members INTEGER NOT NULL DEFAULT 12 CHECK (max_members BETWEEN 2 AND 100),
      virtual_budget INTEGER NOT NULL DEFAULT 1000 CHECK (virtual_budget > 0),
      entry_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (entry_fee_cents = 0),
      cash_prize_cents INTEGER NOT NULL DEFAULT 0 CHECK (cash_prize_cents = 0),
      virtual_only BOOLEAN NOT NULL DEFAULT TRUE CHECK (virtual_only = TRUE),
      scoring_rules JSONB NOT NULL,
      rules_version INTEGER NOT NULL DEFAULT 1,
      rules_published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      data_provider VARCHAR(80) NOT NULL DEFAULT 'BusyPlayers Official Feed',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS fantasy_members (
      id SERIAL PRIMARY KEY,
      league_id INTEGER NOT NULL REFERENCES fantasy_leagues(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      team_name VARCHAR(100) NOT NULL,
      virtual_points INTEGER NOT NULL DEFAULT 0,
      remaining_budget INTEGER NOT NULL DEFAULT 1000,
      squad JSONB NOT NULL DEFAULT '[]'::jsonb,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (league_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS fantasy_scoring_events (
      id SERIAL PRIMARY KEY,
      league_id INTEGER NOT NULL REFERENCES fantasy_leagues(id) ON DELETE CASCADE,
      member_id INTEGER NOT NULL REFERENCES fantasy_members(id) ON DELETE CASCADE,
      player_label VARCHAR(120) NOT NULL,
      stat_key VARCHAR(60) NOT NULL,
      stat_value NUMERIC(10,2) NOT NULL,
      points_awarded INTEGER NOT NULL,
      calculation_note TEXT NOT NULL,
      data_provider VARCHAR(80) NOT NULL DEFAULT 'BusyPlayers Official Feed',
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
