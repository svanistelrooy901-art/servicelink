// Provider membership on D1 (handover section 3): derived state, the "no new work while
// lapsed" check, and the admin list and grant. Nothing here stores a status; the rules
// live in src/lib/membershipRules.ts and run on fresh rows every call.
//
// Error messages are stable codes, not final wording: worker/index.ts maps each code to
// an HTTP status and the browser will translate them (approved copy comes later).
import {
  GRANT_MONTHS,
  grantMembership,
  membershipReference,
  membershipState,
  type GrantMonths,
  type MembershipState,
} from '../../src/lib/membershipRules.ts';
import { RpcError } from './rpc.ts';

/** A provider past their grace period tried to take on new work (accept, manual booking, publish). */
export const MEMBERSHIP_LAPSED = 'MEMBERSHIP_LAPSED';
/** The caller is signed in but is not an admin. */
export const ADMIN_REQUIRED = 'ADMIN_REQUIRED';
/** The target's paid-until changed since the admin loaded it (double submit or another tab). */
export const MEMBERSHIP_CHANGED = 'MEMBERSHIP_CHANGED';
/** The grant request is malformed. */
export const MEMBERSHIP_INVALID = 'MEMBERSHIP_INVALID';
/** No such provider account. */
export const MEMBERSHIP_NOT_FOUND = 'MEMBERSHIP_NOT_FOUND';
export const MEMBERSHIP_CODES = [
  MEMBERSHIP_LAPSED,
  ADMIN_REQUIRED,
  MEMBERSHIP_CHANGED,
  MEMBERSHIP_INVALID,
  MEMBERSHIP_NOT_FOUND,
];

export const ADMIN_LIST_LIMIT = 500;

type Row = Record<string, any>;
const fail = (message: string): never => {
  throw new RpcError(message);
};
const iso = (ms: number | null | undefined) =>
  ms === null || ms === undefined ? null : new Date(ms).toISOString();

export interface Membership {
  state: MembershipState;
  hasPaidBefore: boolean;
  isAdmin: boolean;
  reference: string;
}

const membershipColumns = `u.email_verified_at, u.is_admin,
  (SELECT max(new_until) FROM sl_membership_grants g WHERE g.user_id = u.id) AS paid_until,
  (SELECT count(*) FROM sl_membership_grants g WHERE g.user_id = u.id) AS grants`;

function fromRow(id: string, r: Row, now: number): Membership {
  return {
    state: membershipState({
      emailVerifiedAt: r.email_verified_at ?? null,
      paidUntil: r.paid_until ?? null,
      now,
    }),
    hasPaidBefore: r.grants > 0,
    isAdmin: r.is_admin === 1,
    reference: membershipReference(id),
  };
}

/** A provider's membership from fresh rows, or null when the account does not exist. */
export async function loadMembership(
  db: D1Database,
  userId: string,
  now: number,
): Promise<Membership | null> {
  const r = await db
    .prepare(`SELECT ${membershipColumns} FROM sl_users u WHERE u.id = ?1`)
    .bind(userId)
    .first<Row>();
  return r ? fromRow(userId, r, now) : null;
}

/**
 * Refuse new commitments once the grace period is over. Fails closed: an owner with no
 * account row is refused too. Managing existing bookings never calls this.
 */
/** True when the account is missing or past its grace period. */
export async function isBlocked(db: D1Database, userId: string, now: number) {
  const m = await loadMembership(db, userId, now);
  return !m || m.state.blocked;
}

export async function assertCanTakeNewWork(db: D1Database, userId: string, now: number) {
  if (await isBlocked(db, userId, now)) fail(MEMBERSHIP_LAPSED);
}

const stateJson = (s: MembershipState) => ({
  status: s.status,
  blocked: s.blocked,
  trialEndsAt: iso(s.trialEndsAt),
  paidUntil: iso(s.paidUntil),
  accessUntil: iso(s.accessUntil),
  graceEndsAt: iso(s.graceEndsAt),
});

/** The signed-in provider's own membership, in API shape (ISO times). */
export async function ownMembership(db: D1Database, userId: string, now: number) {
  const m = (await loadMembership(db, userId, now)) ?? fail(MEMBERSHIP_NOT_FOUND);
  return {
    ...stateJson(m.state),
    hasPaidBefore: m.hasPaidBefore,
    isAdmin: m.isAdmin,
    reference: m.reference,
  };
}

const isAdminStatement = (db: D1Database, adminId: string) =>
  db
    .prepare(
      'SELECT 1 AS ok FROM sl_users WHERE id = ?1 AND is_admin = 1 AND email_verified_at IS NOT NULL',
    )
    .bind(adminId);

async function requireAdmin(db: D1Database, adminId: string) {
  if (!(await isAdminStatement(db, adminId).first())) fail(ADMIN_REQUIRED);
}

const adminRowsSql = `
  SELECT u.id, u.email, u.created_at, ${membershipColumns},
    nullif(trim(json_extract(p.profile, '$.name')), '') AS public_name,
    nullif(trim(json_extract(w.draft, '$.name')), '') AS draft_name,
    l.months AS last_months, l.granted_at AS last_granted_at, l.previous_until AS last_previous_until,
    l.new_until AS last_new_until
  FROM sl_users u
  LEFT JOIN sl_public_profiles p ON p.user_id = u.id
  LEFT JOIN sl_workspaces w ON w.user_id = u.id
  LEFT JOIN sl_membership_grants l ON l.id = (
    SELECT id FROM sl_membership_grants g WHERE g.user_id = u.id ORDER BY g.new_until DESC, g.id DESC LIMIT 1)`;

function adminRow(r: Row, now: number) {
  const m = fromRow(r.id, r, now);
  return {
    id: r.id as string,
    email: r.email as string,
    // Public name, else the draft's name, else the sign-in email.
    displayName: (r.public_name ?? r.draft_name ?? r.email) as string,
    createdAt: iso(r.created_at),
    reference: m.reference,
    isAdmin: m.isAdmin,
    hasPaidBefore: m.hasPaidBefore,
    ...stateJson(m.state),
    lastGrant:
      r.last_granted_at === null || r.last_granted_at === undefined
        ? null
        : {
            months: r.last_months as number,
            grantedAt: iso(r.last_granted_at),
            previousUntil: iso(r.last_previous_until),
            newUntil: iso(r.last_new_until),
          },
  };
}

/** Admin list: newest accounts first, capped. The admin flag is read fresh in the same batch. */
export async function adminMemberships(db: D1Database, adminId: string, now: number) {
  const [admin, rows] = await db.batch([
    isAdminStatement(db, adminId),
    db.prepare(`${adminRowsSql} ORDER BY u.created_at DESC, u.id LIMIT ?1`).bind(ADMIN_LIST_LIMIT),
  ]);
  if (!admin.results.length) fail(ADMIN_REQUIRED);
  return {
    providers: (rows.results as Row[]).map((r) => adminRow(r, now)),
    limit: ADMIN_LIST_LIMIT,
  };
}

export interface GrantRequest {
  userId: unknown;
  months: unknown;
  /** The paid-until (ISO) the admin saw, or null for "never paid". Guards double submits. */
  expectedPaidUntil: unknown;
}

/**
 * Admin grants 3 or 12 months. The insert is one statement that re-checks, at write time,
 * that the caller is still an admin and that the target's paid-until and verification are
 * exactly what this grant was computed from; otherwise nothing is written.
 */
export async function grantMonths(db: D1Database, adminId: string, g: GrantRequest, now: number) {
  await requireAdmin(db, adminId);
  const expected =
    g.expectedPaidUntil === null
      ? null
      : typeof g.expectedPaidUntil === 'string'
        ? Date.parse(g.expectedPaidUntil)
        : NaN;
  if (
    typeof g.userId !== 'string' ||
    g.userId.length < 1 ||
    g.userId.length > 100 ||
    !GRANT_MONTHS.includes(g.months as GrantMonths) ||
    (expected !== null && !Number.isFinite(expected))
  )
    fail(MEMBERSHIP_INVALID);
  const userId = g.userId as string;
  const months = g.months as GrantMonths;
  const r = await db
    .prepare(`SELECT ${membershipColumns} FROM sl_users u WHERE u.id = ?1`)
    .bind(userId)
    .first<Row>();
  if (!r) fail(MEMBERSHIP_NOT_FOUND);
  const current = fromRow(userId, r!, now);
  if (current.state.paidUntil !== expected) fail(MEMBERSHIP_CHANGED);
  const grant = grantMembership(current.state, months, now);
  const inserted = await db
    .prepare(
      `INSERT INTO sl_membership_grants(user_id, admin_id, months, previous_until, new_until, granted_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE EXISTS (SELECT 1 FROM sl_users WHERE id = ?2 AND is_admin = 1 AND email_verified_at IS NOT NULL)
         AND EXISTS (SELECT 1 FROM sl_users WHERE id = ?1 AND email_verified_at IS ?7)
         AND coalesce((SELECT max(new_until) FROM sl_membership_grants WHERE user_id = ?1), -1) = coalesce(?8, -1)
       RETURNING id`,
    )
    .bind(
      userId,
      adminId,
      months,
      grant.previousUntil,
      grant.newUntil,
      now,
      r!.email_verified_at ?? null,
      expected,
    )
    .all();
  if (!inserted.results.length) {
    await requireAdmin(db, adminId);
    fail(MEMBERSHIP_CHANGED);
  }
  const row = await db.prepare(`${adminRowsSql} WHERE u.id = ?1`).bind(userId).first<Row>();
  return adminRow(row!, now);
}
