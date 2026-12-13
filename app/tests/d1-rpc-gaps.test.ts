// Tester gap tests (final pass before main): money and status rules in worker/d1/rpc.ts
// that survived a mutation check against the existing suite. Real local D1; customer
// calls go through the Worker's handle(), owner calls through the D1 RPC.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handle, type Env } from '../worker/index.ts';
import { d1Rpc, type D1Rpc } from '../worker/d1/rpc.ts';
import { localD1, seedMembers } from './d1-helper.ts';

const OWNER = { id: 'owner-d1-gaps' };
const ORIGIN = 'https://sl.example.invalid';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MYT = 8 * HOUR;
let db: D1Database;
let dispose: () => Promise<void>;
let rpc: D1Rpc;
let env: Env;
let subdivisionId: string;
let ip = 0;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const at = (ms: number) => new Date(ms).toISOString();
/** Next Malaysia-local Tue–Fri at least `days` ahead, at `hour`:00 MYT. */
function slot(days: number, hour: number) {
  const base = new Date(Date.now() + MYT + days * DAY);
  while (![2, 3, 4, 5].includes(base.getUTCDay())) base.setUTCDate(base.getUTCDate() + 1);
  return Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour) - MYT;
}
const profile = {
  name: 'Gap Test Studio',
  slug: 'gap-test-studio',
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
    { id: 'hourly', name: 'Makeup', description: '', price: 19.99, priceBasis: 'hour', durationMinutes: 180, delivery: 'in-person' },
    { id: 'half', name: 'Touch-up', description: '', price: 40, priceBasis: 'hour', durationMinutes: 90, delivery: 'in-person' },
    { id: 'daily', name: 'Stay-in help', description: '', price: 100, priceBasis: 'day', durationMinutes: null, delivery: 'in-person' },
    { id: 'event', name: 'Event makeup', description: '', price: null, priceBasis: 'quote', durationMinutes: null, delivery: 'in-person' },
  ],
};
const weekly = Array.from({ length: 7 }, (_, d) => ({ day: d, enabled: true, start: '08:00', end: '20:00' }));
const bank = { bankName: 'Test Bank', accountName: 'Gap Test', accountNumber: '1234567890', instructions: '', qrPhoto: '' };
const noBank = { bankName: '', accountName: '', accountNumber: '', instructions: '', qrPhoto: '' };

const workspace = () => rpc('sl_booking_workspace', {}, OWNER);
const write = async (action: string, payload: unknown) =>
  rpc('sl_booking_write', { p_action: action, p_payload: payload, p_revision: (await workspace()).revision }, OWNER);
const settings = (payment = bank) =>
  write('settings', { enabled: true, weekly, noticeMinutes: 0, bufferMinutes: 0, modes: { daily: 'date-range', event: 'event' }, payment });
const statusOf = async (id: string) => (await workspace()).bookings.find((b: any) => b.id === id)?.status;

async function request(serviceId: string, start: number, end: number, mode = 'appointment') {
  const input = {
    slug: profile.slug, serviceId, mode, start: at(start), end: at(end), stateId: 'my-07', subdivisionId,
    customerName: 'Gap Customer', customerPhone: '0123456789', customerEmail: '', note: '', consent: true,
    requestId: crypto.randomUUID(),
  };
  const res = await handle(
    new Request(ORIGIN + '/api/booking/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': `203.0.113.${++ip}` },
      body: JSON.stringify({ input, proof: sha(input.requestId) }),
    }),
    env,
  );
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()) as any;
}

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
  await settings();
});
after(() => dispose?.());

test('estimates: hourly charges the exact fraction, rounds to the nearest sen; daily charges every started day', async () => {
  const s = slot(3, 9);
  assert.equal((await request('hourly', s, s + 3 * HOUR)).amountDueCents, 5997, 'RM19.99 x 3h');
  assert.equal((await request('half', s, s + 90 * 60_000)).amountDueCents, 6000, 'RM40 x 1.5h');
  assert.equal((await request('daily', s, s + DAY + 12 * HOUR, 'date-range')).amountDueCents, 20000, '1.5 days = 2 days');
});

test('owner API refuses a deposit larger than the total price', async () => {
  const s = slot(10, 9);
  const b = await request('hourly', s, s + 3 * HOUR);
  await assert.rejects(
    write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 6000, totalPriceCents: 5000, paymentDeadline: at(s - HOUR) } }),
    { message: 'The deposit must be between RM0 and the total price.' },
  );
  assert.equal(await statusOf(b.id), 'requested');
});

test('owner API refuses a paid acceptance when no bank details or QR are saved', async () => {
  const s = slot(17, 9);
  const b = await request('hourly', s, s + 3 * HOUR);
  await settings(noBank);
  try {
    await assert.rejects(
      write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 2000, totalPriceCents: 5997, paymentDeadline: at(s - HOUR) } }),
      { message: 'Payment instructions are required.' },
    );
    assert.equal(await statusOf(b.id), 'requested');
    // RM0 deposit needs no payment instructions.
    await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 0, totalPriceCents: 5997 } });
    assert.equal(await statusOf(b.id), 'confirmed');
  } finally {
    await settings();
  }
});

const customer = async (path: string, body: unknown) =>
  handle(
    new Request(ORIGIN + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': `203.0.113.${++ip}` },
      body: JSON.stringify(body),
    }),
    env,
  );
const busy = async () =>
  ((await (await customer('/api/booking/availability', { slug: profile.slug })).json()) as any).busy as unknown[];

test('customer cancelling an accepted, unpaid booking frees its time', async () => {
  const s = slot(24, 9);
  const b = await request('hourly', s, s + 3 * HOUR);
  await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 2000, totalPriceCents: 5997, paymentDeadline: at(s - HOUR) } });
  const before = (await busy()).length;
  const res = await customer('/api/booking/customer', { id: b.id, token: b.accessToken, action: 'cancel' });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(await statusOf(b.id), 'cancelled');
  assert.equal((await busy()).length, before - 1);
  const again = await request('hourly', s, s + 3 * HOUR);
  assert.equal(again.status, 'requested');
});

test('owner cannot decline an accepted or confirmed booking (cancel is the only way out)', async () => {
  const s = slot(31, 9);
  const paid = await request('hourly', s, s + 3 * HOUR);
  await write('action', { id: paid.id, action: 'accept', accept: { amountDueCents: 2000, totalPriceCents: 5997, paymentDeadline: at(s - HOUR) } });
  await assert.rejects(write('action', { id: paid.id, action: 'decline' }), { message: 'Only pending requests can be declined.' });
  const free = await request('hourly', s + 4 * HOUR, s + 7 * HOUR);
  await write('action', { id: free.id, action: 'accept', accept: { amountDueCents: 0, totalPriceCents: 5997 } });
  await assert.rejects(write('action', { id: free.id, action: 'decline' }), { message: 'Only pending requests can be declined.' });
  assert.equal(await statusOf(paid.id), 'accepted');
  assert.equal(await statusOf(free.id), 'confirmed');
});

test('owner cancelling after the customer reported payment flags a refund follow-up', async () => {
  const s = slot(38, 9);
  const b = await request('hourly', s, s + 3 * HOUR);
  await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 2000, totalPriceCents: 5997, paymentDeadline: at(s - HOUR) } });
  assert.equal((await customer('/api/booking/customer', { id: b.id, token: b.accessToken, action: 'claim' })).status, 200);
  const w = await write('action', { id: b.id, action: 'cancel' });
  const row = w.bookings.find((x: any) => x.id === b.id);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.paymentStatus, 'claimed');
  assert.equal(row.refundFollowUp, true);
});

const manualInput = (start: number, end: number, slug = profile.slug) => ({
  slug, serviceId: 'hourly', mode: 'appointment', start: at(start), end: at(end), stateId: 'my-07', subdivisionId,
  customerName: 'Phone Customer', customerPhone: '60123456789', customerEmail: '', note: '', consent: true,
  requestId: crypto.randomUUID(),
});
const rowsFor = (requestId: string) =>
  db.prepare('SELECT count(*) AS n FROM sl_bookings WHERE request_id = ?1').bind(requestId).first<number>('n');

test('manual booking: an accept refused AFTER the request was created leaves no orphan request', async () => {
  const s = slot(45, 9);
  const input = manualInput(s, s + 3 * HOUR);
  await assert.rejects(
    write('manual', {
      input, tokenHash: sha('m-token'), fingerprint: sha('m-fp'),
      accept: { amountDueCents: 6000, totalPriceCents: 5000, paymentDeadline: at(s - HOUR) },
    }),
    { message: 'The deposit must be between RM0 and the total price.' },
  );
  assert.equal(await rowsFor(input.requestId), 0);
  assert.equal((await workspace()).bookings.some((b: any) => b.requestId === input.requestId), false);
});

test("manual booking onto another provider's profile is refused and leaves nothing in their inbox", async () => {
  const other = 'owner-d1-gaps-other';
  await db
    .prepare('INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(other, 'gap-other-studio', JSON.stringify({ ...profile, slug: 'gap-other-studio', name: 'Other Studio' }), Date.now())
    .run();
  await db
    .prepare('INSERT INTO sl_booking_settings(user_id, enabled, weekly, payment_details) VALUES (?1, 1, ?2, ?3)')
    .bind(other, JSON.stringify(weekly), JSON.stringify(bank))
    .run();
  const s = slot(52, 9);
  const input = manualInput(s, s + 3 * HOUR, 'gap-other-studio');
  await assert.rejects(
    write('manual', { input, tokenHash: sha('x-token'), fingerprint: sha('x-fp'), accept: { amountDueCents: 0 } }),
    { message: 'Provider unavailable.' },
  );
  assert.equal(await rowsFor(input.requestId), 0);
  assert.equal(
    await db.prepare('SELECT count(*) AS n FROM sl_bookings WHERE provider_id = ?1').bind(other).first<number>('n'),
    0,
  );
});

test('complete is refused while a confirmed booking is still running, allowed once it has ended', async () => {
  const s = slot(59, 9);
  const b = await request('hourly', s, s + 3 * HOUR);
  await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 0, totalPriceCents: 5997 } });
  const during = d1Rpc(db, () => s + HOUR);
  const ended = d1Rpc(db, () => s + 3 * HOUR);
  const rev = async (r: D1Rpc) => (await r('sl_booking_workspace', {}, OWNER)).revision;
  await assert.rejects(
    during('sl_booking_write', { p_action: 'action', p_payload: { id: b.id, action: 'complete' }, p_revision: await rev(during) }, OWNER),
    { message: 'Complete a confirmed booking after it ends.' },
  );
  await ended('sl_booking_write', { p_action: 'action', p_payload: { id: b.id, action: 'complete' }, p_revision: await rev(ended) }, OWNER);
  assert.equal(await statusOf(b.id), 'completed');
});

test('server enforces minimum notice and allows a session ending exactly at closing time', async () => {
  await write('settings', { enabled: true, weekly, noticeMinutes: 43200, bufferMinutes: 0, modes: { daily: 'date-range', event: 'event' }, payment: bank });
  try {
    const soon = slot(3, 9);
    const input = manualInput(soon, soon + 3 * HOUR);
    const res = await customer('/api/booking/request', { input: { ...input, customerPhone: '0123456789' }, proof: sha(input.requestId) });
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as any).error, 'Outside working hours or notice.');
  } finally {
    await settings();
  }
  const close = slot(66, 17); // 17:00–20:00 MYT, weekly hours end at 20:00
  assert.equal((await request('hourly', close, close + 3 * HOUR)).status, 'requested');
});

test('customer read after the payment deadline shows expired and hides payment details', async () => {
  const s = slot(73, 9);
  const deadline = s - 2 * DAY;
  const b = await request('hourly', s, s + 3 * HOUR);
  await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 2000, totalPriceCents: 5997, paymentDeadline: at(deadline) } });
  const read = (now: number) => d1Rpc(db, () => now)('sl_booking_customer_read', { p_id: b.id, p_token_hash: sha(b.accessToken) });
  const live = await read(deadline - 1);
  assert.equal(live.status, 'accepted');
  assert.equal(live.paymentDetails?.accountNumber, bank.accountNumber);
  const late = await read(deadline);
  assert.equal(late.status, 'expired');
  assert.equal(late.paymentDetails, null);
});

test('event acceptance is refused when the final times run past 24 hours', async () => {
  const day = slot(80, 0); // 00:00 MYT on the event date
  const input = {
    slug: profile.slug, serviceId: 'event', mode: 'event', start: at(day), end: at(day + DAY), stateId: 'my-07', subdivisionId,
    customerName: 'Event Customer', customerPhone: '0123456789', customerEmail: '', note: '', consent: true,
    requestId: crypto.randomUUID(), event: { venue: 'Fictional Hall', preferredTime: '10:00' },
  };
  const res = await customer('/api/booking/request', { input, proof: sha(input.requestId) });
  assert.equal(res.status, 201, await res.clone().text());
  const ev = (await res.json()) as any;
  await assert.rejects(
    write('action', {
      id: ev.id, action: 'accept',
      accept: { amountDueCents: 0, totalPriceCents: 100000, agreedScope: 'Bride only', start: at(day + 10 * HOUR), end: at(day + 35 * HOUR) },
    }),
    { message: 'Set the final event times on the requested date, for up to 24 hours.' },
  );
  assert.equal(await statusOf(ev.id), 'requested');
});

test('customer can report payment only during an active payment window', async () => {
  const s = slot(87, 9);
  const b = await request('hourly', s, s + 3 * HOUR);
  const claim = () => customer('/api/booking/customer', { id: b.id, token: b.accessToken, action: 'claim' });
  const early = await claim();
  assert.equal(early.status, 400);
  assert.equal(((await early.json()) as any).error, 'No active payment window. Contact the provider if already paid.');
  await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 0, totalPriceCents: 5997 } });
  assert.equal((await claim()).status, 400, 'a confirmed RM0 booking has no payment window');
  const w = await workspace();
  assert.equal(w.bookings.find((x: any) => x.id === b.id).paymentStatus, 'not_due');
});

test('RPC itself requires consent; an omitted total defaults to the deposit', async () => {
  const s = slot(94, 9);
  const input = manualInput(s, s + 3 * HOUR);
  await assert.rejects(
    rpc('sl_booking_create_request', { p_input: { ...input, consent: false }, p_token_hash: sha('c-token'), p_fingerprint: sha('c-fp') }),
    { message: 'Customer name, mobile and consent are required.' },
  );
  const b = await request('hourly', s, s + 3 * HOUR);
  const w = await write('action', { id: b.id, action: 'accept', accept: { amountDueCents: 2000, paymentDeadline: at(s - HOUR) } });
  assert.equal(w.bookings.find((x: any) => x.id === b.id).totalPriceCents, 2000);
});

test('public booking routes are rate limited per IP (request 20/h, customer 100/min, availability 120/min)', async () => {
  const fixed = Date.now();
  const from = (addr: string) => (path: string, body: unknown) =>
    handle(
      new Request(ORIGIN + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': addr },
        body: JSON.stringify(body),
      }),
      env,
      undefined,
      { clock: () => fixed }, // one fixed instant, so no window boundary can reset the count mid-test
    );
  const avail = from('198.51.100.1');
  for (let i = 0; i < 120; i++) assert.equal((await avail('/api/booking/availability', { slug: profile.slug })).status, 200);
  assert.equal((await avail('/api/booking/availability', { slug: profile.slug })).status, 429);
  const reads = from('198.51.100.2');
  const body = { id: crypto.randomUUID(), token: 'a'.repeat(64) };
  for (let i = 0; i < 100; i++) assert.notEqual((await reads('/api/booking/read', body)).status, 429);
  assert.equal((await reads('/api/booking/read', body)).status, 429);
  const requests = from('198.51.100.3');
  const bad = { input: { slug: profile.slug }, proof: sha('x') };
  for (let i = 0; i < 20; i++) assert.notEqual((await requests('/api/booking/request', bad)).status, 429);
  assert.equal((await requests('/api/booking/request', bad)).status, 429);
});
