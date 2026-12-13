// Membership rules (handover section 3): trial, grace and block boundaries, the grant base
// date, calendar months in Malaysia time, prices, payment options, reference codes and
// WhatsApp links. Pure functions shared by the Worker and the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCalendarMonths,
  FIRST_YEAR_CENTS,
  GRACE_DAYS,
  grantMembership,
  membershipReference,
  membershipState,
  paymentOptions,
  QUARTER_CENTS,
  TRIAL_DAYS,
  whatsappMessageHref,
  YEAR_CENTS,
} from '../src/lib/membershipRules.ts';

const DAY = 86_400_000;
/** A Malaysia wall-clock instant (UTC+8). */
const myt = (iso: string) => Date.parse(`${iso}+08:00`);
const VERIFIED = myt('2027-01-10T09:30:00');
const TRIAL_END = VERIFIED + 45 * DAY;

test('constants match handover section 3', () => {
  assert.equal(TRIAL_DAYS, 45);
  assert.equal(GRACE_DAYS, 7);
  assert.equal(FIRST_YEAR_CENTS, 4900);
  assert.equal(QUARTER_CENTS, 2970);
  assert.equal(YEAR_CENTS, 9900);
});

test('trial boundaries: exactly 45 days is trial, +1 ms is grace; grace end is allowed, +1 ms blocked', () => {
  const at = (now: number) => membershipState({ emailVerifiedAt: VERIFIED, paidUntil: null, now });
  const start = at(VERIFIED);
  assert.equal(start.status, 'trial');
  assert.equal(start.trialEndsAt, TRIAL_END);
  assert.equal(start.accessUntil, TRIAL_END);
  assert.equal(start.graceEndsAt, TRIAL_END + 7 * DAY);
  assert.equal(start.paidUntil, null);
  assert.equal(start.blocked, false);

  assert.equal(at(TRIAL_END).status, 'trial');
  assert.equal(at(TRIAL_END + 1).status, 'grace');
  assert.equal(at(TRIAL_END + 1).blocked, false);
  assert.equal(at(TRIAL_END + 7 * DAY).status, 'grace');
  assert.equal(at(TRIAL_END + 7 * DAY).blocked, false);
  assert.equal(at(TRIAL_END + 7 * DAY + 1).status, 'expired');
  assert.equal(at(TRIAL_END + 7 * DAY + 1).blocked, true);
});

test('a paid-until later than the trial end is active, and its own grace follows it', () => {
  const paidUntil = TRIAL_END + 100 * DAY;
  const s = (now: number) => membershipState({ emailVerifiedAt: VERIFIED, paidUntil, now });
  assert.equal(s(VERIFIED + DAY).status, 'active', 'paid during the trial counts as active');
  assert.equal(s(TRIAL_END + 1).status, 'active');
  assert.equal(s(TRIAL_END + 1).accessUntil, paidUntil);
  assert.equal(s(paidUntil).status, 'active');
  assert.equal(s(paidUntil + 1).status, 'grace');
  assert.equal(s(paidUntil + 7 * DAY).blocked, false);
  assert.equal(s(paidUntil + 7 * DAY + 1).status, 'expired');
  assert.equal(s(paidUntil + 7 * DAY + 1).blocked, true);
});

test('a paid-until earlier than the trial end leaves the trial in charge', () => {
  const s = membershipState({
    emailVerifiedAt: VERIFIED,
    paidUntil: TRIAL_END - DAY,
    now: TRIAL_END - 2 * DAY,
  });
  assert.equal(s.status, 'trial');
  assert.equal(s.accessUntil, TRIAL_END);
});

test('unverified: no trial runs and the account is blocked until confirmed or paid', () => {
  const s = membershipState({ emailVerifiedAt: null, paidUntil: null, now: VERIFIED });
  assert.deepEqual(s, {
    status: 'unverified',
    trialEndsAt: null,
    paidUntil: null,
    accessUntil: null,
    graceEndsAt: null,
    blocked: true,
  });
  const paid = membershipState({ emailVerifiedAt: null, paidUntil: VERIFIED + DAY, now: VERIFIED });
  assert.equal(paid.status, 'active');
  assert.equal(paid.trialEndsAt, null);
  assert.equal(paid.blocked, false);
});

test('grant base: within access or grace extends the current access end; after grace counts from now', () => {
  const at = (now: number) => membershipState({ emailVerifiedAt: VERIFIED, paidUntil: null, now });
  // During the trial.
  const early = VERIFIED + 10 * DAY;
  assert.deepEqual(grantMembership(at(early), 12, early), {
    base: TRIAL_END,
    previousUntil: TRIAL_END,
    newUntil: addCalendarMonths(TRIAL_END, 12),
  });
  // Last instant of grace still extends from the old access end.
  const lastGrace = TRIAL_END + 7 * DAY;
  const g = grantMembership(at(lastGrace), 3, lastGrace);
  assert.equal(g.base, TRIAL_END);
  assert.equal(g.newUntil, addCalendarMonths(TRIAL_END, 3));
  // One ms after grace: from now.
  const late = lastGrace + 1;
  const h = grantMembership(at(late), 3, late);
  assert.equal(h.base, late);
  assert.equal(h.previousUntil, TRIAL_END);
  assert.equal(h.newUntil, addCalendarMonths(late, 3));
  assert.ok(h.newUntil > h.previousUntil);
  // Nothing running at all (unverified): from now.
  const none = grantMembership(
    membershipState({ emailVerifiedAt: null, paidUntil: null, now: late }),
    12,
    late,
  );
  assert.deepEqual(none, {
    base: late,
    previousUntil: late,
    newUntil: addCalendarMonths(late, 12),
  });
  // A granted state becomes active with the new paid-until.
  const after = membershipState({ emailVerifiedAt: VERIFIED, paidUntil: h.newUntil, now: late });
  assert.equal(after.status, 'active');
  assert.equal(after.blocked, false);
});

test('grant months must be 3 or 12', () => {
  const s = membershipState({ emailVerifiedAt: VERIFIED, paidUntil: null, now: VERIFIED });
  assert.throws(() => grantMembership(s, 1 as 3, VERIFIED));
  assert.throws(() => grantMembership(s, 6 as 3, VERIFIED));
});

test('calendar months in Malaysia time: month-end clamping, leap years, time of day kept', () => {
  assert.equal(addCalendarMonths(myt('2027-01-31T10:15:00'), 3), myt('2027-04-30T10:15:00'));
  assert.equal(
    addCalendarMonths(myt('2027-11-30T23:59:59.999'), 3),
    myt('2028-02-29T23:59:59.999'),
  );
  assert.equal(addCalendarMonths(myt('2027-11-30T08:00:00'), 3), myt('2028-02-29T08:00:00'));
  assert.equal(addCalendarMonths(myt('2028-02-29T12:00:00'), 12), myt('2029-02-28T12:00:00'));
  assert.equal(addCalendarMonths(myt('2027-03-15T00:00:00'), 12), myt('2028-03-15T00:00:00'));
  // Crosses the 29 Feb 2028 leap day: 12 months is 366 days here, not a fixed count.
  assert.equal(
    addCalendarMonths(myt('2027-06-01T09:00:00'), 12) - myt('2027-06-01T09:00:00'),
    366 * DAY,
  );
  assert.equal(
    addCalendarMonths(myt('2028-06-01T09:00:00'), 12) - myt('2028-06-01T09:00:00'),
    365 * DAY,
  );
  // Early-morning Malaysia time is the previous UTC day: the Malaysian date decides.
  assert.equal(addCalendarMonths(myt('2027-01-31T03:00:00'), 3), myt('2027-04-30T03:00:00'));
  assert.equal(addCalendarMonths(myt('2027-10-31T12:00:00'), 3), myt('2028-01-31T12:00:00'));
});

test('payment options: never paid → RM49 for 12 months; paid before → RM29.70/3 months or RM99/12 months', () => {
  assert.deepEqual(paymentOptions(false), [{ kind: 'first-year', months: 12, cents: 4900 }]);
  assert.deepEqual(paymentOptions(true), [
    { kind: 'quarter', months: 3, cents: 2970 },
    { kind: 'year', months: 12, cents: 9900 },
  ]);
});

test('reference code: SLM- plus the first 8 hex digits of the id, upper case, deterministic', () => {
  const id = '3f2a9c1e-7b4d-4e5f-8a6b-1c2d3e4f5a6b';
  assert.equal(membershipReference(id), 'SLM-3F2A9C1E');
  assert.equal(membershipReference(id), membershipReference(id));
  assert.match(membershipReference(crypto.randomUUID()), /^SLM-[0-9A-F]{8}$/);
  assert.equal(membershipReference('ab-cd-12-34-ef-56'), 'SLM-ABCD1234');
});

test('WhatsApp link: normalized Malaysian mobile, message fully encoded; null for a bad or missing number', () => {
  const message = 'Hi Mamu, payment for SLM-3F2A9C1E: RM49 & 12 months? #1 / ok';
  const expected = `https://wa.me/60123456789?text=${encodeURIComponent(message)}`;
  assert.equal(whatsappMessageHref('012-345 6789', message), expected);
  assert.equal(whatsappMessageHref('+60 12-345 6789', message), expected);
  assert.equal(whatsappMessageHref('60123456789', message), expected);
  assert.ok(
    !expected.slice(expected.indexOf('?text=') + 6).match(/[ &#?/:]/),
    'no raw separators in text',
  );
  assert.equal(
    new URL(expected).searchParams.get('text'),
    message,
    'the message round-trips through the URL',
  );
  for (const bad of [
    '',
    '   ',
    '+44 20 7946 0000',
    '03-1234 5678',
    'call me',
    '0123',
    null,
    undefined,
  ])
    assert.equal(whatsappMessageHref(bad, message), null, String(bad));
});
