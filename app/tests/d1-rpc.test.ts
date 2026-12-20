// End-to-end checks of the D1 backend on real local D1: public routes through the
// Worker's handle(), owner operations through the D1 RPC (owner HTTP stays closed
// until D1 sign-in lands), plus media registry and rate limits.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handle, type Env } from '../worker/index.ts';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { localD1, seedMembers } from './d1-helper.ts';

const OWNER = { id: 'owner-d1-test' };
const ORIGIN = 'https://sl.example.invalid';
const HOUR = 3_600_000;
const MYT = 8 * HOUR;
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let env: Env;
let subdivisionId: string;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const uuid = () => crypto.randomUUID();
/** Next Malaysia-local date at least `days` ahead whose weekday is Tue–Fri, at `hour`:00 MYT. */
function slot(days: number, hour: number) {
  const base = new Date(Date.now() + MYT + days * 24 * HOUR);
  while (![2, 3, 4, 5].includes(base.getUTCDay())) base.setUTCDate(base.getUTCDate() + 1);
  return Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour) - MYT;
}
const at = (ms: number) => new Date(ms).toISOString();

const profile = {
  name: 'Kak Test Studio',
  slug: 'kak-test-studio',
  headline: 'Test provider',
  category: 'makeup',
  bio: 'Fixture profile.',
  base: 'George Town',
  experienceYears: 3,
  languages: 'BM, EN',
  whatsapp: '60123456789',
  showWhatsapp: true,
  photo: '',
  accent: 'forest',
  coverage: [{ stateId: 'my-07', wholeState: true, subdivisionIds: [] }],
  services: [
    { id: 'hourly', name: 'Makeup', description: '', price: 50, priceBasis: 'hour', durationMinutes: 60, delivery: 'in-person' },
    { id: 'wedding', name: 'Wedding day', description: '', price: null, priceBasis: 'quote', durationMinutes: null, delivery: 'in-person' },
  ],
};
const weekly = Array.from({ length: 7 }, (_, d) => ({ day: d, enabled: d !== 0, start: '09:00', end: '17:00' }));
const payment = { bankName: 'Test Bank', accountName: 'Kak Test', accountNumber: '1234567890', instructions: 'Transfer', qrPhoto: '' };

const post = (path: string, body: unknown) =>
  handle(
    new Request(ORIGIN + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.9' },
      body: JSON.stringify(body),
    }),
    env,
  );
function input(over: Record<string, unknown> = {}) {
  return {
    slug: profile.slug, serviceId: 'hourly', mode: 'appointment', start: at(slot(3, 10)), end: at(slot(3, 11)),
    stateId: 'my-07', subdivisionId, customerName: 'Customer Test', customerPhone: '0123456789',
    customerEmail: '', note: '', consent: true, requestId: uuid(), ...over,
  };
}
const workspace = () => rpc('sl_booking_workspace', {}, OWNER);
const write = async (action: string, payload: unknown) =>
  rpc('sl_booking_write', { p_action: action, p_payload: payload, p_revision: (await workspace()).revision }, OWNER);
const bookingIn = (w: any, id: string) => w.bookings.find((b: any) => b.id === id);

before(async () => {
  ({ db, dispose } = await localD1());
  rpc = d1Rpc(db);
  await seedMembers(db, [OWNER.id]); // accepting needs a live membership
  env = {
    SL_ENVIRONMENT: 'staging', SL_APP_ORIGIN: ORIGIN, SL_BACKEND: 'd1', DB: db,
    SL_TOKEN_SECRET: 'test-only-'.repeat(8), SL_RATE_SECRET: 'rate-test-'.repeat(8),
    SL_BOOKINGS_ENABLED: 'true', ASSETS: { fetch: async () => new Response('fixture') },
  } as unknown as Env;
  subdivisionId = JSON.parse((await db.prepare("SELECT subdivisions FROM sl_geography WHERE id = 'my-07'").first<string>('subdivisions'))!)[0].id;
  await db
    .prepare('INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(OWNER.id, profile.slug, JSON.stringify(profile), Date.now())
    .run();
});
after(() => dispose?.());

test('Worker selects D1, refuses owner APIs without a D1 session, and serves health', async () => {
  const health = await handle(new Request(ORIGIN + '/api/health'), env);
  assert.equal(health.status, 200);
  const owner = await handle(new Request(ORIGIN + '/api/booking/workspace', { headers: { Authorization: 'Bearer x' } }), env);
  assert.equal(owner.status, 401);
  assert.equal((await owner.json() as any).error, 'Sign in again to continue.');
  const missing = await handle(new Request(ORIGIN + '/api/booking/workspace'), { ...env, DB: undefined } as Env);
  assert.equal(missing.status, 503);
});

test('owner workspace starts with defaults and settings saves bump the revision', async () => {
  const w = await workspace();
  assert.equal(w.revision, 0);
  assert.equal(w.settings.enabled, false);
  assert.equal(w.settings.weekly.length, 7);
  const saved = await write('settings', { enabled: true, weekly, noticeMinutes: 60, bufferMinutes: 0, modes: { wedding: 'event' }, payment });
  assert.equal(saved.revision, 1);
  assert.equal(saved.settings.enabled, true);
  await assert.rejects(
    rpc('sl_booking_write', { p_action: 'settings', p_payload: { enabled: true }, p_revision: 0 }, OWNER),
    /changed in another tab/,
  );
  await assert.rejects(write('settings', { enabled: true, weekly, noticeMinutes: 60, bufferMinutes: 0, modes: {}, payment: { ...payment, qrPhoto: 'data:image/webp;base64,AAAA' } }), {
    message: 'Invalid availability or payment settings.',
  });
});

let paidId = '';
let paidToken = '';
test('customer request over HTTP: estimate, idempotent retry, private read', async () => {
  const proof = sha('proof-1');
  const body = { input: input(), proof };
  const created = await post('/api/booking/request', body);
  assert.equal(created.status, 201);
  const record = (await created.json()) as any;
  assert.equal(record.status, 'requested');
  assert.equal(record.amountDueCents, 5000);
  assert.equal(record.providerName, profile.name);
  paidId = record.id;
  paidToken = record.accessToken;
  const again = (await (await post('/api/booking/request', body)).json()) as any;
  assert.equal(again.id, paidId);
  const reused = await post('/api/booking/request', { input: { ...body.input, note: 'changed' }, proof });
  assert.equal(reused.status, 409);
  const read = (await (await post('/api/booking/read', { id: paidId, token: paidToken })).json()) as any;
  assert.equal(read.id, paidId);
  assert.equal((await post('/api/booking/read', { id: paidId, token: sha('wrong') })).status, 404);
  const availability = (await (await post('/api/booking/availability', { slug: profile.slug })).json()) as any;
  assert.deepEqual(availability.busy, []);
});

test('deposit flow: accept holds the slot, customer claims, owner verifies, overlap is refused', async () => {
  const deadline = at(slot(3, 10) - 24 * HOUR);
  const w = await write('action', { id: paidId, action: 'accept', accept: { amountDueCents: 2000, totalPriceCents: 5000, paymentDeadline: deadline } });
  const b = bookingIn(w, paidId);
  assert.equal(b.status, 'accepted');
  assert.equal(b.paymentDetails.bankName, 'Test Bank');
  assert.equal(b.invoice.businessName, profile.name);
  const busy = (await (await post('/api/booking/availability', { slug: profile.slug })).json()) as any;
  assert.equal(busy.busy.length, 1);
  const clash = await post('/api/booking/request', { input: input({ start: at(slot(3, 10) + HOUR / 2), end: at(slot(3, 11) + HOUR / 2) }), proof: sha('proof-2') });
  assert.equal(clash.status, 409);
  assert.match((await clash.json() as any).error, /already reserved/);
  const claimed = (await (await post('/api/booking/customer', { id: paidId, token: paidToken, action: 'claim' })).json()) as any;
  assert.equal(claimed.paymentStatus, 'claimed');
  const cancel = await post('/api/booking/customer', { id: paidId, token: paidToken, action: 'cancel' });
  assert.equal(cancel.status, 400);
  assert.equal((await cancel.json() as any).error, 'Contact the provider to cancel this booking.');
  const verified = bookingIn(await write('action', { id: paidId, action: 'verify' }), paidId);
  assert.equal(verified.status, 'confirmed');
  assert.equal(verified.paymentStatus, 'provider_verified');
  // The workspace (all the provider's bookings) and the customer read (one booking) list the same events.
  assert.ok(verified.events.length >= 3);
  const read = (await (await post('/api/booking/read', { id: paidId, token: paidToken })).json()) as any;
  assert.deepEqual(read.events, verified.events);
});

test('owner cancel flags a refund and frees the slot for a new request', async () => {
  const b = bookingIn(await write('action', { id: paidId, action: 'cancel' }), paidId);
  assert.equal(b.status, 'cancelled');
  assert.equal(b.refundFollowUp, true);
  const again = await post('/api/booking/request', { input: input(), proof: sha('proof-3') });
  assert.equal(again.status, 201);
  const id = ((await again.json()) as any).id;
  assert.equal(bookingIn(await write('action', { id, action: 'decline' }), id).status, 'declined');
  await assert.rejects(write('action', { id, action: 'decline' }), { message: 'Only pending requests can be declined.' });
});

test('event request: no calendar hold until accepted, then final times, scope and RM0 deposit confirm it', async () => {
  const day = slot(5, 0);
  const created = await post('/api/booking/request', {
    input: input({ serviceId: 'wedding', mode: 'event', start: at(day), end: at(day + 24 * HOUR), event: { venue: 'Dewan Test', preferredTime: '' } }),
    proof: sha('proof-event'),
  });
  assert.equal(created.status, 201);
  const ev = (await created.json()) as any;
  assert.equal(ev.amountDueCents, null);
  assert.deepEqual(ev.event, { venue: 'Dewan Test', preferredTime: '' });
  await assert.rejects(
    write('action', { id: ev.id, action: 'accept', accept: { amountDueCents: 0, totalPriceCents: 150000, start: at(day + 10 * HOUR), end: at(day + 14 * HOUR) } }),
    { message: 'Enter the agreed scope (up to 600 characters).' },
  );
  const b = bookingIn(
    await write('action', {
      id: ev.id, action: 'accept',
      accept: { amountDueCents: 0, totalPriceCents: 150000, agreedScope: 'Bride and 2 family members', start: at(day + 10 * HOUR), end: at(day + 14 * HOUR) },
    }),
    ev.id,
  );
  assert.equal(b.status, 'confirmed');
  assert.equal(b.totalPriceCents, 150000);
  assert.equal(b.start, at(day + 10 * HOUR));
});

test('manual booking is created and accepted for the owner; a refused accept leaves no orphan', async () => {
  // The Worker normalizes manual input with bookingInput() before the RPC, so pass the normalized phone.
  const manual = input({ start: at(slot(21, 13)), end: at(slot(21, 14)), customerPhone: '60123456789' });
  const w = await write('manual', { input: manual, tokenHash: sha('manual-token'), fingerprint: sha('manual-fp'), accept: { amountDueCents: 0 } });
  const b = w.bookings.find((x: any) => x.requestId === manual.requestId);
  assert.equal(b.source, 'provider');
  assert.equal(b.status, 'confirmed');
  const clash = input({ start: at(slot(21, 13)), end: at(slot(21, 14)), customerPhone: '60123456789' });
  await assert.rejects(
    write('manual', { input: clash, tokenHash: sha('t2'), fingerprint: sha('f2'), accept: { amountDueCents: 0 } }),
    /Time unavailable/,
  );
  assert.equal((await workspace()).bookings.some((x: any) => x.requestId === clash.requestId), false);
});

test('blocks are added, shown and removed', async () => {
  const start = slot(14, 7); // a separate day from the bookings above
  const w = await write('block', { start: at(start), end: at(start + 2 * HOUR), note: 'Errand' });
  assert.equal(w.blocks.length, 1);
  assert.equal(w.blocks[0].note, 'Errand');
  assert.equal((await write('removeBlock', { id: w.blocks[0].id })).blocks.length, 0);
  await assert.rejects(write('removeBlock', { id: w.blocks[0].id }), { message: 'Block unavailable.' });
});

test('rate limit counts per key and window', async () => {
  const key = sha('limit-key');
  assert.equal(await rpc('sl_api_limit', { p_key: key, p_limit: 2, p_seconds: 60 }), true);
  assert.equal(await rpc('sl_api_limit', { p_key: key, p_limit: 2, p_seconds: 60 }), true);
  assert.equal(await rpc('sl_api_limit', { p_key: key, p_limit: 2, p_seconds: 60 }), false);
  assert.equal(await rpc('sl_api_limit', { p_key: sha('other'), p_limit: 2, p_seconds: 60 }), true);
});

test('media registry: reserve, finish, owner-only QR access, public profile pictures, quota and cleanup', async () => {
  const qr = uuid();
  const key = await rpc('sl_media_reserve', { p_id: qr, p_owner: OWNER.id, p_kind: 'qr', p_bytes: 1000 });
  assert.equal(key, `${OWNER.id}/${qr}.webp`);
  for (const kind of ['constructor', '__proto__', 'toString'])
    await assert.rejects(rpc('sl_media_reserve', { p_id: uuid(), p_owner: OWNER.id, p_kind: kind, p_bytes: 1000 }), { message: 'Invalid media size.' });
  assert.equal(await rpc('sl_media_access', { p_id: qr, p_owner: OWNER.id }), null, 'pending uploads are not readable');
  await rpc('sl_media_finish', { p_id: qr, p_owner: OWNER.id, p_state: 'ready' });
  await assert.rejects(rpc('sl_media_finish', { p_id: qr, p_owner: OWNER.id, p_state: 'ready' }), { message: 'Media upload unavailable.' });
  assert.equal(await rpc('sl_media_access', { p_id: qr, p_owner: OWNER.id }), key);
  assert.equal(await rpc('sl_media_access', { p_id: qr, p_owner: null }), null);

  const pic = uuid();
  await rpc('sl_media_reserve', { p_id: pic, p_owner: OWNER.id, p_kind: 'gallery', p_bytes: 1000 });
  await rpc('sl_media_finish', { p_id: pic, p_owner: OWNER.id, p_state: 'ready' });
  assert.equal(await rpc('sl_media_access', { p_id: pic, p_owner: null }), null);
  const withPortfolio = { ...profile, portfolio: [{ id: 'p1', title: 'Wedding', pictures: [{ id: 'g1', src: `/api/media/${pic}.webp`, caption: '' }] }] };
  await db.prepare('UPDATE sl_public_profiles SET profile = ?2 WHERE user_id = ?1').bind(OWNER.id, JSON.stringify(withPortfolio)).run();
  assert.equal(await rpc('sl_media_access', { p_id: pic, p_owner: null }), `${OWNER.id}/${pic}.webp`);

  const other = 'quota-owner';
  for (let i = 0; i < 32; i++) await rpc('sl_media_reserve', { p_id: uuid(), p_owner: other, p_kind: 'gallery', p_bytes: 100 });
  await assert.rejects(rpc('sl_media_reserve', { p_id: uuid(), p_owner: other, p_kind: 'gallery', p_bytes: 100 }), { message: 'Media quota reached.' });

  const old = d1Rpc(db, () => Date.now() + 8 * 24 * HOUR);
  const removed = await old('sl_media_gc', { p_owner: OWNER.id });
  assert.deepEqual(removed.map((r: any) => r.id), [qr], 'referenced portfolio picture is kept; unreferenced QR is collected');
  await rpc('sl_media_deleted', { p_id: qr, p_owner: OWNER.id });
  assert.equal(await db.prepare('SELECT count(*) AS n FROM sl_media_assets WHERE id = ?1').bind(qr).first<number>('n'), 0);
});
