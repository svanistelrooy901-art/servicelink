// Runs the D1 calendar operations against a real local D1 (workerd via Wrangler),
// with the committed migrations applied by `wrangler d1 migrations apply --local`.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { acceptBooking, addBlock, isFree, SlotError, verifyPayment } from '../worker/d1/slots.ts';

const config = new URL('./fixtures/d1-test.wrangler.jsonc', import.meta.url).pathname;
const state = mkdtempSync(join(tmpdir(), 'sl-d1-'));
let db: D1Database;
let dispose: () => Promise<void>;

const HOUR = 3_600_000;
const NOW = Date.UTC(2027, 0, 4, 0, 0); // Mon 4 Jan 2027 08:00 MYT
const OWNER = 'provider-a';
const OTHER = 'provider-b';
let seq = 0;

before(async () => {
  const apply = spawnSync(
    'npx',
    ['wrangler', 'd1', 'migrations', 'apply', 'servicelink-test', '--local', '--config', config, '--persist-to', state],
    { encoding: 'utf8', env: { ...process.env, CI: '1' } },
  );
  assert.equal(apply.status, 0, apply.stderr || apply.stdout);
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: config, persist: { path: join(state, 'v3') } });
  db = proxy.env.DB;
  dispose = proxy.dispose;
  for (const owner of [OWNER, OTHER])
    await db
      .prepare("INSERT INTO sl_booking_settings(user_id, enabled, weekly) VALUES (?1, 1, '[{},{},{},{},{},{},{}]')")
      .bind(owner)
      .run();
});

after(async () => {
  await dispose?.();
  rmSync(state, { recursive: true, force: true });
});

const revision = async (owner = OWNER) =>
  (await db.prepare('SELECT revision FROM sl_booking_settings WHERE user_id = ?1').bind(owner).first<number>('revision'))!;

async function request(start: number, end: number, owner = OWNER) {
  const id = `booking-${++seq}`;
  const hex = seq.toString(16).padStart(64, '0');
  await db
    .prepare(
      `INSERT INTO sl_bookings(id, provider_id, request_id, request_fingerprint, customer_token_hash, mode, starts_at, ends_at,
         service_snapshot, customer_name, customer_phone, state_id, subdivision_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?4, 'appointment', ?5, ?6, '{}', 'Test Customer', '60123456789', 'my-07', 'my-07-01', ?7)`,
    )
    .bind(id, owner, `req-${seq}`, hex, start, end, NOW)
    .run();
  return id;
}

const accept = async (bookingId: string, start: number, end: number, extra: Partial<Parameters<typeof acceptBooking>[1]> = {}) =>
  acceptBooking(db, {
    ownerId: OWNER,
    bookingId,
    revision: await revision(extra.ownerId),
    now: NOW,
    start,
    end,
    bufferMinutes: 0,
    amountDueCents: 0,
    totalPriceCents: 10000,
    paymentDeadline: null,
    agreedScope: '',
    invoiceSnapshot: '{"businessName":"Test"}',
    paymentSnapshot: null,
    ...extra,
  });

const booking = (id: string) =>
  db.prepare('SELECT status, payment_status, amount_due_cents FROM sl_bookings WHERE id = ?1').bind(id).first<Record<string, unknown>>();
const capacityFor = (id: string) =>
  db.prepare('SELECT count(*) AS n FROM sl_capacity WHERE booking_id = ?1').bind(id).first<number>('n');

test('migrations seed geography from malaysia.json', async () => {
  const { results } = await db.prepare('SELECT id, name, subdivisions FROM sl_geography ORDER BY id').all<Record<string, string>>();
  const source = JSON.parse(readFileSync(new URL('../src/data/malaysia.json', import.meta.url), 'utf8')) as {
    id: string; name: string; subdivisions: { id: string; name: string }[];
  }[];
  assert.deepEqual(
    results.map((r) => ({ id: r.id, name: r.name, subdivisions: JSON.parse(r.subdivisions) })),
    source.map((s) => ({ id: s.id, name: s.name, subdivisions: s.subdivisions.map((d) => ({ id: d.id, name: d.name })) })).sort((a, b) => a.id.localeCompare(b.id)),
  );
});

test('a guard failure rolls back statements that already ran in the same batch', async () => {
  const before = await revision();
  await assert.rejects(
    db.batch([
      db.prepare('UPDATE sl_booking_settings SET revision = revision + 100 WHERE user_id = ?1').bind(OWNER),
      db.prepare("INSERT INTO sl_capacity(id, provider_id, starts_at, ends_at, reserved_end) VALUES ('rollback-probe', ?1, 1, 2, 2)").bind(OWNER),
      db.prepare("INSERT INTO sl_guard(code) SELECT 'time_unavailable'"),
    ]),
    /Time unavailable\./,
  );
  assert.equal(await revision(), before);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM sl_capacity WHERE id = 'rollback-probe'").first<number>('n'), 0);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM sl_guard').first<number>('n'), 0);
});

test('concurrent accepts of overlapping requests: exactly one holds the slot', async () => {
  const start = NOW + 48 * HOUR;
  const ids = await Promise.all(Array.from({ length: 8 }, (_, i) => request(start + i * 10 * 60_000, start + HOUR + i * 10 * 60_000)));
  const rev = await revision();
  const results = await Promise.allSettled(
    ids.map((id, i) =>
      acceptBooking(db, {
        ownerId: OWNER, bookingId: id, revision: rev, now: NOW,
        start: start + i * 10 * 60_000, end: start + HOUR + i * 10 * 60_000, bufferMinutes: 0,
        amountDueCents: 0, totalPriceCents: 5000, paymentDeadline: null, agreedScope: '',
        invoiceSnapshot: '{}', paymentSnapshot: null,
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of results)
    if (r.status === 'rejected') assert.ok(r.reason instanceof SlotError, String(r.reason));
  const confirmed = await db
    .prepare("SELECT count(*) AS n FROM sl_bookings WHERE id IN (" + ids.map(() => '?').join(',') + ") AND status = 'confirmed'")
    .bind(...ids)
    .first<number>('n');
  assert.equal(confirmed, 1);
  const held = await db
    .prepare('SELECT count(*) AS n FROM sl_capacity WHERE booking_id IN (' + ids.map(() => '?').join(',') + ')')
    .bind(...ids)
    .first<number>('n');
  assert.equal(held, 1);
});

test('fresh-revision accept of an overlapping slot is refused and rolled back', async () => {
  const start = NOW + 72 * HOUR;
  const first = await request(start, start + HOUR);
  const second = await request(start + 30 * 60_000, start + 90 * 60_000);
  await accept(first, start, start + HOUR);
  await assert.rejects(accept(second, start + 30 * 60_000, start + 90 * 60_000), { message: 'Time unavailable.' });
  assert.equal((await booking(second))!.status, 'requested');
  assert.equal(await capacityFor(second), 0);
});

test('buffer extends the reservation; back-to-back without buffer is allowed', async () => {
  const start = NOW + 96 * HOUR;
  const a = await request(start, start + HOUR);
  await accept(a, start, start + HOUR, { bufferMinutes: 30 });
  const tooClose = await request(start + HOUR + 15 * 60_000, start + 2 * HOUR);
  await assert.rejects(accept(tooClose, start + HOUR + 15 * 60_000, start + 2 * HOUR), { message: 'Time unavailable.' });
  const afterBuffer = await request(start + HOUR + 30 * 60_000, start + 2 * HOUR);
  await accept(afterBuffer, start + HOUR + 30 * 60_000, start + 2 * HOUR);
  assert.equal((await booking(afterBuffer))!.status, 'confirmed');
});

test('stale revision is refused', async () => {
  const start = NOW + 120 * HOUR;
  const id = await request(start, start + HOUR);
  await assert.rejects(accept(id, start, start + HOUR, { revision: (await revision()) - 1 }), {
    message: 'Bookings changed in another tab. Refresh before trying again.',
  });
});

test('deposit hold blocks the slot until the deadline, then expires and frees it', async () => {
  const start = NOW + 144 * HOUR;
  const held = await request(start, start + HOUR);
  await accept(held, start, start + HOUR, { amountDueCents: 2000, paymentDeadline: NOW + 2 * HOUR, paymentSnapshot: '{"bankName":"Test"}' });
  assert.deepEqual(await booking(held), { status: 'accepted', payment_status: 'unpaid', amount_due_cents: 2000 });
  assert.equal(await isFree(db, OWNER, start, start + HOUR, 0, NOW), false);
  const later = NOW + 3 * HOUR;
  assert.equal(await isFree(db, OWNER, start, start + HOUR, 0, later), true);
  const next = await request(start, start + HOUR);
  await accept(next, start, start + HOUR, { now: later });
  assert.equal((await booking(held))!.status, 'expired');
  assert.equal(await capacityFor(held), 0);
  await assert.rejects(verifyPayment(db, OWNER, held, await revision(), later), {
    message: 'Booking is not in an active payment window.',
  });
});

test('verify inside the window confirms and makes the hold permanent', async () => {
  const start = NOW + 168 * HOUR;
  const id = await request(start, start + HOUR);
  await accept(id, start, start + HOUR, { amountDueCents: 5000, paymentDeadline: NOW + 24 * HOUR, paymentSnapshot: '{}' });
  await verifyPayment(db, OWNER, id, await revision(), NOW + HOUR);
  assert.equal((await booking(id))!.payment_status, 'provider_verified');
  const row = await db.prepare('SELECT expires_at FROM sl_capacity WHERE booking_id = ?1').bind(id).first();
  assert.equal(row!.expires_at, null);
});

test('accepting twice and accepting another provider’s booking are refused', async () => {
  const start = NOW + 192 * HOUR;
  const id = await request(start, start + HOUR);
  await accept(id, start, start + HOUR);
  await assert.rejects(accept(id, start, start + HOUR), { message: 'Invalid acceptance or payment deadline.' });
  const theirs = await request(start + 5 * HOUR, start + 6 * HOUR, OTHER);
  await assert.rejects(accept(theirs, start + 5 * HOUR, start + 6 * HOUR), { message: 'Invalid acceptance or payment deadline.' });
});

test('blocks cannot overlap reservations, and providers do not block each other', async () => {
  const start = NOW + 216 * HOUR;
  const id = await request(start, start + HOUR);
  await accept(id, start, start + HOUR);
  await assert.rejects(addBlock(db, OWNER, await revision(), start + 30 * 60_000, start + 2 * HOUR, 'Lunch', NOW), {
    message: 'Time unavailable.',
  });
  await addBlock(db, OTHER, await revision(OTHER), start, start + HOUR, 'Other provider', NOW);
  const blocked = await addBlock(db, OWNER, await revision(), start + 2 * HOUR, start + 3 * HOUR, 'Errand', NOW);
  const req = await request(start + 2 * HOUR, start + 3 * HOUR);
  await assert.rejects(accept(req, start + 2 * HOUR, start + 3 * HOUR), { message: 'Time unavailable.' });
  assert.ok(blocked);
});
