// Tester gap tests (final pass before main): money parsing, interval boundaries and
// booking status rules that the existing suite left unchecked. Shared client rules
// (bookingRules.ts) run in every build; the local repository backs the demo build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalRepository } from '../src/lib/localRepository.ts';
import { createLocalBookingRepository } from '../src/lib/localBookingRepository.ts';
import {
  defaultBookingSettings,
  effectiveStatus,
  estimateCents,
  malaysiaInstant,
  overlaps,
  parseBookingAmount,
  scheduleError,
} from '../src/lib/bookingRules.ts';
import type { BookingInput, BookingRecord, BookingSettings } from '../src/lib/bookingTypes.ts';
import type { Service } from '../src/lib/types.ts';

const NOW = Date.parse('2026-11-01T08:00:00+08:00');
const DEADLINE = malaysiaInstant('2026-11-01', '20:00');

function storage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
async function fixture(payment = true) {
  const s = storage(),
    p = createLocalRepository(s);
  const w = await p.load();
  await p.publish(w.draft, 0);
  let now = NOW;
  const r = createLocalBookingRepository(s, p, () => now);
  const settings: BookingSettings = defaultBookingSettings();
  settings.enabled = true;
  settings.noticeMinutes = 0;
  if (payment)
    settings.payment = {
      bankName: 'Demo Bank',
      accountName: 'FICTIONAL DEMO',
      accountNumber: 'DEMO-NOT-A-REAL-ACCOUNT',
      instructions: 'Do not pay. Demo only.',
      qrPhoto: '',
    };
  await r.saveSettings(settings, 0);
  return { r, s, p, clock: (v: number) => void (now = v) };
}
function input(overrides: Partial<BookingInput> = {}): BookingInput {
  return {
    slug: 'aina-demo',
    serviceId: 'demo-care',
    mode: 'appointment',
    start: malaysiaInstant('2026-11-02', '09:00'),
    end: malaysiaInstant('2026-11-02', '11:00'),
    stateId: 'my-07',
    subdivisionId: 'my-07-04',
    customerName: 'Demo Customer',
    customerPhone: '0120000000',
    customerEmail: '',
    note: 'Fictional request',
    consent: true,
    requestId: crypto.randomUUID(),
    ...overrides,
  };
}

test('parseBookingAmount rounds to the nearest sen, never down (RM0.29, RM1.15, RM100.15)', () => {
  assert.equal(parseBookingAmount('0.29'), 29);
  assert.equal(parseBookingAmount('1.15'), 115);
  assert.equal(parseBookingAmount('100.15'), 10015);
  assert.equal(parseBookingAmount('100000'), 10_000_000);
  assert.throws(() => parseBookingAmount('100000.01'), /RM100,000/);
  assert.throws(() => parseBookingAmount('1.005'), /two decimal/);
});

test('estimateCents: day basis charges every started day, hourly rounds to the nearest sen', () => {
  const svc = (price: number, priceBasis: Service['priceBasis']) =>
    ({ id: 's', name: 'S', description: '', price, priceBasis, durationMinutes: null, delivery: 'in-person' }) as Service;
  const start = '2026-11-02T00:00:00.000Z';
  assert.equal(estimateCents(svc(100, 'day'), start, '2026-11-03T12:00:00.000Z'), 20000);
  assert.equal(estimateCents(svc(19.99, 'hour'), start, '2026-11-02T03:00:00.000Z'), 5997);
  assert.equal(estimateCents(svc(0.29, 'package'), start, '2026-11-02T01:00:00.000Z'), 29);
});

test('overlaps: a booking starting exactly when another ends is free in both directions', () => {
  const [a, b, c] = ['2026-11-02T01:00Z', '2026-11-02T03:00Z', '2026-11-02T04:00Z'];
  assert.equal(overlaps(a, b, b, c), false, 'new ends when existing starts');
  assert.equal(overlaps(b, c, a, b), false, 'new starts when existing ends');
  assert.equal(overlaps(b, c, a, b, 0, 15), true, 'existing buffer still blocks');
});

test('effectiveStatus: the hold is expired at the exact deadline instant', () => {
  const b = { status: 'accepted', paymentDeadline: DEADLINE } as BookingRecord;
  assert.equal(effectiveStatus(b, Date.parse(DEADLINE)), 'expired');
  assert.equal(effectiveStatus(b, Date.parse(DEADLINE) - 1), 'accepted');
});

test('scheduleError: notice is enforced, closing time is inclusive, ranges cap at 90 days', () => {
  const s = defaultBookingSettings();
  s.noticeMinutes = 60;
  const at = (t: string) => malaysiaInstant('2026-11-02', t);
  const now = Date.parse(at('09:30'));
  assert.match(scheduleError(s, at('10:00'), at('11:00'), 'appointment', now) ?? '', /notice/);
  assert.equal(scheduleError(s, at('16:00'), at('17:00'), 'appointment', NOW), null);
  assert.match(
    scheduleError(s, at('09:00'), malaysiaInstant('2027-02-01', '09:00'), 'date-range', NOW) ?? '',
    /90 days/,
  );
});

test('local accept: deposit cannot exceed total; deadline must be future and before start', async () => {
  const { r } = await fixture();
  const b = await r.request(input());
  const rev = async () => (await r.load()).revision;
  await assert.rejects(
    r.ownerAction(b.id, 'accept', await rev(), { amountDueCents: 6000, totalPriceCents: 5000, paymentDeadline: DEADLINE }),
    /deposit must be between/,
  );
  await assert.rejects(
    r.ownerAction(b.id, 'accept', await rev(), {
      amountDueCents: 5000,
      paymentDeadline: malaysiaInstant('2026-11-02', '10:00'),
    }),
    /payment deadline/,
  );
  await assert.rejects(
    r.ownerAction(b.id, 'accept', await rev(), {
      amountDueCents: 5000,
      paymentDeadline: malaysiaInstant('2026-11-01', '07:00'),
    }),
    /payment deadline/,
  );
  assert.equal((await r.load()).bookings[0].status, 'requested');
});

test('local accept: a paid acceptance needs bank details or a QR', async () => {
  const { r } = await fixture(false);
  const b = await r.request(input());
  await assert.rejects(
    r.ownerAction(b.id, 'accept', (await r.load()).revision, { amountDueCents: 5000, paymentDeadline: DEADLINE }),
    /bank details or a payment QR/,
  );
});

test('local status transitions: only requested can be accepted/declined; complete waits for the end', async () => {
  const { r, clock } = await fixture();
  const b = await r.request(input());
  let w = await r.ownerAction(b.id, 'accept', (await r.load()).revision, { amountDueCents: 0 });
  assert.equal(w.bookings[0].status, 'confirmed');
  await assert.rejects(r.ownerAction(b.id, 'decline', w.revision), /pending request/);
  await assert.rejects(r.ownerAction(b.id, 'accept', w.revision, { amountDueCents: 0 }), /pending request/);
  await assert.rejects(r.ownerAction(b.id, 'complete', w.revision), /after it ends/);
  clock(Date.parse(malaysiaInstant('2026-11-02', '11:00')));
  w = await r.ownerAction(b.id, 'complete', (await r.load()).revision);
  assert.equal(w.bookings[0].status, 'completed');
});

test('local claimed payment: customer cannot cancel; owner cancel flags refund follow-up', async () => {
  const { r } = await fixture();
  const b = await r.request(input());
  await r.ownerAction(b.id, 'accept', (await r.load()).revision, { amountDueCents: 5000, paymentDeadline: DEADLINE });
  await r.customerAction(b.id, b.accessToken, 'claim');
  await assert.rejects(r.customerAction(b.id, b.accessToken, 'cancel'), /Contact the provider/);
  const w = await r.ownerAction(b.id, 'cancel', (await r.load()).revision);
  assert.equal(w.bookings[0].status, 'cancelled');
  assert.equal(w.bookings[0].paymentStatus, 'claimed');
  assert.equal(w.bookings[0].refundFollowUp, true);
});

test('local owner writes refuse a stale revision even when nothing else conflicts', async () => {
  const { r } = await fixture();
  const b = await r.request(input());
  const stale = (await r.load()).revision - 1;
  await assert.rejects(r.ownerAction(b.id, 'decline', stale), /changed in another tab/);
  await assert.rejects(r.removeBlock('none', stale), /changed in another tab/);
});

test('local manual entry refuses a reused request key; requests refused while disabled', async () => {
  const { r } = await fixture();
  const first = input({ start: malaysiaInstant('2026-11-02', '13:00'), end: malaysiaInstant('2026-11-02', '15:00') });
  await r.request(first);
  await assert.rejects(r.manual({ ...first }, { amountDueCents: 0 }, (await r.load()).revision), /already used/);
  const w = await r.load();
  await r.saveSettings({ ...w.settings, enabled: false }, w.revision);
  await assert.rejects(r.request(input()), /not enabled/);
});
