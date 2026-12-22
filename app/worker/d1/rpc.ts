// D1 implementation of the database functions the Worker calls.
// Each name mirrors the Supabase RPC it replaces (supabase/migrations, latest
// definition, including PR #7's event mode, deposits and invoices), so the HTTP
// layer in worker/index.ts and worker/media.ts keeps the same contract.
import {
  acceptBooking,
  addBlock,
  expireStatements,
  guard,
  overlapGuard,
  revisionGuard,
  run,
  SlotError,
  verifyPayment,
} from './slots.ts';
import {
  listPublic,
  listPublicRows,
  listPublicStatement,
  loadWorkspace,
  publicProfile,
  publicProfileRow,
  publicProfileStatement,
  writeWorkspace,
} from './profile.ts';
import { adminMemberships, assertCanTakeNewWork, grantMonths, isBlocked, ownMembership } from './membership.ts';

/** Approved wording (14 Dec 2026): a customer tries to book a provider past their grace period. */
export const NOT_ACCEPTING = 'This provider isn\'t accepting new bookings right now. Please check back later.';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MYT = 8 * HOUR; // Asia/Kuala_Lumpur has no daylight saving.
const hex64 = /^[0-9a-f]{64}$/;
const hhmm = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const mediaRef = /^\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[.]webp$/;
const emptyPayment = { bankName: '', accountName: '', accountNumber: '', instructions: '', qrPhoto: '' };

/** A business-rule failure; the message goes through the Worker's safe-message filter. */
export class RpcError extends Error {}
const fail = (message: string): never => {
  throw new RpcError(message);
};

export interface Owner {
  id: string;
}
export type D1Rpc = (name: string, args: Record<string, any>, owner?: Owner) => Promise<any>;

type Row = Record<string, any>;
const json = (value: unknown) => JSON.stringify(value);
const parse = <T = any>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};
const iso = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (v: Record<string, any>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => k in v);
const isInt = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const parseTime = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN);

/** Malaysia wall-clock parts for an instant. */
function local(ms: number) {
  const d = new Date(ms + MYT);
  return {
    date: d.toISOString().slice(0, 10),
    dow: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + d.getUTCMilliseconds() / 60000,
  };
}
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

// ---------- validation ports ----------

export function validImageRef(value: unknown) {
  return value === '' || (typeof value === 'string' && mediaRef.test(value));
}

/** sl_private.valid_booking_settings (PR #7) minus the invoice, which is checked separately. */
export function validBookingSettings(p: unknown): p is Row {
  if (!isObject(p) || json(p).length > 200000) return false;
  if (!exactKeys(p, ['enabled', 'weekly', 'noticeMinutes', 'bufferMinutes', 'modes', 'payment'])) return false;
  if (typeof p.enabled !== 'boolean' || !Array.isArray(p.weekly) || p.weekly.length !== 7 || !isObject(p.modes) || !isObject(p.payment))
    return false;
  if (!isInt(p.noticeMinutes, 0, 43200) || !isInt(p.bufferMinutes, 0, 180)) return false;
  if (new Set(p.weekly.map((d: any) => d?.day)).size !== 7) return false;
  for (const d of p.weekly) {
    if (!isObject(d) || !exactKeys(d, ['day', 'enabled', 'start', 'end'])) return false;
    if (!isInt(d.day, 0, 6) || typeof d.enabled !== 'boolean' || typeof d.start !== 'string' || typeof d.end !== 'string') return false;
    if (!hhmm.test(d.start) || !hhmm.test(d.end) || d.start >= d.end) return false;
  }
  const modes = Object.entries(p.modes);
  if (modes.length > 20) return false;
  if (modes.some(([k, v]) => k.length < 1 || k.length > 80 || !['appointment', 'date-range', 'event'].includes(v as string))) return false;
  const pay = p.payment;
  if (!exactKeys(pay, Object.keys(emptyPayment))) return false;
  if (Object.keys(emptyPayment).some((k) => typeof pay[k] !== 'string')) return false;
  if (pay.bankName.length > 80 || pay.accountName.length > 120 || pay.accountNumber.length > 40 || pay.instructions.length > 600) return false;
  return validImageRef(pay.qrPhoto);
}

/** sl_private.valid_invoice shape check (ownership of the logo is checked against D1). */
export function validInvoiceShape(p: unknown): p is Row {
  const keys = ['businessName', 'registration', 'contact', 'address', 'logo', 'note'];
  if (!isObject(p) || !exactKeys(p, keys) || keys.some((k) => typeof p[k] !== 'string')) return false;
  return (
    p.businessName.length <= 120 &&
    p.registration.length <= 60 &&
    p.contact.length <= 160 &&
    p.address.length <= 300 &&
    p.note.length <= 600 &&
    validImageRef(p.logo)
  );
}

interface Settings {
  user_id: string;
  enabled: number;
  weekly: string;
  notice_minutes: number;
  buffer_minutes: number;
  service_modes: string;
  payment_details: string;
  invoice_template: string;
  revision: number;
}

/** sl_private.in_schedule (PR #7). */
export function inSchedule(s: Settings, start: number, end: number, mode: string, now: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= now || start < now + s.notice_minutes * MINUTE) return false;
  if (end <= start || end - start > 90 * DAY) return false;
  if (mode === 'date-range' || mode === 'event') return true;
  if (mode !== 'appointment') return false;
  const a = local(start);
  const b = local(end);
  if (a.date !== local(end - 1).date || b.date !== a.date) return false;
  const day = parse<Row[]>(s.weekly, []).find((d) => d.day === a.dow);
  return !!day?.enabled && a.minutes >= toMinutes(day.start) && b.minutes <= toMinutes(day.end);
}

// ---------- reads ----------

function bookingJson(b: Row, events: Row[], now: number) {
  const providerSnapshot = parse<Row>(b.provider_snapshot, {});
  const deadline = b.payment_deadline as number | null;
  const live = ['accepted', 'confirmed', 'completed'].includes(b.status);
  const paymentVisible = live && (deadline === null || deadline > now || ['confirmed', 'completed'].includes(b.status));
  const service = parse<Row>(b.service_snapshot, {});
  return {
    id: b.id,
    reference: 'SL-' + String(b.id).replaceAll('-', '').slice(0, 12).toUpperCase(),
    requestId: b.request_id,
    requestFingerprint: '',
    accessToken: '',
    service,
    serviceId: service.id,
    providerName: providerSnapshot.name ?? 'Provider',
    providerWhatsapp: providerSnapshot.whatsapp ?? '',
    mode: b.mode,
    start: iso(b.starts_at),
    end: iso(b.ends_at),
    stateId: b.state_id,
    subdivisionId: b.subdivision_id,
    event: parse(b.event_request, null),
    requestedDate: b.requested_date,
    agreedScope: b.agreed_scope,
    totalPriceCents: b.total_price_cents,
    invoice: parse(b.invoice_snapshot, null),
    customerName: b.customer_name,
    customerPhone: b.customer_phone,
    customerEmail: b.customer_email,
    note: b.note,
    status: b.status === 'accepted' && deadline !== null && deadline <= now ? 'expired' : b.status,
    paymentStatus: b.payment_status,
    bufferMinutes: b.buffer_minutes,
    amountDueCents: b.amount_due_cents,
    paymentDeadline: iso(deadline),
    paymentDetails: paymentVisible ? parse(b.payment_snapshot, null) : null,
    createdAt: iso(b.created_at),
    verifiedAt: iso(b.verified_at),
    refundFollowUp: b.refund_follow_up === 1,
    source: b.source,
    events: events.map((e) => ({ at: iso(e.occurred_at), action: e.action })),
  };
}

/**
 * Events grouped by booking, for one booking or for all of a provider's bookings.
 * The provider case uses a subquery, so the bound-parameter count stays at one however
 * many bookings the provider has (D1 caps bound parameters per query).
 */
async function eventsFor(db: D1Database, filter: { bookingId: string } | { providerId: string }) {
  const byBooking = new Map<string, Row[]>();
  const statement =
    'bookingId' in filter
      ? db.prepare('SELECT booking_id, action, occurred_at FROM sl_booking_events WHERE booking_id = ?1 ORDER BY id').bind(filter.bookingId)
      : db
          .prepare(
            'SELECT booking_id, action, occurred_at FROM sl_booking_events WHERE booking_id IN (SELECT id FROM sl_bookings WHERE provider_id = ?1) ORDER BY id',
          )
          .bind(filter.providerId);
  const { results } = await statement.all<Row>();
  for (const e of results) byBooking.set(e.booking_id, [...(byBooking.get(e.booking_id) ?? []), e]);
  return byBooking;
}

const defaultWeekly = () =>
  json(Array.from({ length: 7 }, (_, d) => ({ day: d, enabled: d !== 0, start: '09:00', end: '17:00' })));

async function ensureSettings(db: D1Database, ownerId: string) {
  await db
    .prepare('INSERT OR IGNORE INTO sl_booking_settings(user_id, weekly, payment_details) VALUES (?1, ?2, ?3)')
    .bind(ownerId, defaultWeekly(), json(emptyPayment))
    .run();
}

const settingsFor = (db: D1Database, ownerId: string) =>
  db.prepare('SELECT * FROM sl_booking_settings WHERE user_id = ?1').bind(ownerId).first<Settings>();

async function workspace(db: D1Database, ownerId: string, now: number) {
  await ensureSettings(db, ownerId);
  await db.batch(expireStatements(db, ownerId, now));
  const [settings, blocks, bookings] = await db.batch([
    db.prepare('SELECT * FROM sl_booking_settings WHERE user_id = ?1').bind(ownerId),
    db
      .prepare('SELECT id, starts_at, ends_at, private_note FROM sl_capacity WHERE provider_id = ?1 AND booking_id IS NULL ORDER BY starts_at')
      .bind(ownerId),
    db.prepare('SELECT * FROM sl_bookings WHERE provider_id = ?1 ORDER BY starts_at').bind(ownerId),
  ]);
  const s = settings.results[0] as unknown as Settings;
  const rows = bookings.results as Row[];
  const events = await eventsFor(db, { providerId: ownerId });
  const invoice = parse<Row>(s.invoice_template, {});
  return {
    revision: s.revision,
    settings: {
      enabled: s.enabled === 1,
      weekly: parse(s.weekly, []),
      noticeMinutes: s.notice_minutes,
      bufferMinutes: s.buffer_minutes,
      modes: parse(s.service_modes, {}),
      payment: parse(s.payment_details, emptyPayment),
      invoice: Object.keys(invoice).length ? invoice : null,
    },
    blocks: (blocks.results as Row[]).map((c) => ({ id: c.id, start: iso(c.starts_at), end: iso(c.ends_at), note: c.private_note })),
    bookings: rows.map((b) => bookingJson(b, events.get(b.id) ?? [], now)),
  };
}

async function customerRead(db: D1Database, id: unknown, tokenHash: unknown, now: number) {
  if (typeof id !== 'string' || typeof tokenHash !== 'string' || !hex64.test(tokenHash)) return null;
  const b = await db.prepare('SELECT * FROM sl_bookings WHERE id = ?1 AND customer_token_hash = ?2').bind(id, tokenHash).first<Row>();
  if (!b) return null;
  return bookingJson(b, (await eventsFor(db, { bookingId: b.id })).get(b.id) ?? [], now);
}

async function availability(db: D1Database, slug: unknown, now: number) {
  if (typeof slug !== 'string') return null;
  const s = await db
    .prepare('SELECT s.* FROM sl_booking_settings s JOIN sl_public_profiles p ON p.user_id = s.user_id WHERE p.slug = ?1')
    .bind(slug)
    .first<Settings>();
  if (!s) return null;
  const accepting = !(await isBlocked(db, s.user_id, now));
  const { results } = await db
    .prepare(
      'SELECT starts_at, ends_at, buffer_minutes FROM sl_capacity WHERE provider_id = ?1 AND ends_at >= ?2 AND (expires_at IS NULL OR expires_at > ?2) ORDER BY starts_at',
    )
    .bind(s.user_id, now)
    .all<Row>();
  return {
    settings: {
      enabled: s.enabled === 1,
      weekly: parse(s.weekly, []),
      noticeMinutes: s.notice_minutes,
      bufferMinutes: s.buffer_minutes,
      modes: parse(s.service_modes, {}),
    },
    busy: results.map((c) => ({ start: iso(c.starts_at), end: iso(c.ends_at), bufferMinutes: c.buffer_minutes })),
    // False once the provider's membership is past its grace period: the public booking
    // form shows a notice instead (the profile itself stays listed).
    accepting,
  };
}

// ---------- booking writes ----------

const defaultMode = (category: unknown) =>
  category === 'confinement' ? 'date-range' : category === 'photography' ? 'event' : 'appointment';

/** sl_private.booking_identity estimate (non-event bookings with a listed price). */
function estimateCents(svc: Row, start: number, end: number) {
  if (svc.price === null || svc.price === undefined || svc.priceBasis === 'quote') return null;
  const factor = svc.priceBasis === 'hour' ? (end - start) / HOUR : svc.priceBasis === 'day' ? Math.ceil((end - start) / DAY) : 1;
  const cents = Math.round(Number(svc.price) * 100 * factor);
  return cents >= 0 && cents <= 10_000_000 ? cents : null;
}

/** sl_private.create_request (PR #7). Requests never hold calendar time. */
async function createRequest(
  db: D1Database,
  input: Row,
  tokenHash: unknown,
  fingerprint: unknown,
  now: number,
  source: 'customer' | 'provider' = 'customer',
) {
  if (!isObject(input) || json(input).length > 8000 || typeof tokenHash !== 'string' || !hex64.test(tokenHash) || typeof fingerprint !== 'string' || !hex64.test(fingerprint))
    fail('Invalid booking request.');
  const profileRow = await db.prepare('SELECT user_id, profile FROM sl_public_profiles WHERE slug = ?1').bind(input.slug).first<Row>();
  if (!profileRow) fail('Profile unavailable.');
  const providerId = profileRow!.user_id as string;
  const profile = parse<Row>(profileRow!.profile, {});
  const s = await settingsFor(db, providerId);
  if (!s || s.enabled !== 1) fail('Booking requests are not enabled.');
  const existing = await db
    .prepare('SELECT id, request_fingerprint, customer_token_hash FROM sl_bookings WHERE provider_id = ?1 AND request_id = ?2')
    .bind(providerId, input.requestId)
    .first<Row>();
  if (existing) {
    if (existing.request_fingerprint !== fingerprint || existing.customer_token_hash !== tokenHash) fail('Request key already used.');
    return existing.id as string;
  }
  // A customer cannot start new work with a provider past their grace period. (Manual
  // bookings were already checked against the provider's own membership.)
  if (source === 'customer' && (await isBlocked(db, providerId, now))) fail(NOT_ACCEPTING);
  const svc = (Array.isArray(profile.services) ? profile.services : []).find((x: Row) => x?.id === input.serviceId);
  if (!svc) fail('Service unavailable.');
  const expected = parse<Row>(s!.service_modes, {})[svc.id] ?? defaultMode(profile.category);
  if (input.mode !== expected) fail('Booking mode changed.');
  const start = parseTime(input.start);
  const end = parseTime(input.end);
  let event: Row | null = null;
  let requestedDate: string | null = null;
  if (expected === 'event') {
    if (!Number.isFinite(start) || !Number.isFinite(end) || local(start).minutes !== 0 || end - start !== DAY || end <= now + s!.notice_minutes * MINUTE)
      fail('Choose an event date that fits the provider’s minimum notice.');
    const e = input.event;
    if (
      !isObject(e) ||
      Object.keys(e).some((k) => !['venue', 'preferredTime'].includes(k)) ||
      typeof e.venue !== 'string' ||
      e.venue.trim().length < 1 ||
      e.venue.trim().length > 200 ||
      typeof e.preferredTime !== 'string' ||
      (e.preferredTime !== '' && !hhmm.test(e.preferredTime))
    )
      fail('Enter a venue and a valid preferred time, if known.');
    event = { venue: e.venue.trim(), preferredTime: e.preferredTime };
    requestedDate = local(start).date;
  } else if (!inSchedule(s!, start, end, expected, now)) fail('Outside working hours or notice.');
  if (expected === 'appointment' && svc.durationMinutes !== null && svc.durationMinutes !== undefined && end - start !== svc.durationMinutes * MINUTE)
    fail('Session duration changed.');
  const coverage = (Array.isArray(profile.coverage) ? profile.coverage : []).find((c: Row) => c?.stateId === input.stateId);
  const geo = await db.prepare('SELECT subdivisions FROM sl_geography WHERE id = ?1').bind(input.stateId).first<Row>();
  const known = parse<Row[]>(geo?.subdivisions, []).some((d) => d.id === input.subdivisionId);
  if (!coverage || !known || (!coverage.wholeState && !(coverage.subdivisionIds ?? []).includes(input.subdivisionId)))
    fail('Outside service coverage.');
  const name = typeof input.customerName === 'string' ? input.customerName.trim() : '';
  if (input.consent !== true || name.length < 1 || name.length > 80 || !/^601[0-9]{8,9}$/.test(input.customerPhone ?? ''))
    fail('Customer name, mobile and consent are required.');
  const email = input.customerEmail ?? '';
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Invalid email.');

  const id = crypto.randomUUID();
  const providerSnapshot = { name: profile.name, whatsapp: profile.showWhatsapp ? profile.whatsapp : '' };
  const amount = expected === 'event' ? null : estimateCents(svc, start, end);
  try {
    await run(db, [
      guard(db, 'not_enabled', 'NOT EXISTS (SELECT 1 FROM sl_booking_settings WHERE user_id = ?1 AND enabled = 1)', providerId),
      ...expireStatements(db, providerId, now),
      ...(expected === 'event' ? [] : [overlapGuard(db, providerId, start, end + s!.buffer_minutes * MINUTE)]),
      db
        .prepare(
          `INSERT INTO sl_bookings(id, provider_id, request_id, request_fingerprint, customer_token_hash, mode, starts_at, ends_at,
             service_snapshot, provider_snapshot, customer_name, customer_phone, customer_email, state_id, subdivision_id, note,
             event_request, requested_date, amount_due_cents, source, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)`,
        )
        .bind(
          id, providerId, input.requestId, fingerprint, tokenHash, expected, start, end, json(svc), json(providerSnapshot),
          name, input.customerPhone, email, input.stateId, input.subdivisionId, input.note ?? '',
          event ? json(event) : null, requestedDate, amount, source, now,
        ),
      db.prepare("INSERT INTO sl_booking_events(booking_id, action, occurred_at) VALUES (?1, 'Request received', ?2)").bind(id, now),
    ]);
  } catch (error) {
    // Two submissions with the same request id raced: replay the idempotency check.
    if (error instanceof Error && /UNIQUE constraint failed: sl_bookings\.provider_id, sl_bookings\.request_id/.test(`${error.message} ${error.cause ?? ''}`))
      return createRequest(db, input, tokenHash, fingerprint, now, source);
    throw error;
  }
  return id;
}

async function customerAction(db: D1Database, id: unknown, tokenHash: unknown, action: unknown, now: number) {
  if (typeof id !== 'string' || typeof tokenHash !== 'string' || !hex64.test(tokenHash)) fail('Booking unavailable.');
  const b = await db.prepare('SELECT provider_id FROM sl_bookings WHERE id = ?1 AND customer_token_hash = ?2').bind(id, tokenHash).first<Row>();
  if (!b) fail('Booking unavailable.');
  const providerId = b!.provider_id as string;
  const mine = 'id = ?1 AND customer_token_hash = ?2';
  const log = db
    .prepare('INSERT INTO sl_booking_events(booking_id, action, occurred_at) VALUES (?1, ?2, ?3)')
    .bind(id, `Customer action (unverified): ${action}`, now);
  if (action === 'claim')
    return void (await run(db, [
      ...expireStatements(db, providerId, now),
      guard(db, 'no_payment_window', `NOT EXISTS (SELECT 1 FROM sl_bookings WHERE ${mine} AND status = 'accepted')`, id, tokenHash),
      db.prepare(`UPDATE sl_bookings SET payment_status = 'claimed' WHERE ${mine}`).bind(id, tokenHash),
      log,
    ]));
  if (action === 'cancel')
    return void (await run(db, [
      ...expireStatements(db, providerId, now),
      guard(
        db,
        'customer_cancel',
        `NOT EXISTS (SELECT 1 FROM sl_bookings WHERE ${mine} AND status IN ('requested', 'accepted') AND payment_status <> 'claimed')`,
        id,
        tokenHash,
      ),
      db.prepare(`UPDATE sl_bookings SET status = 'cancelled' WHERE ${mine}`).bind(id, tokenHash),
      db.prepare('DELETE FROM sl_capacity WHERE booking_id = ?1').bind(id),
      log,
    ]));
  fail('Invalid customer action.');
}

/** sl_private.owner_booking_action (PR #7). */
async function ownerAction(db: D1Database, ownerId: string, revision: number, id: unknown, action: unknown, accept: unknown, now: number) {
  if (typeof id !== 'string') fail('Booking unavailable.');
  const b = await db.prepare('SELECT * FROM sl_bookings WHERE id = ?1 AND provider_id = ?2').bind(id, ownerId).first<Row>();
  if (!b) fail('Booking unavailable.');
  const s = (await settingsFor(db, ownerId))!;
  const log = db
    .prepare('INSERT INTO sl_booking_events(booking_id, action, occurred_at) VALUES (?1, ?2, ?3)')
    .bind(id, `Provider action: ${action}`, now);
  const owned = 'id = ?1 AND provider_id = ?2';
  if (action === 'accept') {
    // Accepting takes on new work: refused once the membership is past its grace period.
    await assertCanTakeNewWork(db, ownerId, now);
    const p = accept;
    if (b!.status !== 'requested' || !isObject(p)) fail('Invalid acceptance or payment deadline.');
    const allowed = ['amountDueCents', 'totalPriceCents', 'paymentDeadline', 'agreedScope', 'start', 'end'];
    if (Object.keys(p as Row).some((k) => !allowed.includes(k)) || !isInt((p as Row).amountDueCents, 0, 99_999_999))
      fail('Invalid acceptance or payment deadline.');
    const a = p as Row;
    if ('totalPriceCents' in a && !isInt(a.totalPriceCents, 0, 99_999_999)) fail('The deposit must be between RM0 and the total price.');
    const amount = a.amountDueCents as number;
    const total = (a.totalPriceCents ?? amount) as number;
    if (total > 10_000_000 || amount > total) fail('The deposit must be between RM0 and the total price.');
    if ('agreedScope' in a && typeof a.agreedScope !== 'string') fail('Enter the agreed scope (up to 600 characters).');
    const scope = String(a.agreedScope ?? '').trim();
    if (scope.length > 600 || (b!.mode === 'event' && scope === '')) fail('Enter the agreed scope (up to 600 characters).');
    let start = b!.starts_at as number;
    let end = b!.ends_at as number;
    if (b!.mode === 'event') {
      start = parseTime(a.start);
      end = parseTime(a.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || local(start).date !== b!.requested_date || end <= start || end - start > DAY)
        fail('Set the final event times on the requested date, for up to 24 hours.');
    }
    let deadline: number | null = null;
    if (amount > 0) {
      deadline = parseTime(a.paymentDeadline);
      if (!Number.isFinite(deadline) || deadline <= now || deadline > start) fail('Invalid acceptance or payment deadline.');
    }
    if (!inSchedule(s, start, end, b!.mode, now)) fail('Outside working hours or notice.');
    const pay = parse<Row>(s.payment_details, emptyPayment);
    if (amount > 0 && !pay.qrPhoto && (!pay.bankName?.trim() || !pay.accountName?.trim() || !pay.accountNumber?.trim()))
      fail('Payment instructions are required.');
    const template = parse<Row>(s.invoice_template, {});
    const providerName = parse<Row>(b!.provider_snapshot, {}).name;
    const invoice = { ...template, businessName: template.businessName?.trim() || providerName || 'Provider', issuedAt: iso(now) };
    return acceptBooking(db, {
      ownerId, bookingId: id as string, revision, now, start, end, bufferMinutes: s.buffer_minutes,
      amountDueCents: amount, totalPriceCents: total, paymentDeadline: deadline, agreedScope: scope,
      invoiceSnapshot: json(invoice), paymentSnapshot: amount > 0 ? s.payment_details : null,
    });
  }
  if (action === 'verify') return verifyPayment(db, ownerId, id as string, revision, now);
  if (action === 'decline')
    return void (await run(db, [
      revisionGuard(db, ownerId, revision),
      guard(db, 'decline', `NOT EXISTS (SELECT 1 FROM sl_bookings WHERE ${owned} AND status = 'requested')`, id, ownerId),
      db.prepare(`UPDATE sl_bookings SET status = 'declined' WHERE ${owned}`).bind(id, ownerId),
      log,
    ]));
  if (action === 'cancel')
    return void (await run(db, [
      revisionGuard(db, ownerId, revision),
      ...expireStatements(db, ownerId, now),
      guard(db, 'closed', `NOT EXISTS (SELECT 1 FROM sl_bookings WHERE ${owned} AND status IN ('requested', 'accepted', 'confirmed'))`, id, ownerId),
      db
        .prepare(`UPDATE sl_bookings SET status = 'cancelled', refund_follow_up = (payment_status IN ('claimed', 'provider_verified')) WHERE ${owned}`)
        .bind(id, ownerId),
      db.prepare('DELETE FROM sl_capacity WHERE booking_id = ?1').bind(id),
      log,
    ]));
  if (action === 'complete')
    return void (await run(db, [
      revisionGuard(db, ownerId, revision),
      guard(db, 'complete', `NOT EXISTS (SELECT 1 FROM sl_bookings WHERE ${owned} AND status = 'confirmed' AND ends_at <= ?3)`, id, ownerId, now),
      db.prepare(`UPDATE sl_bookings SET status = 'completed' WHERE ${owned}`).bind(id, ownerId),
      db.prepare('DELETE FROM sl_capacity WHERE booking_id = ?1').bind(id),
      log,
    ]));
  fail('Invalid booking action.');
}

async function ownedMedia(db: D1Database, ref: unknown, ownerId: string, kind: string) {
  if (ref === '') return true;
  const m = typeof ref === 'string' ? mediaRef.exec(ref) : null;
  if (!m) return false;
  return !!(await db
    .prepare("SELECT 1 FROM sl_media_assets WHERE id = ?1 AND owner_id = ?2 AND kind = ?3 AND state = 'ready'")
    .bind(m[1], ownerId, kind)
    .first());
}

/** sl_private.owner_write (PR #7). */
async function ownerWrite(db: D1Database, ownerId: string, action: unknown, payload: unknown, revision: unknown, now: number) {
  await ensureSettings(db, ownerId);
  const s = (await settingsFor(db, ownerId))!;
  if (typeof revision !== 'number' || revision !== s.revision) fail('Bookings changed in another tab. Refresh before trying again.');
  if (!isObject(payload) || json(payload).length > 210000) fail('Invalid booking update.');
  const p = payload as Row;
  const rev = revision as number;
  if (action === 'settings') {
    const { invoice, ...rest } = p;
    const hasInvoice = 'invoice' in p && invoice !== null;
    if (!validBookingSettings(rest) || (hasInvoice && !validInvoiceShape(invoice))) fail('Invalid availability or payment settings.');
    if (!(await ownedMedia(db, rest.payment.qrPhoto, ownerId, 'qr'))) fail('Use your own uploaded payment QR.');
    if (hasInvoice && !(await ownedMedia(db, invoice.logo, ownerId, 'portrait'))) fail('Invalid availability or payment settings.');
    const ready = (ref: string, kind: string) =>
      ref === ''
        ? []
        : [
            guard(
              db,
              'media_upload',
              "NOT EXISTS (SELECT 1 FROM sl_media_assets WHERE ?1 = '/api/media/' || id || '.webp' AND owner_id = ?2 AND kind = ?3 AND state = 'ready')",
              ref,
              ownerId,
              kind,
            ),
          ];
    await run(db, [
      revisionGuard(db, ownerId, rev),
      // Re-check media inside the batch so a concurrent cleanup cannot remove a referenced picture.
      ...ready(rest.payment.qrPhoto, 'qr'),
      ...(hasInvoice ? ready(invoice.logo, 'portrait') : []),
      db
        .prepare(
          `UPDATE sl_booking_settings SET enabled = ?2, weekly = ?3, notice_minutes = ?4, buffer_minutes = ?5, service_modes = ?6,
             payment_details = ?7, invoice_template = COALESCE(?8, invoice_template), revision = revision + 1 WHERE user_id = ?1`,
        )
        .bind(
          ownerId, rest.enabled ? 1 : 0, json(rest.weekly), rest.noticeMinutes, rest.bufferMinutes, json(rest.modes),
          json(rest.payment), hasInvoice ? json(invoice) : null,
        ),
    ]);
  } else if (action === 'block') {
    const start = parseTime(p.start);
    const end = parseTime(p.end);
    await addBlock(db, ownerId, rev, start, end, typeof p.note === 'string' ? p.note : '', now);
  } else if (action === 'removeBlock') {
    await run(db, [
      revisionGuard(db, ownerId, rev),
      guard(db, 'block_unavailable', 'NOT EXISTS (SELECT 1 FROM sl_capacity WHERE id = ?1 AND provider_id = ?2 AND booking_id IS NULL)', p.id, ownerId),
      db.prepare('DELETE FROM sl_capacity WHERE id = ?1 AND provider_id = ?2 AND booking_id IS NULL').bind(p.id, ownerId),
      db.prepare('UPDATE sl_booking_settings SET revision = revision + 1 WHERE user_id = ?1').bind(ownerId),
    ]);
  } else if (action === 'manual') {
    await manualBooking(db, ownerId, p, now);
  } else if (action === 'action') {
    await ownerAction(db, ownerId, rev, p.id, p.action, p.accept, now);
  } else fail('Invalid owner action.');
  return workspace(db, ownerId, now);
}

/**
 * sl_private.owner_manual_booking: create the request as the provider, then accept it.
 * Postgres did both in one transaction. Here they are two batches; if the accept is
 * refused, the just-created booking is removed so no orphan request remains.
 */
async function manualBooking(db: D1Database, ownerId: string, p: Row, now: number) {
  // Checked before anything is written, so a lapsed provider leaves no request behind.
  await assertCanTakeNewWork(db, ownerId, now);
  const input = p.input as Row;
  const profile = await db.prepare('SELECT user_id FROM sl_public_profiles WHERE slug = ?1').bind(input?.slug).first<Row>();
  if (profile?.user_id !== ownerId) fail('Provider unavailable.');
  const used = await db.prepare('SELECT 1 FROM sl_bookings WHERE provider_id = ?1 AND request_id = ?2').bind(ownerId, input.requestId).first();
  if (used) fail('Request key already used.');
  const id = await createRequest(db, input, p.tokenHash, p.fingerprint, now, 'provider');
  try {
    const fresh = (await settingsFor(db, ownerId))!.revision;
    await ownerAction(db, ownerId, fresh, id, 'accept', p.accept, now);
  } catch (error) {
    await db.prepare("DELETE FROM sl_bookings WHERE id = ?1 AND provider_id = ?2 AND status = 'requested'").bind(id, ownerId).run();
    throw error;
  }
}

// ---------- rate limit and media ----------

/** The two sl_api_limit statements (prune, then count this hit), for use inside a batch. */
function limitStatements(db: D1Database, key: unknown, limit: unknown, seconds: unknown, now: number) {
  if (typeof key !== 'string' || !hex64.test(key) || !isInt(limit, 1, 1000) || !isInt(seconds, 1, 86400)) fail('Invalid rate window.');
  const bucket = Math.floor(now / 1000 / (seconds as number));
  return [
    db.prepare('DELETE FROM sl_api_limits WHERE rowid IN (SELECT rowid FROM sl_api_limits WHERE expires_at < ?1 LIMIT 1000)').bind(now),
    db
      .prepare(
        'INSERT INTO sl_api_limits(key, bucket, hits, expires_at) VALUES (?1, ?2, 1, ?3) ON CONFLICT(key, bucket) DO UPDATE SET hits = hits + 1 RETURNING hits',
      )
      .bind(key, bucket, now + (seconds as number) * 2000),
  ];
}
const withinLimit = (upsert: D1Result, limit: unknown) => (upsert.results[0] as Row).hits <= (limit as number);

async function apiLimit(db: D1Database, key: unknown, limit: unknown, seconds: unknown, now: number) {
  const [, upsert] = await db.batch(limitStatements(db, key, limit, seconds, now));
  return withinLimit(upsert, limit);
}

/**
 * D1 only: the public profile read and its rate-limit hit in ONE batch (one round trip).
 * Returns { allowed: false } over the limit, otherwise { allowed: true, data } with the
 * same data sl_public_profile / sl_public_profiles return.
 */
async function limitedRead(
  db: D1Database,
  args: Row,
  read: D1PreparedStatement,
  shape: (result: D1Result) => unknown,
  now: number,
) {
  const [, upsert, result] = await db.batch([...limitStatements(db, args.p_key, args.p_limit, args.p_seconds, now), read]);
  return withinLimit(upsert, args.p_limit) ? { allowed: true, data: shape(result) } : { allowed: false };
}

const mediaLimits: Record<string, number> = { portrait: 135000, qr: 135000, banner: 165000, gallery: 90000 };

async function mediaReserve(db: D1Database, id: unknown, owner: unknown, kind: unknown, bytes: unknown, now: number) {
  if (typeof id !== 'string' || typeof owner !== 'string' || typeof kind !== 'string' || !Object.hasOwn(mediaLimits, kind) || !isInt(bytes, 1, mediaLimits[kind]))
    fail('Invalid media size.');
  const key = `${owner}/${id}.webp`;
  await run(db, [
    guard(
      db,
      'media_quota',
      "(SELECT count(*) FROM sl_media_assets WHERE owner_id = ?1 AND state IN ('pending', 'ready')) >= 32 OR (SELECT coalesce(sum(bytes), 0) FROM sl_media_assets WHERE owner_id = ?1 AND state IN ('pending', 'ready')) + ?2 > 5000000",
      owner,
      bytes,
    ),
    db
      .prepare("INSERT INTO sl_media_assets(id, owner_id, kind, object_key, bytes, state, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6)")
      .bind(id, owner, kind, key, bytes, now),
  ]);
  return key;
}

async function mediaFinish(db: D1Database, id: unknown, owner: unknown, state: unknown) {
  if (state !== 'ready' && state !== 'failed') fail('Invalid media state.');
  const r = await db
    .prepare("UPDATE sl_media_assets SET state = ?3 WHERE id = ?1 AND owner_id = ?2 AND state = 'pending'")
    .bind(id, owner, state)
    .run();
  if (!r.meta.changes) fail('Media upload unavailable.');
  return null;
}

/** Gallery pictures plus every Portfolio project picture (sl_private.profile_pictures). */
export function profilePictures(p: Row): Row[] {
  const gallery = Array.isArray(p.gallery) ? p.gallery : [];
  const projects = Array.isArray(p.portfolio) ? p.portfolio : [];
  return [...gallery, ...projects.flatMap((project: Row) => (Array.isArray(project?.pictures) ? project.pictures : []))];
}

/** public.sl_media_access (PR #7). Returns the R2 key the caller may read, or null. */
async function mediaAccess(db: D1Database, id: unknown, owner: unknown, booking: unknown, tokenHash: unknown, now: number) {
  if (typeof id !== 'string') return null;
  const a = await db.prepare("SELECT * FROM sl_media_assets WHERE id = ?1 AND state = 'ready'").bind(id).first<Row>();
  if (!a) return null;
  if (owner && a.owner_id === owner) return a.object_key;
  const ref = `/api/media/${id}.webp`;
  if (a.kind !== 'qr') {
    const pub = await db.prepare('SELECT profile FROM sl_public_profiles WHERE user_id = ?1').bind(a.owner_id).first<Row>();
    const p = parse<Row>(pub?.profile, null as any);
    if (p && (p.photo === ref || p.banner === ref || profilePictures(p).some((g) => g?.src === ref))) return a.object_key;
  }
  if (typeof tokenHash !== 'string' || !hex64.test(tokenHash) || typeof booking !== 'string') return null;
  const b = await db.prepare('SELECT * FROM sl_bookings WHERE id = ?1 AND customer_token_hash = ?2').bind(booking, tokenHash).first<Row>();
  if (!b) return null;
  if (a.kind === 'portrait' && b.provider_id === a.owner_id && parse<Row>(b.invoice_snapshot, {}).logo === ref) return a.object_key;
  const live = ['confirmed', 'completed'].includes(b.status) || (b.status === 'accepted' && b.payment_deadline > now);
  if (a.kind === 'qr' && live && parse<Row>(b.payment_snapshot, {}).qrPhoto === ref) return a.object_key;
  return null;
}

/** public.sl_media_gc (PR #7): mark and return unreferenced uploads older than seven days. */
async function mediaGc(db: D1Database, owner: unknown, now: number) {
  const unreferenced = `
    NOT EXISTS (SELECT 1 FROM sl_workspaces w WHERE w.user_id = ?1 AND instr(w.draft, '/api/media/' || a.id || '.webp') > 0)
    AND NOT EXISTS (SELECT 1 FROM sl_public_profiles p WHERE p.user_id = ?1 AND instr(p.profile, '/api/media/' || a.id || '.webp') > 0)
    AND NOT EXISTS (SELECT 1 FROM sl_booking_settings s WHERE s.user_id = ?1 AND instr(s.payment_details || s.invoice_template, '/api/media/' || a.id || '.webp') > 0)
    AND NOT EXISTS (SELECT 1 FROM sl_bookings b WHERE b.provider_id = ?1 AND instr(coalesce(b.payment_snapshot, '') || coalesce(b.invoice_snapshot, ''), '/api/media/' || a.id || '.webp') > 0)`;
  const { results } = await db
    .prepare(
      `UPDATE sl_media_assets AS a SET state = 'deleting'
       WHERE a.owner_id = ?1 AND (a.state = 'deleting' OR a.created_at < ?2) AND ${unreferenced}
       RETURNING id, object_key`,
    )
    .bind(owner, now - 7 * DAY)
    .all<Row>();
  return results.map((r) => ({ id: r.id, key: r.object_key }));
}

// ---------- dispatcher ----------

export function d1Rpc(db: D1Database, clock: () => number = Date.now): D1Rpc {
  return async (name, args, owner) => {
    const now = clock();
    const me = () => owner?.id ?? fail('Sign in required.');
    try {
      switch (name) {
        case 'sl_api_limit':
          return await apiLimit(db, args.p_key, args.p_limit, args.p_seconds, now);
        case 'sl_booking_availability':
          return await availability(db, args.p_slug, now);
        case 'sl_booking_create_request':
          return await createRequest(db, args.p_input, args.p_token_hash, args.p_fingerprint, now);
        case 'sl_booking_customer_read':
          return await customerRead(db, args.p_id, args.p_token_hash, now);
        case 'sl_booking_customer_action':
          return await customerAction(db, args.p_id, args.p_token_hash, args.p_action, now);
        case 'sl_booking_workspace':
          return await workspace(db, me(), now);
        case 'sl_booking_write':
          return await ownerWrite(db, me(), args.p_action, args.p_payload, args.p_revision, now);
        case 'sl_media_reserve':
          return await mediaReserve(db, args.p_id, args.p_owner, args.p_kind, args.p_bytes, now);
        case 'sl_media_finish':
          return await mediaFinish(db, args.p_id, args.p_owner, args.p_state);
        case 'sl_media_access':
          return await mediaAccess(db, args.p_id, args.p_owner, args.p_booking, args.p_token_hash, now);
        case 'sl_media_gc':
          return await mediaGc(db, args.p_owner, now);
        case 'sl_profile_workspace':
          return await loadWorkspace(db, me());
        case 'sl_write_workspace':
          return await writeWorkspace(
            db,
            owner?.id ?? fail('Sign in before editing a profile.'),
            { draft: args.p_draft, snapshot: args.p_snapshot, revision: args.p_revision, action: args.p_action },
            now,
          );
        case 'sl_public_profile':
          return await publicProfile(db, args.p_slug);
        case 'sl_public_profiles':
          return await listPublic(db);
        case 'sl_public_profile_limited':
          if (typeof args.p_slug !== 'string') fail('Invalid profile link.');
          return await limitedRead(db, args, publicProfileStatement(db, args.p_slug), (r) => publicProfileRow(r.results[0] as Row | undefined), now);
        case 'sl_public_profiles_limited':
          return await limitedRead(db, args, listPublicStatement(db), (r) => listPublicRows(r.results as Row[]), now);
        case 'sl_membership':
          return await ownMembership(db, me(), now);
        case 'sl_admin_memberships':
          return await adminMemberships(db, me(), now);
        case 'sl_admin_membership_grant':
          return await grantMonths(
            db,
            me(),
            { userId: args.p_user_id, months: args.p_months, expectedPaidUntil: args.p_expected_paid_until },
            now,
          );
        case 'sl_media_deleted':
          await db.prepare("DELETE FROM sl_media_assets WHERE id = ?1 AND owner_id = ?2 AND state = 'deleting'").bind(args.p_id, args.p_owner).run();
          return null;
        default:
          fail('Unknown operation.');
      }
    } catch (error) {
      if (error instanceof SlotError) throw new RpcError(error.message);
      throw error;
    }
  };
}
