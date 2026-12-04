// D1 sign-in operations (worker/d1/auth.ts) on real local D1 with a driven clock.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  changePassword,
  cleanup,
  login,
  logout,
  normalizeEmail,
  recover,
  sessionUser,
  signup,
  startReset,
  verifyEmail,
} from '../worker/d1/auth.ts';
import { uuid } from '../worker/booking.ts';
import { localD1, seedUser } from './d1-helper.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
const email = () => `owner${++n}@example.invalid`;
const T0 = Date.UTC(2026, 11, 4, 2, 0, 0);

before(async () => {
  ({ db, dispose } = await localD1());
});
after(() => dispose?.());

test('normalizeEmail trims, lower-cases and refuses non-addresses', () => {
  assert.equal(normalizeEmail('  Ana@Example.COM '), 'ana@example.com');
  for (const bad of ['', 'no-at', 'a@b', 'a b@c.de', 7, null, `${'a'.repeat(250)}@x.my`]) assert.equal(normalizeEmail(bad), null);
});

test('signup → verify confirms the email and signs in with a uuid owner id, but sets no password', async () => {
  const e = email();
  const token = await signup(db, e, T0);
  assert.match(token!, /^[0-9a-f]{64}$/);
  const row = await db.prepare('SELECT * FROM sl_users WHERE email = ?1').bind(e).first<any>();
  assert.ok(uuid.test(row.id));
  assert.equal(row.password_hash, null, 'signup stores no password');
  assert.equal(row.email_verified_at, null);
  const stored = await db.prepare('SELECT token_hash FROM sl_auth_tokens WHERE user_id = ?1').bind(row.id).first<string>('token_hash');
  assert.notEqual(stored, token, 'only the hash is stored');

  const grant = await verifyEmail(db, token, T0 + MINUTE);
  assert.ok(grant);
  assert.deepEqual(grant.user, { id: row.id, email: e });
  assert.equal(grant.expiresAt, new Date(T0 + MINUTE + 30 * DAY).toISOString());
  const me = await sessionUser(db, grant.token, T0 + 2 * MINUTE);
  assert.equal(me?.id, row.id);
  const after = await db.prepare('SELECT password_hash, email_verified_at FROM sl_users WHERE id = ?1').bind(row.id).first<any>();
  assert.equal(after.password_hash, null, 'confirming sets no password');
  assert.equal(after.email_verified_at, T0 + MINUTE);
  assert.equal(await verifyEmail(db, token, T0 + 3 * MINUTE), null, 'single use');
});

test('after verify, login fails until a password is set on the fresh verify session; then login works', async () => {
  const e = email();
  const grant = (await verifyEmail(db, await signup(db, e, T0), T0 + MINUTE))!;
  for (const guess of ['', 'any-password', 'null']) assert.equal(await login(db, e, guess, T0 + 2 * MINUTE), null);
  const id = grant.user.id;
  const raw = 'b'.repeat(64);
  const { sha256 } = await import('../worker/booking.ts');
  await db.prepare('INSERT INTO sl_sessions VALUES (?1, ?2, ?3, ?4)').bind(await sha256(raw), id, T0, T0 + DAY).run();
  const me = (await sessionUser(db, grant.token, T0 + 15 * MINUTE + MINUTE))!;
  await changePassword(db, me, 'first-real-password', T0 + 15 * MINUTE + MINUTE);
  assert.ok(await sessionUser(db, grant.token, T0 + 17 * MINUTE), 'current session kept');
  assert.equal(await sessionUser(db, raw, T0 + 17 * MINUTE), null, 'other sessions revoked');
  assert.ok(await login(db, e, 'first-real-password', T0 + 17 * MINUTE));
});

test('a verify session older than 15 minutes cannot set the first password', async () => {
  const e = email();
  const grant = (await verifyEmail(db, await signup(db, e, T0), T0))!;
  const stale = (await sessionUser(db, grant.token, T0 + 15 * MINUTE + 1))!;
  await assert.rejects(changePassword(db, stale, 'too-late-password', T0 + 15 * MINUTE + 1), { message: 'Sign in again to continue.' });
  assert.equal(await db.prepare('SELECT password_hash FROM sl_users WHERE email = ?1').bind(e).first('password_hash'), null);
  assert.equal(await login(db, e, 'too-late-password', T0 + 16 * MINUTE), null);
});

test('a confirmed account that missed the set-password window recovers through forgot password', async () => {
  const e = email();
  const grant = (await verifyEmail(db, await signup(db, e, T0), T0))!;
  const late = T0 + 16 * MINUTE;
  const stale = (await sessionUser(db, grant.token, late))!;
  await assert.rejects(changePassword(db, stale, 'late-password', late), { message: 'Sign in again to continue.' });
  assert.equal(await login(db, e, 'late-password', late), null);
  const reset = await startReset(db, e, late);
  assert.match(reset!, /^[0-9a-f]{64}$/, 'a confirmed account without a password still gets a reset link');
  const recovered = (await recover(db, reset, late + MINUTE))!;
  await changePassword(db, (await sessionUser(db, recovered.token, late + MINUTE))!, 'recovered-password', late + MINUTE);
  assert.ok(await login(db, e, 'recovered-password', late + 2 * MINUTE));
});

test('a confirmed address gets no new signup token and keeps its password', async () => {
  const e = email();
  await seedUser(db, e, 'kept-password');
  assert.equal(await signup(db, e, T0), null);
  assert.equal(await login(db, e, 'attacker-password', T0), null);
  assert.ok(await login(db, e, 'kept-password', T0));
});

// Pre-account takeover: an attacker signs up with the victim's address and chooses a
// password. Whichever order the signups happen in and whichever link the victim clicks,
// the attacker's password never works on the victim's confirmed account.
for (const order of ['attacker first', 'victim first'] as const)
  for (const clicked of ['attacker', 'victim'] as const)
    test(`takeover: ${order}, victim clicks the ${clicked}'s link — the attacker's password never works`, async () => {
      const e = email();
      const tokens: Record<string, string | null> = {};
      const sequence = order === 'attacker first' ? ['attacker', 'victim'] : ['victim', 'attacker'];
      for (const [i, who] of sequence.entries()) tokens[who] = await signup(db, e, T0 + i * MINUTE);
      assert.ok(tokens.attacker && tokens.victim && tokens.attacker !== tokens.victim);
      const grant = (await verifyEmail(db, tokens[clicked], T0 + 2 * MINUTE))!;
      assert.ok(grant);
      for (const guess of ['attacker-password', 'victim-password'])
        assert.equal(await login(db, e, guess, T0 + 3 * MINUTE), null, 'no password exists after confirm');
      const other = clicked === 'attacker' ? tokens.victim : tokens.attacker;
      assert.equal(await verifyEmail(db, other, T0 + 3 * MINUTE), null, 'the other signup link no longer works');
      await changePassword(db, (await sessionUser(db, grant.token, T0 + 4 * MINUTE))!, 'victim-password', T0 + 4 * MINUTE);
      assert.equal(await login(db, e, 'attacker-password', T0 + 5 * MINUTE), null);
      assert.ok(await login(db, e, 'victim-password', T0 + 5 * MINUTE));
      assert.equal(await signup(db, e, T0 + 6 * MINUTE), null, 'a later signup issues nothing for the confirmed address');
    });

test('confirming clears a password hash an unconfirmed account somehow holds', async () => {
  const e = email();
  const { hashPassword } = await import('../worker/password.ts');
  await db
    .prepare('INSERT INTO sl_users(id, email, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(crypto.randomUUID(), e, await hashPassword('planted-password'), T0)
    .run();
  assert.ok(await verifyEmail(db, await signup(db, e, T0), T0));
  assert.equal(await login(db, e, 'planted-password', T0), null);
});

test('verify tokens expire after 24 hours; malformed tokens are refused', async () => {
  const e = email();
  const token = await signup(db, e, T0);
  assert.equal(await verifyEmail(db, token, T0 + DAY + 1), null);
  for (const bad of [undefined, '', 'x'.repeat(64), token!.toUpperCase(), 42]) assert.equal(await verifyEmail(db, bad, T0), null);
  const fresh = await signup(db, e, T0 + DAY);
  assert.ok(await verifyEmail(db, fresh, T0 + 2 * DAY - 1));
});

test('wrong password, unknown email and wrong purpose tokens are refused', async () => {
  const e = email();
  const id = await seedUser(db, e, 'right-password');
  assert.equal(await login(db, e, 'wrong-password', T0), null);
  assert.equal(await login(db, 'nobody@example.invalid', 'right-password', T0), null);
  const reset = await startReset(db, e, T0);
  assert.equal(await verifyEmail(db, reset, T0), null, 'a reset token cannot confirm signup');
  assert.ok(await recover(db, reset, T0), 'and it was not consumed by the wrong-purpose attempt');
  const signupToken = await signup(db, email(), T0);
  assert.equal(await recover(db, signupToken, T0), null, 'a signup token cannot recover');
  assert.ok(id);
});

test('reset: only confirmed accounts, 1 hour, single use; password change revokes other sessions and links', async () => {
  const e = email();
  await seedUser(db, e, 'old-password');
  const unconfirmed = email();
  await signup(db, unconfirmed, T0);
  assert.equal(await startReset(db, unconfirmed, T0), null);
  assert.equal(await startReset(db, 'missing@example.invalid', T0), null);

  const other = await login(db, e, 'old-password', T0);
  const expired = await startReset(db, e, T0);
  assert.equal(await recover(db, expired, T0 + HOUR + 1), null);
  const spare = await startReset(db, e, T0);
  const token = await startReset(db, e, T0);
  const grant = await recover(db, token, T0 + 10 * MINUTE);
  assert.ok(grant);
  assert.equal(await recover(db, token, T0 + 10 * MINUTE), null, 'single use');
  const me = (await sessionUser(db, grant.token, T0 + 11 * MINUTE))!;
  await changePassword(db, me, 'new-password', T0 + 12 * MINUTE);
  assert.equal(await sessionUser(db, other!.token, T0 + 12 * MINUTE), null, 'other sessions revoked');
  assert.ok(await sessionUser(db, grant.token, T0 + 12 * MINUTE), 'current session kept');
  assert.equal(await recover(db, spare, T0 + 12 * MINUTE), null, 'outstanding reset links voided');
  assert.equal(await login(db, e, 'old-password', T0 + 13 * MINUTE), null);
  assert.ok(await login(db, e, 'new-password', T0 + 13 * MINUTE));
});

test('password change needs a session under 15 minutes old', async () => {
  const e = email();
  await seedUser(db, e, 'stale-password');
  const grant = (await login(db, e, 'stale-password', T0))!;
  const me = (await sessionUser(db, grant.token, T0 + 15 * MINUTE + 1))!;
  await assert.rejects(changePassword(db, me, 'fresh-password', T0 + 15 * MINUTE + 1), { message: 'Sign in again to continue.' });
  assert.ok(await login(db, e, 'stale-password', T0 + 16 * MINUTE));
  const fresh = (await sessionUser(db, grant.token, T0 + 15 * MINUTE))!;
  await changePassword(db, fresh, 'fresh-password', T0 + 15 * MINUTE);
  assert.ok(await login(db, e, 'fresh-password', T0 + 16 * MINUTE));
});

test('password change refuses a session that was revoked after it was read', async () => {
  const e = email();
  await seedUser(db, e, 'race-password');
  const grant = (await login(db, e, 'race-password', T0))!;
  const me = (await sessionUser(db, grant.token, T0))!;
  const other = (await login(db, e, 'race-password', T0))!;
  await logout(db, grant.token);
  await assert.rejects(changePassword(db, me, 'race-password-2', T0 + MINUTE), { message: 'Sign in again to continue.' });
  assert.ok(await sessionUser(db, other.token, T0 + MINUTE), 'nothing else changed');
  assert.ok(await login(db, e, 'race-password', T0 + MINUTE));
});

test('sessions expire after 30 days, logout revokes, and cleanup removes expired rows', async () => {
  const e = email();
  const id = await seedUser(db, e, 'session-password');
  const grant = (await login(db, e, 'session-password', T0))!;
  assert.ok(await sessionUser(db, grant.token, T0 + 30 * DAY - 1));
  assert.equal(await sessionUser(db, grant.token, T0 + 30 * DAY), null);
  const second = (await login(db, e, 'session-password', T0))!;
  await logout(db, second.token);
  assert.equal(await sessionUser(db, second.token, T0), null);
  await logout(db, 'not-a-token');
  await startReset(db, e, T0);
  await cleanup(db, T0 + 31 * DAY);
  const left = await db
    .prepare('SELECT (SELECT count(*) FROM sl_sessions WHERE user_id = ?1) + (SELECT count(*) FROM sl_auth_tokens WHERE user_id = ?1) AS n')
    .bind(id)
    .first<number>('n');
  assert.equal(left, 0);
});

test('an unconfirmed account cannot use a session row', async () => {
  const e = email();
  await signup(db, e, T0);
  const id = await db.prepare('SELECT id FROM sl_users WHERE email = ?1').bind(e).first<string>('id');
  const raw = 'a'.repeat(64);
  const { sha256 } = await import('../worker/booking.ts');
  await db.prepare('INSERT INTO sl_sessions VALUES (?1, ?2, ?3, ?4)').bind(await sha256(raw), id, T0, T0 + DAY).run();
  assert.equal(await sessionUser(db, raw, T0), null);
});
