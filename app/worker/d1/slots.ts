// Atomic calendar operations on D1.
//
// Postgres held a provider row lock (FOR UPDATE) and relied on an exclusion constraint
// to stop overlapping reservations. D1 has no interactive transactions, so every
// state-changing operation here is a single db.batch(): D1 runs a batch as one
// transaction, and a database executes one query at a time. Each batch re-checks its
// preconditions with sl_guard inserts, which abort and roll back the whole batch.
// Input validation (schedule, amounts, scope) happens in the caller before the batch;
// the caller's settings revision guard makes the batch fail if settings or bookings
// changed after that validation read them.

const MINUTE = 60_000;

export class SlotError extends Error {}

/** Messages raised by sl_guard triggers in d1/migrations/0001_sl_core.sql, by code. */
export const GUARD = {
  time_unavailable: 'Time unavailable.',
  revision: 'Bookings changed in another tab. Refresh before trying again.',
  not_requested: 'Invalid acceptance or payment deadline.',
  payment_window: 'Booking is not in an active payment window.',
  reservation: 'Reservation is no longer active.',
  request_key: 'Request key already used.',
  no_payment_window: 'No active payment window. Contact the provider if already paid.',
  customer_cancel: 'Contact the provider to cancel this booking.',
  decline: 'Only pending requests can be declined.',
  closed: 'Booking is already closed.',
  complete: 'Complete a confirmed booking after it ends.',
  media_quota: 'Media quota reached.',
  media_upload: 'Media upload unavailable.',
  block_unavailable: 'Block unavailable.',
  not_enabled: 'Booking requests are not enabled.',
  profile_revision: 'This profile changed in another tab. Reload before saving.',
  own_images: 'Use your own uploaded Service Link images.',
  own_gallery: 'Use your own uploaded gallery pictures.',
} as const;
export type GuardCode = keyof typeof GUARD;
const guardMessages = [...Object.values(GUARD), 'Unable to complete this request.'];

/** Abort the batch with GUARD[code] when `failWhen` (an SQL boolean expression) is true. */
export function guard(db: D1Database, code: GuardCode, failWhen: string, ...binds: unknown[]) {
  return db.prepare(`INSERT INTO sl_guard(code) SELECT '${code}' WHERE ${failWhen}`).bind(...binds);
}

/** Turn a D1 batch failure into the guard's user-safe message, or rethrow. */
export function guardError(error: unknown): never {
  const text = error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : '';
  const hit = guardMessages.find((m) => text.includes(m));
  if (hit) throw new SlotError(hit);
  throw error;
}

export async function run(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    return await db.batch(statements);
  } catch (error) {
    guardError(error);
  }
}

/** Expire unpaid holds and free their capacity (Postgres sl_private.expire_provider). */
export function expireStatements(db: D1Database, providerId: string, now: number) {
  return [
    db.prepare('DELETE FROM sl_capacity WHERE provider_id = ?1 AND expires_at IS NOT NULL AND expires_at <= ?2').bind(providerId, now),
    db
      .prepare(
        "UPDATE sl_bookings SET status = 'expired' WHERE provider_id = ?1 AND status = 'accepted' AND payment_deadline <= ?2",
      )
      .bind(providerId, now),
  ];
}

/** Guard: abort unless the owner's settings revision still equals the one they saw. */
export function revisionGuard(db: D1Database, ownerId: string, revision: number) {
  return db
    .prepare(
      "INSERT INTO sl_guard(code) SELECT 'revision' WHERE NOT EXISTS (SELECT 1 FROM sl_booking_settings WHERE user_id = ?1 AND revision = ?2)",
    )
    .bind(ownerId, revision);
}

/** Guard: abort when [start, reservedEnd) overlaps any live reservation of this provider. */
export function overlapGuard(db: D1Database, providerId: string, start: number, reservedEnd: number) {
  return db
    .prepare(
      "INSERT INTO sl_guard(code) SELECT 'time_unavailable' WHERE EXISTS (SELECT 1 FROM sl_capacity WHERE provider_id = ?1 AND starts_at < ?3 AND reserved_end > ?2)",
    )
    .bind(providerId, start, reservedEnd);
}

/** Read-only overlap check used when a customer submits a request (requests do not hold time). */
export async function isFree(
  db: D1Database,
  providerId: string,
  start: number,
  end: number,
  bufferMinutes: number,
  now: number,
) {
  const row = await db
    .prepare(
      'SELECT 1 AS hit FROM sl_capacity WHERE provider_id = ?1 AND (expires_at IS NULL OR expires_at > ?4) AND starts_at < ?3 AND reserved_end > ?2 LIMIT 1',
    )
    .bind(providerId, start, end + bufferMinutes * MINUTE, now)
    .first();
  return !row;
}

export interface AcceptInput {
  ownerId: string;
  bookingId: string;
  revision: number;
  now: number;
  start: number;
  end: number;
  bufferMinutes: number;
  amountDueCents: number;
  totalPriceCents: number;
  paymentDeadline: number | null;
  agreedScope: string;
  invoiceSnapshot: string;
  paymentSnapshot: string | null;
  capacityId?: string;
}

/**
 * Accept a requested booking and reserve its time in one transaction.
 * Exactly one of several concurrent accepts for overlapping time can succeed.
 */
export async function acceptBooking(db: D1Database, a: AcceptInput) {
  if (a.amountDueCents > 0 && (a.paymentDeadline === null || a.paymentDeadline <= a.now || a.paymentDeadline > a.start))
    throw new SlotError('Invalid acceptance or payment deadline.');
  const reservedEnd = a.end + a.bufferMinutes * MINUTE;
  const paid = a.amountDueCents > 0;
  await run(db, [
    revisionGuard(db, a.ownerId, a.revision),
    ...expireStatements(db, a.ownerId, a.now),
    db
      .prepare(
        "INSERT INTO sl_guard(code) SELECT 'not_requested' WHERE NOT EXISTS (SELECT 1 FROM sl_bookings WHERE id = ?1 AND provider_id = ?2 AND status = 'requested')",
      )
      .bind(a.bookingId, a.ownerId),
    overlapGuard(db, a.ownerId, a.start, reservedEnd),
    db
      .prepare(
        'INSERT INTO sl_capacity(id, provider_id, booking_id, starts_at, ends_at, buffer_minutes, reserved_end, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)',
      )
      .bind(a.capacityId ?? crypto.randomUUID(), a.ownerId, a.bookingId, a.start, a.end, a.bufferMinutes, reservedEnd, paid ? a.paymentDeadline : null),
    db
      .prepare(
        `UPDATE sl_bookings SET starts_at = ?3, ends_at = ?4, buffer_minutes = ?5, total_price_cents = ?6,
           agreed_scope = ?7, invoice_snapshot = ?8, status = ?9, payment_status = ?10, amount_due_cents = ?11,
           payment_deadline = ?12, payment_snapshot = ?13
         WHERE id = ?1 AND provider_id = ?2`,
      )
      .bind(
        a.bookingId,
        a.ownerId,
        a.start,
        a.end,
        a.bufferMinutes,
        a.totalPriceCents,
        a.agreedScope,
        a.invoiceSnapshot,
        paid ? 'accepted' : 'confirmed',
        paid ? 'unpaid' : 'not_due',
        a.amountDueCents,
        paid ? a.paymentDeadline : null,
        paid ? a.paymentSnapshot : null,
      ),
    db
      .prepare("INSERT INTO sl_booking_events(booking_id, action, occurred_at) VALUES (?1, 'Provider action: accept', ?2)")
      .bind(a.bookingId, a.now),
  ]);
}

/** Provider confirms a positive deposit was received while the hold is still live. */
export async function verifyPayment(db: D1Database, ownerId: string, bookingId: string, revision: number, now: number) {
  await run(db, [
    revisionGuard(db, ownerId, revision),
    ...expireStatements(db, ownerId, now),
    db
      .prepare(
        "INSERT INTO sl_guard(code) SELECT 'payment_window' WHERE NOT EXISTS (SELECT 1 FROM sl_bookings WHERE id = ?1 AND provider_id = ?2 AND status = 'accepted' AND payment_deadline > ?3)",
      )
      .bind(bookingId, ownerId, now),
    db
      .prepare(
        "INSERT INTO sl_guard(code) SELECT 'reservation' WHERE NOT EXISTS (SELECT 1 FROM sl_capacity WHERE booking_id = ?1 AND expires_at > ?2)",
      )
      .bind(bookingId, now),
    db
      .prepare(
        "UPDATE sl_bookings SET status = 'confirmed', payment_status = 'provider_verified', verified_at = ?3 WHERE id = ?1 AND provider_id = ?2",
      )
      .bind(bookingId, ownerId, now),
    db.prepare('UPDATE sl_capacity SET expires_at = NULL WHERE booking_id = ?1').bind(bookingId),
    db
      .prepare("INSERT INTO sl_booking_events(booking_id, action, occurred_at) VALUES (?1, 'Provider action: verify', ?2)")
      .bind(bookingId, now),
  ]);
}

/** Private time block on the provider calendar. Blocks cannot overlap live reservations. */
export async function addBlock(
  db: D1Database,
  ownerId: string,
  revision: number,
  start: number,
  end: number,
  note: string,
  now: number,
  id: string = crypto.randomUUID(),
) {
  if (!(start > now && end > start && end - start <= 90 * 86400000) || note.length > 150)
    throw new SlotError('Invalid block period.');
  await run(db, [
    revisionGuard(db, ownerId, revision),
    ...expireStatements(db, ownerId, now),
    overlapGuard(db, ownerId, start, end),
    db
      .prepare('INSERT INTO sl_capacity(id, provider_id, starts_at, ends_at, reserved_end, private_note) VALUES (?1, ?2, ?3, ?4, ?4, ?5)')
      .bind(id, ownerId, start, end, note),
    db.prepare('UPDATE sl_booking_settings SET revision = revision + 1 WHERE user_id = ?1').bind(ownerId),
  ]);
  return id;
}
