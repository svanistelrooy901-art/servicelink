// Legacy 100,000-iteration password hashes are rewritten at 20,000 on the next good sign-in,
// in the same batch as the new session, and only if the stored hash is still the one checked.
// Real local D1, driven clock; no network.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { login } from '../worker/d1/auth.ts';
import { hashPassword, verifyPassword } from '../worker/password.ts';
import { localD1 } from './d1-helper.ts';

const T0 = Date.UTC(2026, 11, 9, 1, 0, 0);
const CHANGED_AT = T0 - 86_400_000;
let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
const email = () => `rehash${++n}@example.invalid`;

before(async () => {
  ({ db, dispose } = await localD1());
});
after(async () => dispose());

function legacyHash(password: string) {
  const salt = Buffer.alloc(16, 5);
  return `pbkdf2-sha512$100000$${salt.toString('base64')}$${pbkdf2Sync(password, salt, 100000, 32, 'sha512').toString('base64')}`;
}

async function seedLegacy(address: string, password: string) {
  const id = crypto.randomUUID();
  await db
    .prepare(
      'INSERT INTO sl_users(id, email, password_hash, email_verified_at, created_at, password_changed_at) VALUES (?1, ?2, ?3, ?4, ?4, ?5)',
    )
    .bind(id, address, legacyHash(password), T0 - 2 * 86_400_000, CHANGED_AT)
    .run();
  // Another device already signed in: a rehash must leave it alone.
  await db
    .prepare('INSERT INTO sl_sessions(token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(String(n).padStart(64, 'f'), id, T0 - 1000, T0 + 86_400_000)
    .run();
  return id;
}

const row = (id: string) =>
  db.prepare('SELECT password_hash, password_changed_at FROM sl_users WHERE id = ?1').bind(id).first<any>();
const sessions = async (id: string) =>
  (await db.prepare('SELECT token_hash FROM sl_sessions WHERE user_id = ?1').bind(id).all<any>()).results.map(
    (r) => r.token_hash,
  );

/** Count PBKDF2 derivations; `onCall(k)` runs before the k-th one (1-based). */
async function counting<T>(run: () => Promise<T>, onCall?: (k: number) => Promise<void>) {
  const subtle = crypto.subtle;
  const original = subtle.deriveBits.bind(subtle);
  let calls = 0;
  (subtle as any).deriveBits = async (...args: Parameters<SubtleCrypto['deriveBits']>) => {
    calls++;
    await onCall?.(calls);
    return original(...args);
  };
  try {
    const result = await run();
    return { result, calls };
  } finally {
    (subtle as any).deriveBits = original;
  }
}

test('legacy hash + right password: two derivations, hash rewritten at 20,000, still signs in', async () => {
  const e = email();
  const id = await seedLegacy(e, 'legacy-right-pw');
  const { result, calls } = await counting(() => login(db, e, 'legacy-right-pw', T0));
  assert.ok(result, 'signed in');
  assert.equal(calls, 2, 'one to verify, one to rehash');
  const after1 = await row(id);
  assert.match(after1.password_hash, /^pbkdf2-sha512\$20000\$/);
  assert.equal(await verifyPassword('legacy-right-pw', after1.password_hash), true);
  assert.equal(after1.password_changed_at, CHANGED_AT, 'password_changed_at untouched');
  assert.equal((await sessions(id)).length, 2, 'the other session survives, the new one is added');

  const again = await counting(() => login(db, e, 'legacy-right-pw', T0 + 1000));
  assert.ok(again.result, 'still signs in with the same password');
  assert.equal(again.calls, 1, 'no second rehash');
  assert.equal((await row(id)).password_hash, after1.password_hash);
});

test('legacy hash + wrong password: one derivation, hash unchanged, no session', async () => {
  const e = email();
  const id = await seedLegacy(e, 'legacy-only-pw');
  const before1 = await row(id);
  const { result, calls } = await counting(() => login(db, e, 'legacy-wrong-pw', T0));
  assert.equal(result, null);
  assert.equal(calls, 1);
  assert.deepEqual(await row(id), before1);
  assert.equal((await sessions(id)).length, 1);
});

test('the rewrite never overwrites a password changed meanwhile (compare-and-swap)', async () => {
  const e = email();
  const id = await seedLegacy(e, 'legacy-race-pw');
  const concurrent = await hashPassword('changed-elsewhere-pw');
  const { result, calls } = await counting(
    () => login(db, e, 'legacy-race-pw', T0),
    async (k) => {
      // Between the check and the rewrite, the owner sets a new password on another device.
      if (k === 2) await db.prepare('UPDATE sl_users SET password_hash = ?1 WHERE id = ?2').bind(concurrent, id).run();
    },
  );
  assert.equal(calls, 2);
  assert.ok(result, 'this sign-in was checked against the old password and still gets its session');
  assert.equal((await row(id)).password_hash, concurrent, 'the newer password stays');
  assert.equal(await login(db, e, 'changed-elsewhere-pw', T0 + 1000) !== null, true);
  assert.equal(await login(db, e, 'legacy-race-pw', T0 + 1000), null);
});
