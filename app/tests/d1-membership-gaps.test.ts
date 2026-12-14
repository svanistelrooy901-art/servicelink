// Tester gap tests for provider membership (phase 1): rules that survived a mutation
// check against d1-membership.test.ts, a real concurrent double grant, and one full
// lifecycle (trial -> lapsed -> granted) on real local D1. Test data only.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handle, type Env } from '../worker/index.ts';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { newToken } from '../worker/d1/auth.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import { membershipState } from '../src/lib/membershipRules.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedMembers } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MYT = 8 * HOUR;
const LAPSED = 'MEMBERSHIP_LAPSED';
const GRANT = '/api/admin/memberships/grant';
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let env: Env;
let n = 0;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const at = (ms: number) => new Date(ms).toISOString();
const expiredAt = () => Date.now() - 53 * DAY - HOUR;
function slot(days: number, hour: number) {
  const base = new Date(Date.now() + MYT + days * DAY);
  while (![2, 3, 4, 5].includes(base.getUTCDay())) base.setUTCDate(base.getUTCDate() + 1);
  return Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour) - MYT;
}
const weekly = Array.from({ length: 7 }, (_, d) => ({
  day: d,
  enabled: d !== 0,
  start: '09:00',
  end: '17:00',
}));
const bank = {
  bankName: 'Test Bank',
  accountName: 'Test Account',
  accountNumber: '000111222',
  instructions: '',
  qrPhoto: '',
};
const bookable = (slug: string) => ({
  ...makeupProfile(slug),
  services: [
    {
      id: 'basic',
      name: 'Basic',
      description: '',
      price: 50,
      priceBasis: 'hour',
      durationMinutes: 60,
      delivery: 'in-person',
    },
  ],
});
async function provider(verifiedAt: number | null = Date.now()) {
  const id = crypto.randomUUID();
  const slug = `gapmember-${++n}`;
  await seedMembers(db, [id], verifiedAt ?? Date.now());
  if (verifiedAt === null)
    await db.prepare('UPDATE sl_users SET email_verified_at = NULL WHERE id = ?1').bind(id).run();
  await db
    .prepare(
      'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
    )
    .bind(id, slug, JSON.stringify(bookable(slug)), Date.now())
    .run();
  await db
    .prepare(
      'INSERT INTO sl_booking_settings(user_id, enabled, weekly, payment_details) VALUES (?1, 1, ?2, ?3)',
    )
    .bind(id, JSON.stringify(weekly), JSON.stringify(bank))
    .run();
  return { id, slug };
}
async function admin() {
  const a = await provider();
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(a.id).run();
  return a;
}
const age = (id: string, verifiedAt: number) =>
  db.prepare('UPDATE sl_users SET email_verified_at = ?2 WHERE id = ?1').bind(id, verifiedAt).run();
function input(slug: string, start: number) {
  return {
    slug,
    serviceId: 'basic',
    mode: 'appointment',
    start: at(start),
    end: at(start + HOUR),
    stateId: 'my-07',
    subdivisionId: 'my-07-04',
    customerName: 'Customer Test',
    customerPhone: '60123456789',
    customerEmail: '',
    note: '',
    consent: true,
    requestId: crypto.randomUUID(),
  };
}
async function request(slug: string, start: number) {
  return (await rpc('sl_booking_create_request', {
    p_input: input(slug, start),
    p_token_hash: sha(`t-${crypto.randomUUID()}`),
    p_fingerprint: sha(`f-${crypto.randomUUID()}`),
  })) as string;
}
const workspace = (id: string) => rpc('sl_booking_workspace', {}, { id });
async function write(id: string, action: string, payload: unknown) {
  const revision = (await workspace(id)).revision;
  return rpc(
    'sl_booking_write',
    { p_action: action, p_payload: payload, p_revision: revision },
    { id },
  );
}
const act = (owner: string, id: string, action: string, accept?: unknown) =>
  write(owner, 'action', { id, action, ...(accept ? { accept } : {}) });
const manual = (slug: string, start: number) => ({
  input: input(slug, start),
  tokenHash: sha(`m-${crypto.randomUUID()}`),
  fingerprint: sha(`mf-${crypto.randomUUID()}`),
  accept: { amountDueCents: 0 },
});
/** Republish the provider's own bookable profile (same slug, so bookings keep working). */
async function publish(id: string, slug: string) {
  const revision = (await rpc('sl_profile_workspace', {}, { id }))?.revision ?? 0;
  const draft = bookable(slug);
  return rpc(
    'sl_write_workspace',
    {
      p_draft: draft,
      p_snapshot: publicSnapshot(draft as unknown as ProviderProfile),
      p_revision: revision,
      p_action: 'publish',
    },
    { id },
  );
}
const statusOf = (id: string) =>
  db.prepare('SELECT status FROM sl_bookings WHERE id = ?1').bind(id).first<string>('status');
const grants = (userId: string) =>
  db
    .prepare('SELECT count(*) AS n FROM sl_membership_grants WHERE user_id = ?1')
    .bind(userId)
    .first<number>('n');
async function session(userId: string) {
  const token = newToken();
  await db
    .prepare(
      'INSERT INTO sl_sessions(token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)',
    )
    .bind(sha(token), userId, Date.now(), Date.now() + DAY)
    .run();
  return token;
}
const post = (path: string, body: unknown, token: string) =>
  handle(
    new Request(ORIGIN + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        Origin: ORIGIN,
        'CF-Connecting-IP': '203.0.113.60',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }),
    env,
  );
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any });
const grantRpc = (
  db2: D1Database,
  adminId: string,
  userId: string,
  months: number,
  expected: string | null,
) =>
  d1Rpc(db2)(
    'sl_admin_membership_grant',
    { p_user_id: userId, p_months: months, p_expected_paid_until: expected },
    { id: adminId },
  );

before(async () => {
  ({ db, dispose } = await localD1());
  rpc = d1Rpc(db);
  env = {
    SL_ENVIRONMENT: 'staging',
    SL_APP_ORIGIN: ORIGIN,
    SL_BACKEND: 'd1',
    DB: db,
    SL_TOKEN_SECRET: 'test-only-'.repeat(8),
    SL_RATE_SECRET: 'rate-test-'.repeat(8),
    SL_BOOKINGS_ENABLED: 'true',
    ASSETS: { fetch: async () => new Response('fixture') },
  } as unknown as Env;
});
after(() => dispose?.());

test('lifecycle: trial works, lapsed is refused new work but keeps existing bookings, a grant unblocks all three', async () => {
  const p = await provider();
  const s = slot(3, 9);
  // Trial: accept, manual booking and publish all work.
  const first = await request(p.slug, s);
  await act(p.id, first, 'accept', { amountDueCents: 0 });
  assert.equal(await statusOf(first), 'confirmed');
  await write(p.id, 'manual', manual(p.slug, s + HOUR));
  assert.ok((await publish(p.id, p.slug)).published);
  // Commitments made during the trial.
  const toVerify = await request(p.slug, s + 2 * HOUR);
  await act(p.id, toVerify, 'accept', {
    amountDueCents: 1000,
    totalPriceCents: 5000,
    paymentDeadline: at(s + HOUR),
  });
  const toCancel = await request(p.slug, s + 3 * HOUR);
  await act(p.id, toCancel, 'accept', { amountDueCents: 0 });
  const toDecline = await request(p.slug, s + 4 * HOUR);
  const later = await request(p.slug, s + 5 * HOUR);

  // Past trial + grace: all three kinds of new work are refused.
  await age(p.id, expiredAt());
  await assert.rejects(act(p.id, later, 'accept', { amountDueCents: 0 }), { message: LAPSED });
  const revisionBefore = (await workspace(p.id)).revision;
  await assert.rejects(write(p.id, 'manual', manual(p.slug, s + 6 * HOUR)), { message: LAPSED });
  // Refused before anything is written: no request created and rolled back (revision unchanged).
  assert.equal((await workspace(p.id)).revision, revisionBefore);
  await assert.rejects(publish(p.id, p.slug), { message: LAPSED });
  assert.equal(await statusOf(later), 'requested');
  // Existing commitments stay manageable.
  await act(p.id, toVerify, 'verify');
  assert.equal(await statusOf(toVerify), 'confirmed');
  await act(p.id, toCancel, 'cancel');
  assert.equal(await statusOf(toCancel), 'cancelled');
  await act(p.id, toDecline, 'decline');
  assert.equal(await statusOf(toDecline), 'declined');

  // Admin grants 3 months (never paid, past grace: counted from now).
  const a = await admin();
  const g = await json(
    await post(GRANT, { userId: p.id, months: 3, expectedPaidUntil: null }, await session(a.id)),
  );
  assert.equal(g.status, 200);
  assert.equal(g.body.status, 'active');
  assert.equal(g.body.blocked, false);
  assert.equal(g.body.hasPaidBefore, true);
  // Unblocked again for all three.
  await act(p.id, later, 'accept', { amountDueCents: 0 });
  assert.equal(await statusOf(later), 'confirmed');
  await write(p.id, 'manual', manual(p.slug, s + 6 * HOUR));
  assert.ok((await publish(p.id, p.slug)).published);
});

test('concurrent grants with the same expectedPaidUntil: exactly one is written, the rest get 409', async () => {
  const a = await admin();
  const token = await session(a.id);
  const p = await provider(expiredAt());
  const results = await Promise.all(
    [3, 12, 3, 12, 3].map(async (months) =>
      json(await post(GRANT, { userId: p.id, months, expectedPaidUntil: null }, token)),
    ),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results));
  for (const r of results.filter((x) => x.status !== 200))
    assert.deepEqual(r, { status: 409, body: { error: 'MEMBERSHIP_CHANGED' } });
  assert.equal(await grants(p.id), 1);
});

test('interleaved grants (both read the same state before either writes): one wins, one MEMBERSHIP_CHANGED', async () => {
  const a = await admin();
  const p = await provider();
  // Hold every grant INSERT until both requests have reached it, so both passed the
  // up-front checks against the same stale paid-until.
  let arrived = 0;
  let release!: () => void;
  const both = new Promise<void>((r) => (release = r));
  const barrier = {
    prepare(sql: string) {
      if (!sql.startsWith('INSERT INTO sl_membership_grants')) return db.prepare(sql);
      return {
        bind: (...args: unknown[]) => ({
          all: async () => {
            if (++arrived === 2) release();
            await both;
            return db
              .prepare(sql)
              .bind(...args)
              .all();
          },
        }),
      };
    },
    batch: (s: D1PreparedStatement[]) => db.batch(s),
  } as unknown as D1Database;
  const settled = await Promise.allSettled([
    grantRpc(barrier, a.id, p.id, 12, null),
    grantRpc(barrier, a.id, p.id, 3, null),
  ]);
  assert.equal(arrived, 2, 'both reached the insert');
  const ok = settled.filter((r) => r.status === 'fulfilled');
  const bad = settled.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  assert.equal(ok.length, 1);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].reason.message, 'MEMBERSHIP_CHANGED');
  assert.equal(await grants(p.id), 1);
});

test('a non-admin learns nothing from the grant route: unknown user and bad input are 403, not 404/400', async () => {
  const p = await provider();
  const token = await session(p.id);
  for (const body of [
    { userId: crypto.randomUUID(), months: 12, expectedPaidUntil: null },
    { userId: p.id, months: 6, expectedPaidUntil: null },
    { userId: p.id, months: 12, expectedPaidUntil: 'not a date' },
  ])
    assert.deepEqual(await json(await post(GRANT, body, token)), {
      status: 403,
      body: { error: 'ADMIN_REQUIRED' },
    });
  assert.equal(await grants(p.id), 0);
});

test('an admin flag on an unverified account grants nothing and lists nothing', async () => {
  const ghostAdmin = await provider(null);
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(ghostAdmin.id).run();
  const target = await provider();
  await assert.rejects(rpc('sl_admin_memberships', {}, { id: ghostAdmin.id }), {
    message: 'ADMIN_REQUIRED',
  });
  await assert.rejects(grantRpc(db, ghostAdmin.id, target.id, 12, null), {
    message: 'ADMIN_REQUIRED',
  });
  assert.equal(await grants(target.id), 0);
});

test("grant re-checks the target's verification in the write itself", async () => {
  const a = await admin();
  const target = await provider(null); // unverified: the grant would count from now
  let first = true;
  const racing = {
    prepare(sql: string) {
      if (!sql.startsWith('INSERT INTO sl_membership_grants') || !first) return db.prepare(sql);
      first = false;
      return {
        bind: (...args: unknown[]) => ({
          all: async () => {
            // The target confirms their email (their trial starts) between read and write.
            await age(target.id, Date.now());
            return db
              .prepare(sql)
              .bind(...args)
              .all();
          },
        }),
      };
    },
    batch: (s: D1PreparedStatement[]) => db.batch(s),
  } as unknown as D1Database;
  await assert.rejects(grantRpc(racing, a.id, target.id, 12, null), {
    message: 'MEMBERSHIP_CHANGED',
  });
  assert.equal(await grants(target.id), 0);
});

test('an over-long userId is rejected as invalid (400), not looked up', async () => {
  const a = await admin();
  const token = await session(a.id);
  assert.deepEqual(
    await json(
      await post(GRANT, { userId: 'x'.repeat(101), months: 3, expectedPaidUntil: null }, token),
    ),
    { status: 400, body: { error: 'MEMBERSHIP_INVALID' } },
  );
});

test('a paid-until exactly at the trial end is still the trial, not active', () => {
  const verified = Date.parse('2027-01-10T09:30:00+08:00');
  const trialEnd = verified + 45 * DAY;
  const s = membershipState({ emailVerifiedAt: verified, paidUntil: trialEnd, now: verified });
  assert.equal(s.status, 'trial');
  assert.equal(
    membershipState({ emailVerifiedAt: verified, paidUntil: trialEnd + 1, now: verified }).status,
    'active',
  );
});
