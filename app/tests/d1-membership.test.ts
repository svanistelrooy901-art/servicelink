// Provider membership on real local D1: a provider past the 7-day grace period cannot take
// on new work (accept, manual booking, publish) and nothing is left half-written, a provider
// in grace works normally, existing bookings stay manageable, and the membership and admin
// routes (session-gated, admin rights read fresh from D1, stale grants refused).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handle, type Env } from '../worker/index.ts';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { newToken } from '../worker/d1/auth.ts';
import { publicSnapshot } from '../src/lib/profile.ts';
import { addCalendarMonths } from '../src/lib/membershipRules.ts';
import type { ProviderProfile } from '../src/lib/types.ts';
import { localD1, seedMembers } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MYT = 8 * HOUR;
const LAPSED = 'MEMBERSHIP_LAPSED';
const LAPSED_TEXT =
  'Your Service Link membership has expired. Renew to accept new bookings or publish your profile.';
const NOT_ACCEPTING =
  "This provider isn't accepting new bookings right now. Please check back later.";
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let env: Env;
const subdivisionId = 'my-07-04'; // covered by the makeup fixture
let n = 0;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const at = (ms: number) => new Date(ms).toISOString();
/** Verified this long ago: past trial (45 d) + grace (7 d), or inside grace. */
const expiredAt = () => Date.now() - 53 * DAY - HOUR;
const graceAt = () => Date.now() - 46 * DAY;
/** Next Malaysia-local Tue–Fri at least `days` ahead, at `hour`:00 MYT. */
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

/** The makeup fixture with one hourly 60-minute service, so several bookings fit a day. */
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
/** A provider with a published profile and bookings enabled, verified at `verifiedAt`. */
async function provider(verifiedAt = Date.now()) {
  const id = crypto.randomUUID();
  const slug = `member-${++n}`;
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

function input(slug: string, start: number) {
  return {
    slug,
    serviceId: 'basic',
    mode: 'appointment',
    start: at(start),
    end: at(start + HOUR),
    stateId: 'my-07',
    subdivisionId,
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
const workspace = (id: string, r = rpc) => r('sl_booking_workspace', {}, { id });
async function write(id: string, action: string, payload: unknown, r = rpc) {
  const revision = (await workspace(id, r)).revision;
  return r(
    'sl_booking_write',
    { p_action: action, p_payload: payload, p_revision: revision },
    { id },
  );
}
const act = (owner: string, id: string, action: string, accept?: unknown, r = rpc) =>
  write(owner, 'action', { id, action, ...(accept ? { accept } : {}) }, r);
const free = { amountDueCents: 0 };
const deposit = (start: number) => ({
  amountDueCents: 1000,
  totalPriceCents: 5000,
  paymentDeadline: at(start - HOUR),
});
const statusOf = (id: string) =>
  db.prepare('SELECT status FROM sl_bookings WHERE id = ?1').bind(id).first<string>('status');
const count = (sql: string, ...binds: unknown[]) =>
  db
    .prepare(`SELECT count(*) AS n FROM ${sql}`)
    .bind(...binds)
    .first<number>('n');
const revisionOf = (id: string) =>
  db
    .prepare('SELECT revision FROM sl_booking_settings WHERE user_id = ?1')
    .bind(id)
    .first<number>('revision');

/** A live D1 session for `userId` (only its hash is stored, as in worker/d1/auth.ts). */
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
function call(path: string, init: RequestInit & { token?: string } = {}, target = env) {
  const headers: Record<string, string> = { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.50' };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body) headers['Content-Type'] = 'application/json';
  return handle(new Request(ORIGIN + path, { ...init, headers }), target);
}
const get = (path: string, token?: string, target = env) => call(path, { token }, target);
const post = (path: string, body: unknown, token?: string, target = env) =>
  call(path, { method: 'POST', body: JSON.stringify(body), token }, target);
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any });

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

test('migration: is_admin defaults to 0 and grants are checked (months, new_until > previous_until)', async () => {
  const [p] = [await provider()];
  assert.equal(
    await db.prepare('SELECT is_admin FROM sl_users WHERE id = ?1').bind(p.id).first('is_admin'),
    0,
  );
  const insert = (months: number, prev: number, next: number) =>
    db
      .prepare(
        "INSERT INTO sl_membership_grants(user_id, admin_id, months, previous_until, new_until, granted_at) VALUES (?1, 'x', ?2, ?3, ?4, 1)",
      )
      .bind(p.id, months, prev, next)
      .run();
  await assert.rejects(insert(6, 1, 2), /CHECK constraint failed/);
  await assert.rejects(insert(3, 2, 2), /CHECK constraint failed/);
  await assert.rejects(
    db.prepare('UPDATE sl_users SET is_admin = 2 WHERE id = ?1').bind(p.id).run(),
    /CHECK constraint failed/,
  );
  await insert(3, 1, 2);
  await db.prepare('DELETE FROM sl_users WHERE id = ?1').bind(p.id).run();
  assert.equal(await count('sl_membership_grants WHERE user_id = ?1', p.id), 0, 'cascade delete');
});

test('expired provider: accept is refused with MEMBERSHIP_LAPSED and nothing changes', async () => {
  const p = await provider();
  const s = slot(3, 10);
  const id = await request(p.slug, s);
  const paidId = await request(p.slug, s + 2 * HOUR);
  await age(p.id, expiredAt());
  const revision = await revisionOf(p.id);
  const events = await count('sl_booking_events WHERE booking_id = ?1', id);
  await assert.rejects(act(p.id, id, 'accept', free), { message: LAPSED });
  await assert.rejects(act(p.id, paidId, 'accept', deposit(s + 2 * HOUR)), { message: LAPSED });
  assert.equal(await statusOf(id), 'requested');
  assert.equal(await statusOf(paidId), 'requested');
  assert.equal(await count('sl_capacity WHERE provider_id = ?1', p.id), 0);
  assert.equal(await count('sl_booking_events WHERE booking_id = ?1', id), events);
  assert.equal(await revisionOf(p.id), revision);

  // Over HTTP the code comes back as a 403 with the code as the error.
  const token = await session(p.id);
  const r = await json(
    await post(
      '/api/booking/owner',
      { action: 'action', revision, payload: { id, action: 'accept', accept: free } },
      token,
    ),
  );
  assert.deepEqual(r, { status: 403, body: { error: LAPSED_TEXT, code: LAPSED } });
  assert.equal(await statusOf(id), 'requested');
});

test('expired provider: manual booking is refused before anything is written', async () => {
  const p = await provider(expiredAt());
  const s = slot(4, 10);
  const before = await count('sl_bookings WHERE provider_id = ?1', p.id);
  const revision = await revisionOf(p.id);
  const manual = {
    input: input(p.slug, s),
    tokenHash: sha('manual-token'),
    fingerprint: sha('manual-fp'),
    accept: free,
  };
  await assert.rejects(write(p.id, 'manual', manual), { message: LAPSED });
  assert.equal(await count('sl_bookings WHERE provider_id = ?1', p.id), before);
  assert.equal(await count('sl_capacity WHERE provider_id = ?1', p.id), 0);
  assert.equal(await revisionOf(p.id), revision, 'no request was created and rolled back');
});

test('expired provider: publish is refused (HTTP 403), saving a draft and unpublishing still work', async () => {
  const id = crypto.randomUUID();
  await seedMembers(db, [id], expiredAt());
  const owner = { id };
  const draft = makeupProfile(`lapsed-${++n}`);
  const snap = publicSnapshot(draft as ProviderProfile);
  const writeWs = (action: string, revision: number, snapshot: unknown = null) =>
    rpc(
      'sl_write_workspace',
      { p_draft: draft, p_snapshot: snapshot, p_revision: revision, p_action: action },
      owner,
    );
  await assert.rejects(writeWs('publish', 0, snap), { message: LAPSED });
  assert.equal(await count('sl_workspaces WHERE user_id = ?1', id), 0, 'no workspace row left');
  assert.equal(await count('sl_public_profiles WHERE user_id = ?1', id), 0);

  const saved = await writeWs('save', 0);
  assert.equal(saved.revision, 1);
  assert.equal(saved.published, null);

  const token = await session(id);
  const r = await json(
    await post(
      '/api/profile/write',
      { draft, snapshot: snap, revision: 1, action: 'publish' },
      token,
    ),
  );
  assert.deepEqual(r, { status: 403, body: { error: LAPSED_TEXT, code: LAPSED } });
  assert.equal((await rpc('sl_profile_workspace', {}, owner)).revision, 1);

  // A profile published before the lapse can still be taken down.
  await db
    .prepare(
      'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
    )
    .bind(id, draft.slug, JSON.stringify(snap), Date.now())
    .run();
  const down = await rpc(
    'sl_write_workspace',
    { p_draft: null, p_snapshot: null, p_revision: 1, p_action: 'unpublish' },
    owner,
  );
  assert.equal(down.published, null);
  assert.equal(await count('sl_public_profiles WHERE user_id = ?1', id), 0);
});

test('an owner with no account row is refused (fails closed)', async () => {
  const ghost = { id: `ghost-${crypto.randomUUID()}` };
  const draft = makeupProfile(`ghost-${++n}`);
  await assert.rejects(
    rpc(
      'sl_write_workspace',
      {
        p_draft: draft,
        p_snapshot: publicSnapshot(draft as ProviderProfile),
        p_revision: 0,
        p_action: 'publish',
      },
      ghost,
    ),
    { message: LAPSED },
  );
});

test('provider inside the 7-day grace window works normally: accept, manual booking, publish', async () => {
  const p = await provider(graceAt());
  const s = slot(5, 10);
  const id = await request(p.slug, s);
  await act(p.id, id, 'accept', free);
  assert.equal(await statusOf(id), 'confirmed');
  const w = await write(p.id, 'manual', {
    input: input(p.slug, s + 2 * HOUR),
    tokenHash: sha('grace-token'),
    fingerprint: sha('grace-fp'),
    accept: free,
  });
  assert.equal(w.bookings.filter((b: any) => b.status === 'confirmed').length, 2);
  const draft = makeupProfile(`grace-${++n}`);
  const published = await rpc(
    'sl_write_workspace',
    {
      p_draft: draft,
      p_snapshot: publicSnapshot(draft as ProviderProfile),
      p_revision: 0,
      p_action: 'publish',
    },
    { id: p.id },
  );
  assert.equal(published.published.slug, draft.slug);
});

test('existing bookings stay manageable after the lapse: verify, decline, cancel, complete', async () => {
  const p = await provider();
  const s = slot(6, 10);
  const paid = await request(p.slug, s);
  const toCancel = await request(p.slug, s + 2 * HOUR);
  const toComplete = await request(p.slug, s + 4 * HOUR);
  const toDecline = await request(p.slug, s + 6 * HOUR);
  await act(p.id, paid, 'accept', deposit(s));
  await act(p.id, toCancel, 'accept', free);
  await act(p.id, toComplete, 'accept', free);
  await age(p.id, expiredAt());

  await act(p.id, paid, 'verify');
  assert.equal(await statusOf(paid), 'confirmed');
  await act(p.id, toDecline, 'decline');
  assert.equal(await statusOf(toDecline), 'declined');
  await act(p.id, toCancel, 'cancel');
  assert.equal(await statusOf(toCancel), 'cancelled');
  // Complete after the booking ends (fake clock); the provider is even further lapsed then.
  const ended = d1Rpc(db, () => s + 6 * HOUR);
  await act(p.id, toComplete, 'complete', undefined, ended);
  assert.equal(await statusOf(toComplete), 'completed');
  // Reads still work.
  assert.equal((await workspace(p.id)).bookings.length, 4);
});

test('GET /api/membership: session required; state, reference, options and payment config', async () => {
  assert.equal((await get('/api/membership')).status, 401);
  const p = await provider();
  const token = await session(p.id);
  const r = await json(await get('/api/membership', token));
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'trial');
  assert.equal(r.body.blocked, false);
  assert.equal(r.body.paidUntil, null);
  assert.equal(r.body.hasPaidBefore, false);
  assert.equal(r.body.isAdmin, false);
  assert.match(r.body.reference, /^SLM-[0-9A-F]{8}$/);
  assert.equal(r.body.reference, `SLM-${p.id.slice(0, 8).toUpperCase()}`);
  assert.deepEqual(r.body.options, [{ kind: 'first-year', months: 12, cents: 4900 }]);
  assert.deepEqual(r.body.payment, {
    bankName: null,
    accountName: null,
    accountNumber: null,
    whatsapp: null,
    qr: false,
  });
  assert.ok(Date.parse(r.body.graceEndsAt) - Date.parse(r.body.trialEndsAt) === 7 * DAY);

  // Placeholder configuration (fake values): trimmed, WhatsApp normalized, blanks stay null.
  const configured = {
    ...env,
    SL_MEMBERSHIP_BANK_NAME: ' Example Bank ',
    SL_MEMBERSHIP_ACCOUNT_NAME: '   ',
    SL_MEMBERSHIP_ACCOUNT_NUMBER: '0000-1111',
    SL_MEMBERSHIP_WHATSAPP: '012-000 0000',
  } as Env;
  const c = await json(await get('/api/membership', token, configured));
  assert.deepEqual(c.body.payment, {
    bankName: 'Example Bank',
    accountName: null,
    accountNumber: '0000-1111',
    whatsapp: '60120000000',
    qr: false,
  });
  const bad = await json(
    await get('/api/membership', token, { ...env, SL_MEMBERSHIP_WHATSAPP: 'not a number' } as Env),
  );
  assert.equal(bad.body.payment.whatsapp, null);
  assert.equal((await call('/api/membership', { method: 'POST', token })).status, 405);
});

test('GET /api/membership/qr: fixed R2 key, image types only, media headers', async () => {
  const p = await provider();
  const token = await session(p.id);
  assert.equal((await get('/api/membership/qr')).status, 401);
  assert.equal((await get('/api/membership/qr', token)).status, 404, 'no R2 binding');
  const store = new Map<string, { body: string | Uint8Array; type?: string }>();
  const meta = (o: { type?: string }) => (o.type ? { contentType: o.type } : {});
  const media = {
    // Honours range.length (the worker's byte sniff), like R2's ranged get.
    get: async (key: string, options?: { range?: { length?: number } }) => {
      const o = store.get(key);
      if (!o) return null;
      const bytes = new Uint8Array(await new Response(o.body).arrayBuffer());
      const part = options?.range?.length ? bytes.slice(0, options.range.length) : bytes;
      return {
        body: new Response(part).body!,
        arrayBuffer: async () => part.buffer,
        httpMetadata: meta(o),
      };
    },
    head: async (key: string) => {
      const o = store.get(key);
      return o ? { httpMetadata: meta(o) } : null;
    },
  } as unknown as R2Bucket;
  const qrFlag = async () =>
    (await json(await get('/api/membership', token, target))).body.payment.qr;
  const target = { ...env, MEDIA: media } as Env;
  assert.equal((await get('/api/membership/qr', token, target)).status, 404, 'missing object');
  assert.equal(await qrFlag(), false);
  for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
    store.set('sl-membership/payment-qr', { body: 'fake-image', type });
    const r = await get('/api/membership/qr', token, target);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('Content-Type'), type);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(await r.text(), 'fake-image');
    assert.equal(await qrFlag(), true, type);
  }
  for (const type of ['image/svg+xml', 'text/html', undefined]) {
    store.set('sl-membership/payment-qr', { body: '<svg/>', type });
    assert.equal((await get('/api/membership/qr', token, target)).status, 404, String(type));
    assert.equal(await qrFlag(), false, String(type));
  }
});

test('GET /api/membership/qr: untyped or octet-stream upload is served by its PNG/JPEG/WebP bytes', async () => {
  const p = await provider();
  const token = await session(p.id);
  const store = new Map<string, { body: Uint8Array; type?: string }>();
  const meta = (o: { type?: string }) => (o.type ? { contentType: o.type } : {});
  const ranges: (number | undefined)[] = [];
  const media = {
    get: async (key: string, options?: { range?: { length?: number } }) => {
      ranges.push(options?.range?.length);
      const o = store.get(key);
      if (!o) return null;
      const part = options?.range?.length ? o.body.slice(0, options.range.length) : o.body;
      return {
        body: new Response(part).body!,
        arrayBuffer: async () => part.buffer,
        httpMetadata: meta(o),
      };
    },
    head: async (key: string) => {
      const o = store.get(key);
      return o ? { httpMetadata: meta(o) } : null;
    },
  } as unknown as R2Bucket;
  const target = { ...env, MEDIA: media } as Env;
  const qrFlag = async () =>
    (await json(await get('/api/membership', token, target))).body.payment.qr;
  const enc = (t: string) => new TextEncoder().encode(t);
  const bytes = (...b: number[]) => new Uint8Array([...b, 0x00, 0x01, 0x02, 0x03]);
  const images: [string, Uint8Array][] = [
    ['image/png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
    ['image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0)],
    ['image/webp', bytes(0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50)],
  ];
  for (const stored of [undefined, 'application/octet-stream']) {
    for (const [type, body] of images) {
      store.set('sl-membership/payment-qr', { body, type: stored });
      const r = await get('/api/membership/qr', token, target);
      assert.equal(r.status, 200, `${stored} ${type}`);
      assert.equal(r.headers.get('Content-Type'), type);
      assert.equal(r.headers.get('Cache-Control'), 'no-store');
      assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
      assert.deepEqual(new Uint8Array(await r.arrayBuffer()), body, 'full body, not the probe');
      assert.equal(await qrFlag(), true, `${stored} ${type}`);
    }
    // Not one of the three signatures (text, SVG, truncated PNG, RIFF non-WebP, empty): 404.
    for (const body of [
      enc('hello, not an image'),
      enc('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20]),
      new Uint8Array([]),
    ]) {
      store.set('sl-membership/payment-qr', { body, type: stored });
      assert.equal((await get('/api/membership/qr', token, target)).status, 404, String(stored));
      assert.equal(await qrFlag(), false, String(stored));
    }
  }
  // A correctly typed upload skips the byte probe: only the full-body get runs.
  ranges.length = 0;
  store.set('sl-membership/payment-qr', { body: images[0][1], type: 'image/png' });
  assert.equal((await get('/api/membership/qr', token, target)).status, 200);
  assert.deepEqual(ranges, [undefined]);
  // A stored non-image type is sniffed too, but only the three image signatures pass.
  store.set('sl-membership/payment-qr', { body: enc('<html></html>'), type: 'text/html' });
  assert.equal((await get('/api/membership/qr', token, target)).status, 404);
});

test('GET /api/membership/qr: sniff needs every signature byte; near-misses 404 and the flag agrees', async () => {
  const p = await provider();
  const token = await session(p.id);
  const store = new Map<string, { body: Uint8Array; type?: string }>();
  const meta = (o: { type?: string }) => (o.type ? { contentType: o.type } : {});
  const ranges: (number | undefined)[] = [];
  const media = {
    get: async (key: string, options?: { range?: { length?: number } }) => {
      ranges.push(options?.range?.length);
      const o = store.get(key);
      if (!o) return null;
      const part = options?.range?.length ? o.body.slice(0, options.range.length) : o.body;
      return {
        body: new Response(part).body!,
        arrayBuffer: async () => part.buffer,
        httpMetadata: meta(o),
      };
    },
    head: async (key: string) => {
      const o = store.get(key);
      return o ? { httpMetadata: meta(o) } : null;
    },
  } as unknown as R2Bucket;
  const target = { ...env, MEDIA: media } as Env;
  const qrFlag = async () =>
    (await json(await get('/api/membership', token, target))).body.payment.qr;
  const pad = (b: number[]) => new Uint8Array([...b, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
  // Checked byte positions per signature (WebP bytes 4-7 are the RIFF size, not checked).
  const sigs: [string, number[], number[]][] = [
    ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 1, 2, 3, 4, 5, 6, 7]],
    ['image/jpeg', [0xff, 0xd8, 0xff], [0, 1, 2]],
    [
      'image/webp',
      [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
      [0, 1, 2, 3, 8, 9, 10, 11],
    ],
  ];
  // Route status and the /api/membership flag must agree for the same stored object.
  const expectServed = async (body: Uint8Array, want: string | null, label: string) => {
    store.set('sl-membership/payment-qr', { body, type: 'application/octet-stream' });
    const r = await get('/api/membership/qr', token, target);
    const flag = await qrFlag();
    if (want) {
      assert.equal(r.status, 200, label);
      assert.equal(r.headers.get('Content-Type'), want, label);
      assert.deepEqual(new Uint8Array(await r.arrayBuffer()), body, label);
      assert.equal(flag, true, label);
    } else {
      assert.equal(r.status, 404, label);
      assert.equal(flag, false, label);
    }
  };
  for (const [type, sig, checked] of sigs) {
    // Exact signature with nothing after it is still that image type.
    await expectServed(new Uint8Array(sig), type, `${type} exact`);
    // Any single checked byte wrong: not that type (and not mistaken for another).
    for (const i of checked) {
      const wrong = [...sig];
      wrong[i] = wrong[i] ^ 0x01;
      await expectServed(pad(wrong), null, `${type} byte ${i} flipped`);
    }
    // One byte short of the full signature: no false positive.
    await expectServed(new Uint8Array(sig.slice(0, -1)), null, `${type} one byte short`);
  }
  // Starts like PNG, then garbage.
  await expectServed(pad([0x89, 0x50, 0x41, 0x42, 0x43]), null, 'png prefix then garbage');
  await expectServed(new Uint8Array([0x89, 0x50]), null, 'two-byte png prefix');
  // A RIFF/WAVE audio file is RIFF but not WebP.
  const wave = [0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45];
  await expectServed(pad(wave), null, 'RIFF WAVE');
  // The sniff reads only the first 16 bytes, never the whole (possibly large) upload.
  ranges.length = 0;
  store.set('sl-membership/payment-qr', {
    body: new Uint8Array([0xff, 0xd8, 0xff, ...new Array(4096).fill(0x20)]),
    type: 'application/octet-stream',
  });
  assert.equal((await get('/api/membership/qr', token, target)).status, 200);
  assert.deepEqual(ranges, [16, undefined], 'one 16-byte probe, then the full body');
});

test('admin routes: 401 signed out, 403 for a non-admin (D1 flag read fresh every call)', async () => {
  const p = await provider();
  const token = await session(p.id);
  assert.equal((await get('/api/admin/memberships')).status, 401);
  assert.equal((await post('/api/admin/memberships/grant', {})).status, 401);
  assert.deepEqual(await json(await get('/api/admin/memberships', token)), {
    status: 403,
    body: { error: 'ADMIN_REQUIRED' },
  });
  const grant = { userId: p.id, months: 12, expectedPaidUntil: null };
  assert.deepEqual(await json(await post('/api/admin/memberships/grant', grant, token)), {
    status: 403,
    body: { error: 'ADMIN_REQUIRED' },
  });
  assert.equal(await count('sl_membership_grants WHERE user_id = ?1', p.id), 0);
  // Becoming an admin takes effect on the next call (no cached check)…
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(p.id).run();
  assert.equal((await get('/api/admin/memberships', token)).status, 200);
  // …and so does losing it.
  await db.prepare('UPDATE sl_users SET is_admin = 0 WHERE id = ?1').bind(p.id).run();
  assert.equal((await get('/api/admin/memberships', token)).status, 403);
  assert.equal((await call('/api/admin/memberships', { method: 'DELETE', token })).status, 405);
  assert.equal((await get('/api/admin/memberships/grant', token)).status, 405);
  assert.equal((await get('/api/admin/other', token)).status, 404);
});

test('admin list and grant: computed state, names, last grant; stale or doubled grants are refused', async () => {
  const admin = await provider();
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(admin.id).run();
  const token = await session(admin.id);
  const target = await provider();
  // A request that arrived during the trial, before the lapse.
  const s = slot(7, 10);
  const pending = await request(target.slug, s);
  await age(target.id, expiredAt());
  const draftOnly = crypto.randomUUID();
  await seedMembers(db, [draftOnly]);
  await db
    .prepare('INSERT INTO sl_workspaces(user_id, draft, revision, saved_at) VALUES (?1, ?2, 1, 1)')
    .bind(draftOnly, JSON.stringify({ name: '  Draft Name  ' }))
    .run();
  const bare = crypto.randomUUID();
  await seedMembers(db, [bare]);

  const list = await json(await get('/api/admin/memberships', token));
  assert.equal(list.status, 200);
  assert.equal(list.body.limit, 500);
  const row = (id: string) => list.body.providers.find((x: any) => x.id === id);
  assert.equal(row(target.id).status, 'expired');
  assert.equal(row(target.id).blocked, true);
  assert.equal(row(target.id).displayName, makeupProfile(target.slug).name);
  assert.equal(row(target.id).email, `${target.id}@example.invalid`);
  assert.equal(row(target.id).lastGrant, null);
  assert.equal(row(target.id).hasPaidBefore, false);
  assert.match(row(target.id).reference, /^SLM-[0-9A-F]{8}$/);
  assert.equal(row(admin.id).isAdmin, true);
  assert.equal(row(draftOnly).displayName, 'Draft Name');
  assert.equal(row(bare).displayName, `${bare}@example.invalid`);

  // Expired: 12 months from now. The provider can accept again.
  const t0 = Date.now();
  const g = await json(
    await post(
      '/api/admin/memberships/grant',
      { userId: target.id, months: 12, expectedPaidUntil: null },
      token,
    ),
  );
  assert.equal(g.status, 200);
  assert.equal(g.body.status, 'active');
  assert.equal(g.body.hasPaidBefore, true);
  assert.equal(g.body.lastGrant.months, 12);
  const paidUntil = Date.parse(g.body.paidUntil);
  const base = Date.parse(g.body.lastGrant.grantedAt);
  assert.ok(base >= t0 && base <= Date.now());
  assert.equal(paidUntil, addCalendarMonths(base, 12));
  const stored = await db
    .prepare('SELECT admin_id, months, new_until FROM sl_membership_grants WHERE user_id = ?1')
    .bind(target.id)
    .first<any>();
  assert.deepEqual(stored, { admin_id: admin.id, months: 12, new_until: paidUntil });
  await act(target.id, pending, 'accept', free);
  assert.equal(await statusOf(pending), 'confirmed');

  // The same submission again (double click or a second tab) is refused: nothing added.
  const again = await json(
    await post(
      '/api/admin/memberships/grant',
      { userId: target.id, months: 12, expectedPaidUntil: null },
      token,
    ),
  );
  assert.deepEqual(again, { status: 409, body: { error: 'MEMBERSHIP_CHANGED' } });
  assert.equal(await count('sl_membership_grants WHERE user_id = ?1', target.id), 1);

  // Renewal while active extends from the current paid-until.
  const renewed = await json(
    await post(
      '/api/admin/memberships/grant',
      { userId: target.id, months: 3, expectedPaidUntil: g.body.paidUntil },
      token,
    ),
  );
  assert.equal(renewed.status, 200);
  assert.equal(Date.parse(renewed.body.paidUntil), addCalendarMonths(paidUntil, 3));
  assert.equal(renewed.body.lastGrant.previousUntil, g.body.paidUntil);
  const me = await json(await get('/api/membership', await session(target.id)));
  assert.equal(me.body.hasPaidBefore, true);
  assert.deepEqual(
    me.body.options.map((o: any) => [o.months, o.cents]),
    [
      [3, 2970],
      [12, 9900],
    ],
  );
});

test('grant in grace extends from the old access end; bad input and unknown users are refused', async () => {
  const admin = await provider();
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(admin.id).run();
  const token = await session(admin.id);
  const verified = graceAt();
  const target = await provider(verified);
  const g = await json(
    await post(
      '/api/admin/memberships/grant',
      { userId: target.id, months: 3, expectedPaidUntil: null },
      token,
    ),
  );
  assert.equal(g.status, 200);
  const trialEnd = verified + 45 * DAY;
  assert.equal(Date.parse(g.body.paidUntil), addCalendarMonths(trialEnd, 3));
  assert.equal(Date.parse(g.body.lastGrant.previousUntil), trialEnd);

  const grant = (body: unknown) => post('/api/admin/memberships/grant', body, token);
  for (const body of [
    { userId: target.id, months: 6, expectedPaidUntil: g.body.paidUntil },
    { userId: target.id, months: '12', expectedPaidUntil: g.body.paidUntil },
    { userId: 42, months: 12, expectedPaidUntil: null },
    { userId: target.id, months: 12, expectedPaidUntil: 'not a date' },
    { userId: target.id, months: 12 },
  ])
    assert.deepEqual(await json(await grant(body)), {
      status: 400,
      body: { error: 'MEMBERSHIP_INVALID' },
    });
  assert.deepEqual(
    await json(await grant({ userId: crypto.randomUUID(), months: 3, expectedPaidUntil: null })),
    { status: 404, body: { error: 'MEMBERSHIP_NOT_FOUND' } },
  );
  // A stale expected value (what the admin saw before the first grant) changes nothing.
  assert.equal(
    (await grant({ userId: target.id, months: 12, expectedPaidUntil: null })).status,
    409,
  );
  assert.equal(await count('sl_membership_grants WHERE user_id = ?1', target.id), 1);
});

test('grant re-checks admin rights in the write itself', async () => {
  const admin = await provider();
  await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(admin.id).run();
  const target = await provider();
  // Revoke between the up-front check and the insert: the insert's own guard refuses.
  let reads = 0;
  const racing = {
    prepare(sql: string) {
      if (sql.startsWith('INSERT INTO sl_membership_grants') && reads++ === 0)
        return {
          bind: (...args: unknown[]) => ({
            all: async () => {
              await db
                .prepare('UPDATE sl_users SET is_admin = 0 WHERE id = ?1')
                .bind(admin.id)
                .run();
              return db
                .prepare(sql)
                .bind(...args)
                .all();
            },
          }),
        };
      return db.prepare(sql);
    },
    batch: (s: D1PreparedStatement[]) => db.batch(s),
  } as unknown as D1Database;
  await assert.rejects(
    d1Rpc(racing)(
      'sl_admin_membership_grant',
      { p_user_id: target.id, p_months: 12, p_expected_paid_until: null },
      { id: admin.id },
    ),
    { message: 'ADMIN_REQUIRED' },
  );
  assert.equal(await count('sl_membership_grants WHERE user_id = ?1', target.id), 0);
});

test('Supabase backend: membership and admin routes are 404', async () => {
  const supabase = { ...env, SL_BACKEND: undefined, SL_PROJECT_REF: 'abcdefghij0123456789' } as Env;
  supabase.SUPABASE_URL = `https://${supabase.SL_PROJECT_REF}.supabase.co`;
  supabase.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  supabase.SUPABASE_SECRET_KEY = 'test-secret';
  for (const path of ['/api/membership', '/api/membership/qr', '/api/admin/memberships'])
    assert.equal((await get(path, 'x', supabase)).status, 404, path);
  assert.equal((await post('/api/admin/memberships/grant', {}, 'x', supabase)).status, 404);
});

test('customers: a blocked provider gets no new requests (approved text) and availability says so', async () => {
  const p = await provider(expiredAt());
  const before = await count('sl_bookings WHERE provider_id = ?1', p.id);
  await assert.rejects(request(p.slug, slot(8, 10)), { message: NOT_ACCEPTING });
  assert.equal(await count('sl_bookings WHERE provider_id = ?1', p.id), before);
  const r = await json(
    await post('/api/booking/request', {
      input: input(p.slug, slot(8, 11)),
      proof: sha('c-proof'),
    }),
  );
  assert.deepEqual(r, { status: 400, body: { error: NOT_ACCEPTING } });
  assert.equal(await count('sl_bookings WHERE provider_id = ?1', p.id), before);
  // The public profile stays listed; only booking is off.
  const listed = await json(await post('/api/profile/public', { slug: p.slug }));
  assert.equal(listed.body.profile.slug, p.slug);
  const a = await json(await post('/api/booking/availability', { slug: p.slug }));
  assert.equal(a.status, 200);
  assert.equal(a.body.accepting, false);
  assert.equal(a.body.settings.enabled, true);
});

test('customers: trial and grace providers still receive requests; availability accepting is true', async () => {
  for (const verifiedAt of [Date.now(), graceAt()]) {
    const p = await provider(verifiedAt);
    const id = await request(p.slug, slot(9, 10));
    assert.equal(await statusOf(id), 'requested');
    const a = await json(await post('/api/booking/availability', { slug: p.slug }));
    assert.equal(a.body.accepting, true);
  }
});

test('an idempotent retry of a request sent before the lapse still returns it', async () => {
  const p = await provider();
  const body = {
    p_input: input(p.slug, slot(10, 10)),
    p_token_hash: sha('retry-token'),
    p_fingerprint: sha('retry-fp'),
  };
  const id = await rpc('sl_booking_create_request', body);
  await age(p.id, expiredAt());
  assert.equal(await rpc('sl_booking_create_request', body), id);
});
