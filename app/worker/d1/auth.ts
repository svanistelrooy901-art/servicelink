// D1 provider sign-in: accounts, email confirmation, password login, reset and sessions.
// Raw tokens are 32 random bytes as hex (same shape as booking tokens); only their
// SHA-256 is stored. Every function takes `now` so tests can drive the clock.
import { sha256, tokenPattern } from '../booking.ts';
import { hashPassword, needsRehash, verifyPassword } from '../password.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const SESSION_TTL = 30 * DAY;
export const VERIFY_TTL = 24 * HOUR;
export const RESET_TTL = HOUR;
/** A password change needs a session this fresh (a recovery link or a recent sign-in). */
export const PASSWORD_CHANGE_WINDOW = 15 * MINUTE;
const CLEANUP_CHUNK = 200;

type Row = Record<string, any>;
export interface SessionGrant {
  token: string;
  expiresAt: string;
  user: { id: string; email: string };
}
export interface SessionUser {
  id: string;
  email: string;
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
}

/** Lower-cased, trimmed address, or null when it is not a plausible email. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function sessionInsert(db: D1Database, userId: string, tokenHash: string, now: number) {
  return db
    .prepare('INSERT INTO sl_sessions(token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(tokenHash, userId, now, now + SESSION_TTL);
}

async function grant(db: D1Database, userId: string, now: number, extra: D1PreparedStatement[] = []): Promise<SessionGrant> {
  const token = newToken();
  await db.batch([...extra, sessionInsert(db, userId, await sha256(token), now)]);
  const user = (await db.prepare('SELECT id, email FROM sl_users WHERE id = ?1').bind(userId).first<Row>())!;
  return { token, expiresAt: new Date(now + SESSION_TTL).toISOString(), user: { id: user.id, email: user.email } };
}

/**
 * Signup. Returns a raw verify token to email, or null when nothing should be sent
 * (the address is already confirmed). No password is kept from signup: confirming the
 * email only proves the address, and the owner then sets a password on the fresh session.
 */
export async function signup(db: D1Database, email: string, now: number): Promise<string | null> {
  const token = newToken();
  const [, issued] = await db.batch([
    db
      .prepare('INSERT INTO sl_users(id, email, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(email) DO NOTHING')
      .bind(crypto.randomUUID(), email, now),
    db
      .prepare(
        `INSERT INTO sl_auth_tokens(token_hash, user_id, purpose, expires_at, created_at)
         SELECT ?1, id, 'verify', ?2, ?3 FROM sl_users WHERE email = ?4 AND email_verified_at IS NULL
         RETURNING user_id`,
      )
      .bind(await sha256(token), now + VERIFY_TTL, now, email),
  ]);
  return issued.results.length ? token : null;
}

/** Consume a token of one purpose. Returns its row only if it existed and had not expired. */
async function consume(db: D1Database, token: unknown, purpose: 'verify' | 'reset', now: number) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) return null;
  const row = await db
    .prepare('DELETE FROM sl_auth_tokens WHERE token_hash = ?1 AND purpose = ?2 RETURNING user_id, expires_at')
    .bind(await sha256(token), purpose)
    .first<Row>();
  return row && row.expires_at > now ? row : null;
}

/**
 * Confirm the email from a signup link and sign in. Sets no password: the account has
 * none until its owner sets one on this fresh session, and any hash an unconfirmed
 * account somehow holds is cleared so it cannot be used.
 */
export async function verifyEmail(db: D1Database, token: unknown, now: number): Promise<SessionGrant | null> {
  const row = await consume(db, token, 'verify', now);
  if (!row) return null;
  return grant(db, row.user_id, now, [
    db
      .prepare(
        `UPDATE sl_users SET
           password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
           email_verified_at = coalesce(email_verified_at, ?2)
         WHERE id = ?1`,
      )
      .bind(row.user_id, now),
    db.prepare("DELETE FROM sl_auth_tokens WHERE user_id = ?1 AND purpose = 'verify'").bind(row.user_id),
  ]);
}

/**
 * Password login. Null for unknown, unconfirmed or wrong; all of those derive one hash.
 * A good sign-in on a hash with older settings derives once more to rewrite it, in the
 * same batch as the session. The rewrite only lands if the stored hash is still the one
 * just checked, so a password change made meanwhile is never overwritten.
 */
export async function login(db: D1Database, email: string, password: string, now: number): Promise<SessionGrant | null> {
  const user = await db
    .prepare('SELECT id, password_hash, email_verified_at FROM sl_users WHERE email = ?1')
    .bind(email)
    .first<Row>();
  const ok = await verifyPassword(password, user?.password_hash);
  if (!ok || !user || user.email_verified_at === null) return null;
  const extra = needsRehash(user.password_hash)
    ? [
        db
          .prepare('UPDATE sl_users SET password_hash = ?1 WHERE id = ?2 AND password_hash = ?3')
          .bind(await hashPassword(password), user.id, user.password_hash),
      ]
    : [];
  return grant(db, user.id, now, extra);
}

/**
 * Forgot password. Returns a raw reset token for any confirmed account, including one
 * that has no password yet (the link proves the owner holds the address).
 */
export async function startReset(db: D1Database, email: string, now: number): Promise<string | null> {
  const token = newToken();
  const issued = await db
    .prepare(
      `INSERT INTO sl_auth_tokens(token_hash, user_id, purpose, expires_at, created_at)
       SELECT ?1, id, 'reset', ?2, ?3 FROM sl_users
       WHERE email = ?4 AND email_verified_at IS NOT NULL
       RETURNING user_id`,
    )
    .bind(await sha256(token), now + RESET_TTL, now, email)
    .all();
  return issued.results.length ? token : null;
}

/** Exchange a reset link for a fresh session (like Supabase's recovery code exchange). */
export async function recover(db: D1Database, token: unknown, now: number): Promise<SessionGrant | null> {
  const row = await consume(db, token, 'reset', now);
  return row ? grant(db, row.user_id, now) : null;
}

/** The signed-in, confirmed account behind a raw session token, or null. */
export async function sessionUser(db: D1Database, token: unknown, now: number): Promise<SessionUser | null> {
  if (typeof token !== 'string' || !tokenPattern.test(token)) return null;
  const tokenHash = await sha256(token);
  const row = await db
    .prepare(
      `SELECT u.id, u.email, s.created_at, s.expires_at FROM sl_sessions s JOIN sl_users u ON u.id = s.user_id
       WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.email_verified_at IS NOT NULL`,
    )
    .bind(tokenHash, now)
    .first<Row>();
  return row ? { id: row.id, email: row.email, tokenHash, createdAt: row.created_at, expiresAt: row.expires_at } : null;
}

export class PasswordChangeError extends Error {}

/**
 * Set a new (or first, after email confirmation) password from a fresh session. Keeps the current session, signs out every
 * other session and voids outstanding reset links, all in one batch.
 */
export async function changePassword(db: D1Database, session: SessionUser, password: string, now: number) {
  if (now - session.createdAt > PASSWORD_CHANGE_WINDOW) throw new PasswordChangeError('Sign in again to continue.');
  const hash = await hashPassword(password);
  const live = 'EXISTS (SELECT 1 FROM sl_sessions WHERE token_hash = ?2 AND user_id = ?1 AND expires_at > ?3)';
  const [updated] = await db.batch([
    db
      .prepare(`UPDATE sl_users SET password_hash = ?4, password_changed_at = ?3 WHERE id = ?1 AND ${live} RETURNING id`)
      .bind(session.id, session.tokenHash, now, hash),
    db.prepare(`DELETE FROM sl_sessions WHERE user_id = ?1 AND token_hash <> ?2 AND ${live}`).bind(session.id, session.tokenHash, now),
    db.prepare(`DELETE FROM sl_auth_tokens WHERE user_id = ?1 AND purpose = 'reset' AND ${live}`).bind(session.id, session.tokenHash, now),
  ]);
  if (!updated.results.length) throw new PasswordChangeError('Sign in again to continue.');
}

export async function logout(db: D1Database, token: unknown) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) return;
  await db.prepare('DELETE FROM sl_sessions WHERE token_hash = ?1').bind(await sha256(token)).run();
}

/** Remove expired sessions and email tokens in small chunks (like sl_api_limit). */
export async function cleanup(db: D1Database, now: number) {
  await db.batch([
    db
      .prepare('DELETE FROM sl_sessions WHERE rowid IN (SELECT rowid FROM sl_sessions WHERE expires_at <= ?1 LIMIT ?2)')
      .bind(now, CLEANUP_CHUNK),
    db
      .prepare('DELETE FROM sl_auth_tokens WHERE rowid IN (SELECT rowid FROM sl_auth_tokens WHERE expires_at <= ?1 LIMIT ?2)')
      .bind(now, CLEANUP_CHUNK),
  ]);
}
