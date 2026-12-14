// Provider membership rules (handover section 3). Pure functions only: this file is
// compiled into the Worker as well as the browser app, so it must never reach i18n,
// storage or the DOM. All times are milliseconds since the Unix epoch.
import { normalizeMalaysiaWhatsapp } from './whatsappNumber.ts';

const DAY = 86_400_000;
const MYT = 8 * 3_600_000; // Asia/Kuala_Lumpur has no daylight saving.

export const TRIAL_DAYS = 45;
export const GRACE_DAYS = 7;
export const FIRST_YEAR_CENTS = 4900;
export const QUARTER_CENTS = 2970;
export const YEAR_CENTS = 9900;
export const GRANT_MONTHS = [3, 12] as const;
export type GrantMonths = (typeof GRANT_MONTHS)[number];

/**
 * 'unverified': the email is not confirmed yet, so no trial is running and nothing was
 * paid. Treated as blocked (such an account cannot sign in on D1 anyway).
 */
export type MembershipStatus = 'unverified' | 'trial' | 'active' | 'grace' | 'expired';

export interface MembershipInput {
  emailVerifiedAt: number | null;
  /** MAX(new_until) of the provider's grants, or null when they have never paid. */
  paidUntil: number | null;
  now: number;
}

export interface MembershipState {
  status: MembershipStatus;
  trialEndsAt: number | null;
  paidUntil: number | null;
  /** The later of the trial end and the paid-until; null when neither exists. */
  accessUntil: number | null;
  /** accessUntil + 7 days. New work is refused after this instant. */
  graceEndsAt: number | null;
  blocked: boolean;
}

export function membershipState({
  emailVerifiedAt,
  paidUntil,
  now,
}: MembershipInput): MembershipState {
  const trialEndsAt = emailVerifiedAt === null ? null : emailVerifiedAt + TRIAL_DAYS * DAY;
  const ends = [trialEndsAt, paidUntil].filter((v): v is number => v !== null);
  if (!ends.length)
    return {
      status: 'unverified',
      trialEndsAt: null,
      paidUntil: null,
      accessUntil: null,
      graceEndsAt: null,
      blocked: true,
    };
  const accessUntil = Math.max(...ends);
  const graceEndsAt = accessUntil + GRACE_DAYS * DAY;
  const paidAccess = paidUntil !== null && (trialEndsAt === null || paidUntil > trialEndsAt);
  // Boundaries are inclusive: access and grace still hold at exactly their end instant.
  const status: MembershipStatus =
    now <= accessUntil
      ? paidAccess
        ? 'active'
        : 'trial'
      : now <= graceEndsAt
        ? 'grace'
        : 'expired';
  return {
    status,
    trialEndsAt,
    paidUntil,
    accessUntil,
    graceEndsAt,
    blocked: status === 'expired',
  };
}

/**
 * Add calendar months in Malaysia time, keeping the time of day. A day that does not
 * exist in the target month is clamped to its last day (31 Jan + 3 months = 30 Apr,
 * 29 Feb 2028 + 12 months = 28 Feb 2029).
 */
export function addCalendarMonths(ms: number, months: number): number {
  const local = new Date(ms + MYT);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(local.getUTCDate(), lastDay);
  const timeOfDay = ms + MYT - Date.UTC(year, local.getUTCMonth(), local.getUTCDate());
  return Date.UTC(year, month, day) + timeOfDay - MYT;
}

export interface GrantResult {
  /** The instant the new months are counted from. */
  base: number;
  /** Access end just before the grant (the base when there was none). */
  previousUntil: number;
  /** The new paid-until. */
  newUntil: number;
}

/**
 * Grant `months` on top of a state. While access or the grace window is still running,
 * the months extend the current access end, so a payment processed during grace loses
 * no time. After grace (or with no access at all) they count from `now`.
 */
export function grantMembership(
  state: MembershipState,
  months: GrantMonths,
  now: number,
): GrantResult {
  if (!GRANT_MONTHS.includes(months)) throw new Error('Grant 3 or 12 months.');
  const extend =
    state.accessUntil !== null && state.graceEndsAt !== null && now <= state.graceEndsAt;
  const base = extend ? state.accessUntil! : now;
  return {
    base,
    previousUntil: state.accessUntil ?? base,
    newUntil: addCalendarMonths(base, months),
  };
}

export interface PaymentOption {
  kind: 'first-year' | 'quarter' | 'year';
  months: GrantMonths;
  cents: number;
}

/** Never paid: the one-time first year. Paid before: quarterly or yearly renewal. */
export function paymentOptions(hasPaidBefore: boolean): PaymentOption[] {
  return hasPaidBefore
    ? [
        { kind: 'quarter', months: 3, cents: QUARTER_CENTS },
        { kind: 'year', months: 12, cents: YEAR_CENTS },
      ]
    : [{ kind: 'first-year', months: 12, cents: FIRST_YEAR_CENTS }];
}

/** Short code a provider quotes with a payment: "SLM-" + the first 8 hex digits of their id. */
export function membershipReference(userId: string): string {
  return `SLM-${userId
    .replace(/[^0-9a-f]/gi, '')
    .slice(0, 8)
    .toUpperCase()}`;
}

/** A wa.me link with a prefilled message, or null when the number is not a Malaysian mobile. */
export function whatsappMessageHref(
  phone: string | null | undefined,
  message: string,
): string | null {
  const number = typeof phone === 'string' ? normalizeMalaysiaWhatsapp(phone) : null;
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : null;
}
