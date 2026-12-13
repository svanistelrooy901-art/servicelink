// Tester gap tests (final pass before main): calendar boundaries in worker/d1/slots.ts
// that no existing test pins. Real local D1 via tests/d1-helper.ts.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { acceptBooking, addBlock, SlotError } from '../worker/d1/slots.ts';
import { localD1 } from './d1-helper.ts';

const HOUR = 3_600_000;
const NOW = Date.UTC(2027, 0, 4, 0, 0); // Mon 4 Jan 2027 08:00 MYT
const OWNER = 'gap-provider';
let db: D1Database;
let dispose: () => Promise<void>;
let seq = 0;

before(async () => {
  ({ db, dispose } = await localD1());
  await db
    .prepare("INSERT INTO sl_booking_settings(user_id, enabled, weekly) VALUES (?1, 1, '[{},{},{},{},{},{},{}]')")
    .bind(OWNER)
    .run();
});
after(() => dispose?.());

const revision = async () =>
  (await db.prepare('SELECT revision FROM sl_booking_settings WHERE user_id = ?1').bind(OWNER).first<number>('revision'))!;
async function request(start: number, end: number) {
  const id = `gap-booking-${++seq}`;
  const hex = seq.toString(16).padStart(64, '0');
  await db
    .prepare(
      `INSERT INTO sl_bookings(id, provider_id, request_id, request_fingerprint, customer_token_hash, mode, starts_at, ends_at,
         service_snapshot, customer_name, customer_phone, state_id, subdivision_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?4, 'appointment', ?5, ?6, '{}', 'Test Customer', '60123456789', 'my-07', 'my-07-01', ?7)`,
    )
    .bind(id, OWNER, `gap-req-${seq}`, hex, start, end, NOW)
    .run();
  return id;
}
const accept = async (id: string, start: number, end: number, extra: Partial<Parameters<typeof acceptBooking>[1]> = {}) =>
  acceptBooking(db, {
    ownerId: OWNER, bookingId: id, revision: await revision(), now: NOW, start, end, bufferMinutes: 0,
    amountDueCents: 0, totalPriceCents: 10000, paymentDeadline: null, agreedScope: '',
    invoiceSnapshot: '{"businessName":"Test"}', paymentSnapshot: null, ...extra,
  });
const status = async (id: string) =>
  (await db.prepare('SELECT status FROM sl_bookings WHERE id = ?1').bind(id).first<string>('status'))!;

test('a booking that ends exactly when an accepted one starts is allowed (back-to-back, before)', async () => {
  const start = NOW + 48 * HOUR;
  const later = await request(start + HOUR, start + 2 * HOUR);
  await accept(later, start + HOUR, start + 2 * HOUR);
  const earlier = await request(start, start + HOUR);
  await accept(earlier, start, start + HOUR);
  assert.equal(await status(earlier), 'confirmed');
});

test('acceptBooking itself refuses a payment deadline after the booking start', async () => {
  const start = NOW + 72 * HOUR;
  const id = await request(start, start + HOUR);
  await assert.rejects(
    accept(id, start, start + HOUR, { amountDueCents: 2000, paymentDeadline: start + 1, paymentSnapshot: '{}' }),
    (e: unknown) => e instanceof SlotError && e.message === 'Invalid acceptance or payment deadline.',
  );
  assert.equal(await status(id), 'requested');
});

test('an unpaid hold frees the slot at the exact deadline instant', async () => {
  const start = NOW + 96 * HOUR;
  const deadline = NOW + 2 * HOUR;
  const held = await request(start, start + HOUR);
  await accept(held, start, start + HOUR, { amountDueCents: 2000, paymentDeadline: deadline, paymentSnapshot: '{}' });
  const next = await request(start, start + HOUR);
  await accept(next, start, start + HOUR, { now: deadline });
  assert.equal(await status(held), 'expired');
  assert.equal(await status(next), 'confirmed');
});

test('blocks are capped at 90 days', async () => {
  const start = NOW + 200 * HOUR;
  await assert.rejects(addBlock(db, OWNER, await revision(), start, start + 90 * 24 * HOUR + 1, 'Long leave', NOW), {
    message: 'Invalid block period.',
  });
  await addBlock(db, OWNER, await revision(), start, start + 90 * 24 * HOUR, 'Long leave', NOW);
});
