// Gap tests from the tester's mutation check of the security-hardening change
// (media kind lookup, workspace events subquery, per-email failed-login limit).
// Real local D1, fake mailer, fake Images/R2, driven clock; no network.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Deps, type Env } from '../worker/index.ts';
import { media } from '../worker/media.ts';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { localD1, seedUser } from './d1-helper.ts';

const ORIGIN = 'https://sl.example.invalid';
const T0 = Date.UTC(2026, 11, 7, 1, 0, 0);
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let env: Env;
let n = 0;
let ipN = 0;
const email = () => `secgap${++n}@example.invalid`;
const freshIp = () => `198.51.100.${++ipN}`;
const noFetch = async () => {
  throw new Error('Unexpected network request');
};
const login = (address: unknown, password: string, ip = freshIp(), now = T0) => {
  const deps: Deps = { clock: () => now };
  return handle(
    new Request(ORIGIN + '/api/auth/login', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: address, password }),
    }),
    env,
    noFetch,
    deps,
  );
};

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

test('media upload refuses every inherited or non-exact kind before Images or the media registry are reached', async () => {
  // A body with a real RIFF/WEBP header, larger than every cap: if a kind slipped through,
  // it would get past the WebP sniff and reach Images instead of failing early.
  const big = new Uint8Array(300000);
  big.set(new TextEncoder().encode('RIFF'), 0);
  big.set(new TextEncoder().encode('WEBP'), 8);
  let imagesCalls = 0;
  const rpcCalls: string[] = [];
  const bindings = {
    ...env,
    SL_MEDIA_ENABLED: 'true',
    MEDIA: { put: async () => {}, delete: async () => {} },
    IMAGES: {
      info: async () => {
        imagesCalls++;
        return { width: 1, height: 1 };
      },
      input: () => {
        imagesCalls++;
        throw new Error('Images must not be reached');
      },
    },
  } as unknown as Env;
  const fakeRpc = async (name: string) => {
    rpcCalls.push(name);
    return name === 'sl_api_limit' ? true : 'owner/key.webp';
  };
  const owner = async () => ({ id: '11111111-1111-4111-8111-111111111111', token: 't' });
  const kinds = [
    'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString',
    '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
    'constructor', '__proto__', 'prototype', 'length', 'name', 'call', 'apply', 'bind',
    'Gallery', 'PORTRAIT', 'gal lery', 'portrait,banner',
  ];
  for (const kind of kinds) {
    const request = new Request(ORIGIN + '/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'image/webp', 'X-SL-Media-Kind': kind },
      body: big,
    });
    await assert.rejects(media(request, bindings, fakeRpc, owner), { status: 415, message: 'Upload a compressed WebP image.' }, kind);
  }
  assert.equal(imagesCalls, 0);
  assert.equal(rpcCalls.includes('sl_media_reserve'), false);
});

test('media reserve refuses inherited kind names directly', async () => {
  for (const kind of ['valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__lookupGetter__', 'hasOwnProperty'])
    await assert.rejects(
      rpc('sl_media_reserve', { p_id: crypto.randomUUID(), p_owner: 'owner-gap', p_kind: kind, p_bytes: 1000 }),
      { message: 'Invalid media size.' },
      kind,
    );
});

test('workspace lists each booking with exactly its own events, for a provider with 150 bookings', async () => {
  const A = 'owner-gap-many';
  const B = 'owner-gap-other';
  const hex = (i: number) => i.toString(16).padStart(64, '0');
  const start = Date.UTC(2030, 0, 1, 2);
  const insert = (provider: string, id: string, i: number) =>
    db
      .prepare(
        `INSERT INTO sl_bookings(id, provider_id, request_id, request_fingerprint, customer_token_hash, mode, starts_at, ends_at,
           service_snapshot, customer_name, customer_phone, state_id, subdivision_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?4, 'appointment', ?5, ?6, '{}', 'Gap Customer', '60123456789', 'my-07', 'x', ?7)`,
      )
      .bind(id, provider, `req-${id}`, hex(i), start + i * 3_600_000, start + i * 3_600_000 + 1_800_000, T0);
  const event = (id: string, action: string, at: number) =>
    db.prepare('INSERT INTO sl_booking_events(booking_id, action, occurred_at) VALUES (?1, ?2, ?3)').bind(id, action, at);
  const ids = Array.from({ length: 150 }, (_, i) => `gap-a-${i}`);
  const statements: D1PreparedStatement[] = [];
  ids.forEach((id, i) => statements.push(insert(A, id, i), event(id, `first ${id}`, T0 + i), event(id, `second ${id}`, T0 + i + 1)));
  statements.push(insert(B, 'gap-b-0', 999), event('gap-b-0', 'other provider event', T0));
  // A booking with no events at all.
  statements.push(insert(A, 'gap-a-silent', 500));
  await db.batch(statements);

  const w = (await rpc('sl_booking_workspace', {}, { id: A })) as any;
  assert.equal(w.bookings.length, 151);
  for (const b of w.bookings) {
    const actions = b.events.map((e: any) => e.action);
    if (b.id === 'gap-a-silent') assert.deepEqual(actions, []);
    else assert.deepEqual(actions, [`first ${b.id}`, `second ${b.id}`]);
  }
  const all = w.bookings.flatMap((b: any) => b.events.map((e: any) => e.action));
  assert.equal(all.includes('other provider event'), false);
  const other = (await rpc('sl_booking_workspace', {}, { id: B })) as any;
  assert.deepEqual(other.bookings.map((b: any) => b.events.map((e: any) => e.action)), [['other provider event']]);
  const empty = (await rpc('sl_booking_workspace', {}, { id: 'owner-gap-none' })) as any;
  assert.deepEqual(empty.bookings, []);
});

test('failed-login limit is shared by every spelling of the same address', async () => {
  const e = email();
  await seedUser(db, e, 'spelling-right-pw', T0);
  const spellings = [e, e.toUpperCase(), `  ${e}  `, e.replace('secgap', 'SecGap')];
  for (let i = 0; i < 20; i++) assert.equal((await login(spellings[i % spellings.length], 'wrong')).status, 401);
  for (const s of spellings) assert.equal((await login(s, 'wrong')).status, 429, s);
});

test('past the limit, wrong passwords never succeed and the right one always does; unknown emails behave the same', async () => {
  const known = email();
  const unknown = email();
  await seedUser(db, known, 'owner-right-pw', T0);
  const seq = async (address: string) => {
    const out: number[] = [];
    for (let i = 0; i < 30; i++) out.push((await login(address, `wrong-${i}`)).status);
    return out;
  };
  const expected = [...Array(20).fill(401), ...Array(10).fill(429)];
  assert.deepEqual(await seq(known), expected);
  assert.deepEqual(await seq(unknown), expected);
  // Wrong guesses from a fresh IP, a wrong-case password and an empty password still fail.
  for (const pw of ['OWNER-RIGHT-PW', 'owner-right-pw ', '', 'owner-right-p'])
    assert.equal((await login(known, pw)).status, 429, JSON.stringify(pw));
  const ok = await login(known, 'owner-right-pw');
  assert.equal(ok.status, 200);
  assert.ok(((await ok.json()) as any).token);
  // A success does not reset the failed-attempt counter within the hour.
  assert.equal((await login(known, 'wrong-after-success')).status, 429);
  // After the window, wrong guesses get the plain 401 again.
  assert.equal((await login(known, 'wrong-later', freshIp(), T0 + 3_600_000)).status, 401);
});
