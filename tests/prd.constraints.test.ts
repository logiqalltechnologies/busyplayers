import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app } from '../server/index';
import { initDatabase, pool } from '../server/db';
import { signSessionToken } from '../server/controllers/authController';
import { DbUserRow } from '../server/db/queries/authQueries';

const RUN_ID = Date.now();
const ADULT_EMAIL = `prd-adult-${RUN_ID}@busyplayers.test`;
const MINOR_EMAIL = `prd-minor-${RUN_ID}@busyplayers.test`;
const ADMIN_EMAIL = `prd-admin-${RUN_ID}@busyplayers.test`;

let adultToken = '';
let minorToken = '';
let adminToken = '';
let adultId = 0;
let minorId = 0;

async function createVerifiedUser(email: string, fullName: string, role = 'athlete'): Promise<{ row: DbUserRow; token: string }> {
  const hash = await bcrypt.hash('Str0ng!Pass123', 10);
  const res = await pool.query<DbUserRow>(
    `INSERT INTO users (full_name, username, email, password_hash, role, active_role, is_verified, credit_balance)
     VALUES ($1, $2, $3, $4, $5, $5, TRUE, 250) RETURNING *`,
    [fullName, `u-${RUN_ID}-${Math.floor(Math.random() * 10000)}`, email, hash, role]
  );
  const row = res.rows[0];
  return { row, token: signSessionToken(row, true) };
}

describe('BusyPlayers PRD v1.0 Hard-Constraint Integration Tests', () => {
  before(async () => {
    await initDatabase();
    const adult = await createVerifiedUser(ADULT_EMAIL, 'PRD Adult Coach', 'coach');
    const minor = await createVerifiedUser(MINOR_EMAIL, 'PRD Youth Athlete', 'athlete');
    const admin = await createVerifiedUser(ADMIN_EMAIL, 'PRD Platform Admin', 'coach');

    adultId = adult.row.id;
    minorId = minor.row.id;
    adultToken = adult.token;
    minorToken = minor.token;
    adminToken = admin.token;

    await pool.query(
      `INSERT INTO user_roles (user_id, role_name, permissions) VALUES ($1, 'admin', '["*"]') ON CONFLICT DO NOTHING`,
      [admin.row.id]
    );
  });

  after(async () => {
    await pool.query('DELETE FROM users WHERE email IN ($1, $2, $3)', [ADULT_EMAIL, MINOR_EMAIL, ADMIN_EMAIL]);
    await pool.end();
  });

  it('1. 25-sport catalogue is seeded and configurable', async () => {
    const res = await request(app).get('/api/v1/sports');
    assert.equal(res.status, 200);
    assert.equal(res.body.count, 25);
  });

  it('2. Minor safeguarding: conservative defaults + blocks unsolicited adult-to-minor DM', async () => {
    const ageRes = await request(app)
      .post('/api/v1/trust/age-profile')
      .set('Authorization', `Bearer ${minorToken}`)
      .send({ dateOfBirth: '2014-05-10', jurisdiction: 'GLOBAL', guardianEmail: 'guardian@busyplayers.test' });
    assert.equal(ageRes.status, 200);
    assert.equal(ageRes.body.isMinor, true);
    assert.equal(ageRes.body.minorSafeDefaultsApplied, true);

    const dmRes = await request(app)
      .post('/api/v1/connect/messages')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ recipientId: minorId, body: 'Hello unsolicited message' });
    assert.equal(dmRes.status, 403);
    assert.equal(dmRes.body.safeguardingBlocked, true);
  });

  it('3. Consent enforcement: blocks unconsented voice recording and unauthorized AI voice training', async () => {
    const noConsentRes = await request(app)
      .post('/api/v1/development/session-notes')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({
        athleteId: adultId,
        summary: 'Practice session',
        hasVoiceRecording: true,
        allParticipantsConsented: false,
      });
    assert.equal(noConsentRes.status, 403);

    const noAiTrainRes = await request(app)
      .post('/api/v1/development/session-notes')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({
        athleteId: adultId,
        summary: 'Practice session',
        hasVoiceRecording: true,
        allParticipantsConsented: true,
        aiTrainingAllowed: true,
      });
    assert.equal(noAiTrainRes.status, 403);
  });

  it('4. Academy booking: rejects raw card numbers and records transparent ledger breakdown', async () => {
    const offRes = await request(app)
      .post('/api/v1/academy/offerings')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ title: '1-on-1 Tactical Review', sportSlug: 'football-soccer', priceCents: 10000 });
    assert.equal(offRes.status, 201);
    const offeringId = offRes.body.offering.id;

    const rawCardRes = await request(app)
      .post('/api/v1/academy/bookings')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ offeringId, scheduledFor: new Date().toISOString(), cardNumber: '4242424242424242' });
    assert.equal(rawCardRes.status, 400);

    const bookRes = await request(app)
      .post('/api/v1/academy/bookings')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ offeringId, scheduledFor: new Date().toISOString(), paymentToken: 'tok_test_123' });
    assert.equal(bookRes.status, 201);
    assert.equal(bookRes.body.breakdown.subtotalCents, 10000);
    assert.ok(bookRes.body.breakdown.totalCents > 10000);
  });

  it('5. AI governance: staged rollout rejects unsupported sports and includes medical disclaimer', async () => {
    const unsupportedRes = await request(app)
      .post('/api/v1/intelligence/analyze')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ sportSlug: 'kabaddi', faceVoiceBiometricConsent: true });
    assert.equal(unsupportedRes.status, 400);

    const supportedRes = await request(app)
      .post('/api/v1/intelligence/analyze')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ sportSlug: 'cricket', mediaLabel: 'Bowling action clip', faceVoiceBiometricConsent: true });
    assert.equal(supportedRes.status, 201);
    assert.match(supportedRes.body.report.medical_disclaimer, /NEVER diagnoses injuries/i);
    assert.equal(supportedRes.body.governance.diagnosesMedicalConditions, false);
  });

  it('6. Collectibles: feature-flagged off by default, rejects speculative copy and unapproved minor likeness', async () => {
    // Enable collectibles flag as admin
    await request(app)
      .put('/api/v1/admin/flags/collectibles_enabled')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true });

    const specRes = await request(app)
      .post('/api/v1/collectibles')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({
        sportSlug: 'football-soccer',
        title: 'Guaranteed return 100x card',
        description: 'This is a financial investment with guaranteed profit',
        ipRightsDeclared: true,
        likenessPermissionGranted: true,
      });
    assert.equal(specRes.status, 400);

    const minorCardRes = await request(app)
      .post('/api/v1/collectibles')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({
        subjectUserId: minorId,
        sportSlug: 'football-soccer',
        title: 'Youth Showcase Card',
        description: 'Commemorative match achievement card.',
        ipRightsDeclared: true,
        likenessPermissionGranted: true,
        guardianApproved: false,
      });
    assert.equal(minorCardRes.status, 403);
    assert.equal(minorCardRes.body.guardianApprovalRequired, true);
  });

  it('7. Fantasy: virtual-points-only rejects cash stakes, prizes, and point transfers', async () => {
    await request(app)
      .put('/api/v1/admin/flags/fantasy_enabled')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true });

    const cashLeagueRes = await request(app)
      .post('/api/v1/fantasy/leagues')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ name: 'Paid League', entryFeeCents: 500, cashPrizeCents: 5000 });
    assert.equal(cashLeagueRes.status, 400);
    assert.equal(cashLeagueRes.body.virtualOnlyViolation, true);

    const transferRes = await request(app)
      .post('/api/v1/fantasy/transfer-points')
      .set('Authorization', `Bearer ${adultToken}`)
      .send({ toUserId: minorId, points: 50 });
    assert.equal(transferRes.status, 400);
  });
});
