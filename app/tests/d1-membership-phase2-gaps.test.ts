// Tester gap tests for provider membership (phase 2, A1 + A2), over HTTP through the real
// Worker on local D1: one lifecycle across both phases (trial -> blocked -> admin grant),
// the public profile keeping its full content while booking is off, and a paid (active)
// provider still accepting requests. Fictional test data only.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { handle, type Env } from '../worker/index.ts';
import { newToken } from '../worker/d1/auth.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedMembers } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MYT = 8 * HOUR;
const LAPSED_TEXT =
  'Your Service Link membership has expired. Renew to accept new bookings or publish your profile.';
const NOT_ACCEPTING =
  "This provider isn't accepting new bookings right now. Please check back later.";
let db: D1Database;
let dispose: () => Promise<void>;
let env: Env;
let n = 0;
let ip = 0;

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
      description: 'Fictional hourly service.',
      price: 50,
      priceBasis: 'hour',
      durationMinutes: 60,
      delivery: 'in-person',
    },
  ],
});
async function provider(verifiedAt = Date.now()) {
  const id = crypto.randomUUID();
  const slug = `p2member-${++n}`;
  await seedMembers(db, [id], verifiedAt);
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
const age = (id: string, verifiedAt: number) =>
  db.prepare('UPDATE sl_users SET email_verified_at = ?2 WHERE id = ?1').bind(id, verifiedAt).run();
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
/** Each call gets its own documentation-range IP so public rate limits never interfere. */
function post(path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'CF-Connecting-IP': `198.51.100.${(ip++ % 250) + 1}`,
    'Content-Type': 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return handle(
    new Request(ORIGIN + path, { method: 'POST', body: JSON.stringify(body), headers }),
    env,
  );
}
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any });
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
/** A customer's request over HTTP (proof is a fresh random token, as the browser sends). */
const customerRequest = async (slug: string, start: number) =>
  json(
    await post('/api/booking/request', {
      input: input(slug, start),
      proof: randomBytes(32).toString('hex'),
    }),
  );
const availability = async (slug: string) =>
  json(await post('/api/booking/availability', { slug }));
const publicProfile = async (slug: string) => json(await post('/api/profile/public', { slug }));
const bookingRevision = (id: string) =>
  db
    .prepare('SELECT revision FROM sl_booking_settings WHERE user_id = ?1')
    .bind(id)
    .first<number>('revision');
async function ownerAct(owner: string, token: string, payload: unknown) {
  return json(
    await post(
      '/api/booking/owner',
      { action: 'action', revision: await bookingRevision(owner), payload },
      token,
    ),
  );
}
async function ownerManual(owner: string, token: string, slug: string, start: number) {
  return json(
    await post(
      '/api/booking/owner',
      {
        action: 'manual',
        revision: await bookingRevision(owner),
        payload: {
          input: input(slug, start),
          proof: randomBytes(32).toString('hex'),
          accept: { amountDueCents: 0 },
        },
      },
      token,
    ),
  );
}
async function publish(owner: string, token: string, slug: string) {
  const revision =
    (await db
      .prepare('SELECT revision FROM sl_workspaces WHERE user_id = ?1')
      .bind(owner)
      .first<number>('revision')) ?? 0;
  const draft = bookable(slug);
  return json(
    await post(
      '/api/profile/write',
      {
        draft,
        snapshot: publicSnapshot(draft as unknown as ProviderProfile),
        revision,
        action: 'publish',
      },
      token,
    ),
  );
}
const statusOf = (id: string) =>
  db.prepare('SELECT status FROM sl_bookings WHERE id = ?1').bind(id).first<string>('status');
const bookingsOf = (id: string) =>
  db
    .prepare('SELECT count(*) AS n FROM sl_bookings WHERE provider_id = ?1')
    .bind(id)
    .first<number>('n');
/** Move a booking (and its capacity hold) into the past so it can be completed. */
async function endInPast(id: string) {
  const start = Date.now() - 3 * HOUR;
  await db
    .prepare('UPDATE sl_bookings SET starts_at = ?2, ends_at = ?3 WHERE id = ?1')
    .bind(id, start, start + HOUR)
    .run();
  await db
    .prepare('UPDATE sl_capacity SET starts_at = ?2, ends_at = ?3 WHERE booking_id = ?1')
    .bind(id, start, start + HOUR)
    .run();
}

before(async () => {
  ({ db, dispose } = await localD1());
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

test('lifecycle over HTTP: trial books, blocked refuses new work (A1/A2) but keeps commitments, a grant reopens everything', async () => {
  const p = await provider();
  const token = await session(p.id);
  const s = slot(3, 9);

  // Trial: a customer can request, the provider can accept and publish.
  const first = await customerRequest(p.slug, s);
  assert.equal(first.status, 201);
  assert.equal(await statusOf(first.body.id), 'requested');
  assert.equal(
    (
      await ownerAct(p.id, token, {
        id: first.body.id,
        action: 'accept',
        accept: { amountDueCents: 0 },
      })
    ).status,
    200,
  );
  assert.equal(await statusOf(first.body.id), 'confirmed');
  assert.equal((await publish(p.id, token, p.slug)).status, 200);
  assert.equal((await availability(p.slug)).body.accepting, true);
  // More commitments made during the trial.
  const toCancel = (await customerRequest(p.slug, s + HOUR)).body.id;
  await ownerAct(p.id, token, { id: toCancel, action: 'accept', accept: { amountDueCents: 0 } });
  const toVerify = (await customerRequest(p.slug, s + 2 * HOUR)).body.id;
  await ownerAct(p.id, token, {
    id: toVerify,
    action: 'accept',
    accept: { amountDueCents: 1000, totalPriceCents: 5000, paymentDeadline: at(s) },
  });
  assert.equal(await statusOf(toVerify), 'accepted');
  const pending = (await customerRequest(p.slug, s + 3 * HOUR)).body.id;

  // Blocked (past trial + 7-day grace).
  await age(p.id, expiredAt());
  // A1: a customer's new request is refused with the approved text and nothing is written.
  const count = await bookingsOf(p.id);
  const refused = await customerRequest(p.slug, s + 4 * HOUR);
  assert.deepEqual(refused, { status: 400, body: { error: NOT_ACCEPTING } });
  assert.equal(await bookingsOf(p.id), count);
  // Phase 1 still holds: no accept, manual booking or publish.
  const lapsed = { status: 403, body: { error: LAPSED_TEXT, code: 'MEMBERSHIP_LAPSED' } };
  assert.deepEqual(
    await ownerAct(p.id, token, { id: pending, action: 'accept', accept: { amountDueCents: 0 } }),
    lapsed,
  );
  assert.equal(await statusOf(pending), 'requested');
  assert.deepEqual(await ownerManual(p.id, token, p.slug, s + 5 * HOUR), lapsed);
  assert.equal(await bookingsOf(p.id), count);
  assert.deepEqual(await publish(p.id, token, p.slug), lapsed);
  // Existing commitments stay manageable: verify, cancel, complete.
  assert.equal((await ownerAct(p.id, token, { id: toVerify, action: 'verify' })).status, 200);
  assert.equal(await statusOf(toVerify), 'confirmed');
  assert.equal((await ownerAct(p.id, token, { id: toCancel, action: 'cancel' })).status, 200);
  assert.equal(await statusOf(toCancel), 'cancelled');
  await endInPast(first.body.id);
  assert.equal(
    (await ownerAct(p.id, token, { id: first.body.id, action: 'complete' })).status,
    200,
  );
  assert.equal(await statusOf(first.body.id), 'completed');
  // A2: the public profile keeps its content; only booking is off.
  const listed = await publicProfile(p.slug);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.profile.slug, p.slug);
  assert.equal(listed.body.profile.name, 'Kak Solek Test');
  assert.equal(listed.body.profile.bio, 'Fictional makeup profile for tests.');
  assert.deepEqual(
    listed.body.profile.services.map((x: { id: string; name: string; description: string }) => [
      x.id,
      x.name,
      x.description,
    ]),
    [['basic', 'Basic', 'Fictional hourly service.']],
  );
  const off = await availability(p.slug);
  assert.equal(off.status, 200);
  assert.equal(off.body.accepting, false);

  // The admin grants 12 months over HTTP: everything reopens.
  const adminId = crypto.randomUUID();
  await seedMembers(db, [adminId]);
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(adminId).run();
  const g = await json(
    await post(
      '/api/admin/memberships/grant',
      { userId: p.id, months: 12, expectedPaidUntil: null },
      await session(adminId),
    ),
  );
  assert.equal(g.status, 200);
  assert.equal(g.body.status, 'active');
  assert.equal((await availability(p.slug)).body.accepting, true);
  const again = await customerRequest(p.slug, s + 4 * HOUR);
  assert.equal(again.status, 201);
  assert.equal(await statusOf(again.body.id), 'requested');
  assert.equal(
    (await ownerAct(p.id, token, { id: pending, action: 'accept', accept: { amountDueCents: 0 } }))
      .status,
    200,
  );
  assert.equal(await statusOf(pending), 'confirmed');
  assert.equal((await ownerManual(p.id, token, p.slug, s + 5 * HOUR)).status, 200);
  assert.equal((await publish(p.id, token, p.slug)).status, 200);
});

test('A2 only for blocked: a paid (active) provider past the trial still takes requests', async () => {
  // Verified 60 days ago (trial and grace long over) but granted access until 30 days from now.
  const verified = Date.now() - 60 * DAY;
  const p = await provider(verified);
  await db
    .prepare(
      "INSERT INTO sl_membership_grants(user_id, admin_id, months, previous_until, new_until, granted_at) VALUES (?1, 'test-admin', 3, ?2, ?3, ?4)",
    )
    .bind(p.id, verified + 45 * DAY, Date.now() + 30 * DAY, Date.now() - 60 * DAY)
    .run();
  const a = await availability(p.slug);
  assert.equal(a.body.accepting, true);
  const r = await customerRequest(p.slug, slot(4, 10));
  assert.equal(r.status, 201);
  assert.equal(await statusOf(r.body.id), 'requested');
});

test('A1 is checked at request time: a provider who lapses between page load and submit is refused', async () => {
  const p = await provider();
  // The customer loaded the booking page while the provider was still in trial.
  assert.equal((await availability(p.slug)).body.accepting, true);
  await age(p.id, expiredAt());
  const before = await bookingsOf(p.id);
  assert.deepEqual(await customerRequest(p.slug, slot(5, 10)), {
    status: 400,
    body: { error: NOT_ACCEPTING },
  });
  assert.equal(await bookingsOf(p.id), before);
});

test('GET /api/membership still answers when the payment-QR storage fails (QR just hidden)', async () => {
  const p = await provider();
  const token = await session(p.id);
  const broken = {
    ...env,
    MEDIA: {
      head: async () => {
        throw new Error('R2 unavailable (test)');
      },
      get: async () => {
        throw new Error('R2 unavailable (test)');
      },
    },
  } as unknown as Env;
  const r = await json(
    await handle(
      new Request(`${ORIGIN}/api/membership`, {
        headers: {
          Origin: ORIGIN,
          'CF-Connecting-IP': '198.51.100.251',
          Authorization: `Bearer ${token}`,
        },
      }),
      broken,
    ),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'trial');
  assert.equal(r.body.payment.qr, false);
});
