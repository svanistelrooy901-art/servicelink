// Browser side of provider membership (D1 builds): the provider's own membership, the
// shared payment QR, and the admin list and grant. Local demo builds get a fixed,
// fictional trial; Supabase builds have no membership API (null).
import { usingD1, usingLocal } from './config';
import { getAccessToken } from './session';
import {
  membershipReference,
  membershipState,
  paymentOptions,
  type MembershipStatus,
  type PaymentOption,
} from './membershipRules';

export interface MembershipDates {
  status: MembershipStatus;
  blocked: boolean;
  trialEndsAt: string | null;
  paidUntil: string | null;
  accessUntil: string | null;
  graceEndsAt: string | null;
}
export interface MembershipPayment {
  bankName: string | null;
  accountName: string | null;
  accountNumber: string | null;
  /** Normalized Malaysian mobile (60…), or null when not configured. */
  whatsapp: string | null;
  /** True when the shared payment QR is configured (served by /api/membership/qr). */
  qr: boolean;
}
export interface MembershipInfo extends MembershipDates {
  hasPaidBefore: boolean;
  isAdmin: boolean;
  reference: string;
  options: PaymentOption[];
  payment: MembershipPayment;
}
export interface AdminMembershipRow extends MembershipDates {
  id: string;
  email: string;
  displayName: string;
  createdAt: string | null;
  reference: string;
  isAdmin: boolean;
  hasPaidBefore: boolean;
  lastGrant: {
    months: number;
    grantedAt: string | null;
    previousUntil: string | null;
    newUntil: string | null;
  } | null;
}

/** The server said 401 or 403: not signed in, or not allowed here. */
export class MembershipAccessError extends Error {}
/** The server said 409: the membership changed since it was loaded. */
export class MembershipChangedError extends Error {}

export const membershipAvailable = usingLocal || usingD1;

/** A fictional trial for the local demo; nothing is stored or sent. */
export function demoMembership(now = Date.now()): MembershipInfo {
  const state = membershipState({ emailVerifiedAt: now, paidUntil: null, now });
  const iso = (v: number | null) => (v === null ? null : new Date(v).toISOString());
  return {
    status: state.status,
    blocked: state.blocked,
    trialEndsAt: iso(state.trialEndsAt),
    paidUntil: null,
    accessUntil: iso(state.accessUntil),
    graceEndsAt: iso(state.graceEndsAt),
    hasPaidBefore: false,
    isAdmin: false,
    reference: membershipReference('00000000'),
    options: paymentOptions(false),
    payment: { bankName: null, accountName: null, accountNumber: null, whatsapp: null, qr: false },
  };
}

async function api<T>(path: string, body?: unknown, request: typeof fetch = fetch): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new MembershipAccessError('Sign in required.');
  const response = await request(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 || response.status === 403)
    throw new MembershipAccessError(result.error ?? 'ADMIN_REQUIRED');
  if (response.status === 409) throw new MembershipChangedError(result.error ?? '');
  if (!response.ok)
    throw new Error(result.error ?? 'Unable to complete this request. Refresh and try again.');
  return result as T;
}

/** The signed-in provider's membership; the demo's fictional trial; null on Supabase builds. */
export async function loadMembership(): Promise<MembershipInfo | null> {
  if (usingLocal) return demoMembership();
  if (!usingD1) return null;
  return api<MembershipInfo>('/api/membership');
}

/** Object URL of the shared payment QR, or null when none is configured. Revoke when done. */
export async function loadMembershipQr(request: typeof fetch = fetch): Promise<string | null> {
  if (!usingD1) return null;
  const token = await getAccessToken();
  if (!token) return null;
  const response = await request('/api/membership/qr', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) return null;
  return URL.createObjectURL(await response.blob());
}

export async function loadAdminMemberships(): Promise<AdminMembershipRow[]> {
  if (!usingD1) throw new MembershipAccessError('ADMIN_REQUIRED');
  return (await api<{ providers: AdminMembershipRow[] }>('/api/admin/memberships')).providers;
}

export async function grantMembershipMonths(
  userId: string,
  months: 3 | 12,
  expectedPaidUntil: string | null,
): Promise<AdminMembershipRow> {
  return api<AdminMembershipRow>('/api/admin/memberships/grant', {
    userId,
    months,
    expectedPaidUntil,
  });
}

const ms = (value: string | null) => (value === null ? null : Date.parse(value));
/** API dates (ISO) back to the rules' millisecond state, for previews such as a grant. */
export function toRulesState(d: MembershipDates) {
  return {
    status: d.status,
    blocked: d.blocked,
    trialEndsAt: ms(d.trialEndsAt),
    paidUntil: ms(d.paidUntil),
    accessUntil: ms(d.accessUntil),
    graceEndsAt: ms(d.graceEndsAt),
  };
}

/** "49", "29.70", "99": the RM amount as written in the approved wording. */
export function ringgit(cents: number) {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}
