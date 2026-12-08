// PBKDF2 password hashing used by D1 sign-in (worker/password.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../worker/password.ts';
import { pbkdf2Sync } from 'node:crypto';

/** A stored hash built with node:crypto, independent of the code under test. */
function nodeHash(password: string, iterations: number, algorithm = 'pbkdf2-sha512', digest = 'sha512') {
  const salt = Buffer.alloc(16, 9);
  const hash = pbkdf2Sync(password, salt, iterations, 32, digest).toString('base64');
  return `${algorithm}$${iterations}$${salt.toString('base64')}$${hash}`;
}

test('hash format is pbkdf2-sha512 with 20,000 iterations, 16-byte salt and 32-byte output', async () => {
  const stored = await hashPassword('correct horse');
  const [algorithm, iterations, salt, hash] = stored.split('$');
  assert.equal(algorithm, 'pbkdf2-sha512');
  assert.equal(iterations, '20000');
  assert.equal(Buffer.from(salt, 'base64').length, 16);
  assert.equal(Buffer.from(hash, 'base64').length, 32);
  assert.notEqual(await hashPassword('correct horse'), stored, 'a fresh salt each time');
});

test('matches a known 20,000-iteration PBKDF2-HMAC-SHA-512 vector from node:crypto', async () => {
  const salt = new Uint8Array(16).fill(7);
  const expected = pbkdf2Sync('pässwörd-1', Buffer.from(salt), 20000, 32, 'sha512').toString('base64');
  assert.equal(await hashPassword('pässwörd-1', salt), `pbkdf2-sha512$20000$${Buffer.from(salt).toString('base64')}$${expected}`);
});

test('a legacy 100,000-iteration hash still verifies', async () => {
  const legacy = nodeHash('legacy-pässwörd', 100000);
  assert.equal(await verifyPassword('legacy-pässwörd', legacy), true);
  assert.equal(await verifyPassword('legacy-wrong', legacy), false);
  assert.equal(await verifyPassword('current-pässwörd', nodeHash('current-pässwörd', 20000)), true);
});

test('only the current and legacy parameter sets are accepted', async () => {
  for (const [iterations, algorithm, digest] of [
    [1000, 'pbkdf2-sha512', 'sha512'],
    [999999, 'pbkdf2-sha512', 'sha512'],
    [20000, 'pbkdf2-sha256', 'sha256'],
    [100000, 'pbkdf2-sha256', 'sha256'],
  ] as const) {
    const stored = nodeHash('allow-list-pw', iterations, algorithm, digest);
    assert.equal(await verifyPassword('allow-list-pw', stored), false, `${algorithm}/${iterations} refused`);
    assert.equal(needsRehash(stored), false, `${algorithm}/${iterations} is not rehashed either`);
  }
  // Same digits written differently are not the accepted values.
  assert.equal(await verifyPassword('allow-list-pw', nodeHash('allow-list-pw', 20000).replace('$20000$', '$020000$')), false);
});

test('needsRehash: true for a legacy 100,000 hash, false for current, missing or malformed', async () => {
  assert.equal(needsRehash(nodeHash('rehash-pw', 100000)), true);
  assert.equal(needsRehash(nodeHash('rehash-pw', 20000)), false);
  assert.equal(needsRehash(await hashPassword('rehash-pw')), false);
  assert.equal(needsRehash(null), false);
  assert.equal(needsRehash(''), false);
  assert.equal(needsRehash('pbkdf2-sha512$100000$***$***'), false);
});

test('the dummy hash for unknown emails is never accepted and costs one derivation at current settings', async () => {
  const subtle = crypto.subtle;
  const original = subtle.deriveBits.bind(subtle);
  const seen: number[] = [];
  (subtle as any).deriveBits = (algorithm: Pbkdf2Params, ...rest: any[]) => {
    seen.push(algorithm.iterations);
    return (original as any)(algorithm, ...rest);
  };
  try {
    const zero = `pbkdf2-sha512$20000$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`;
    assert.equal(await verifyPassword('anything', null), false);
    assert.equal(await verifyPassword('anything', zero.replace('20000', '1000')), false);
    assert.deepEqual(seen, [20000, 20000]);
  } finally {
    (subtle as any).deriveBits = original;
  }
});

test('verify accepts the right password and refuses wrong, missing or malformed hashes', async () => {
  const stored = await hashPassword('right-password');
  assert.equal(await verifyPassword('right-password', stored), true);
  assert.equal(await verifyPassword('wrong-password', stored), false);
  assert.equal(await verifyPassword('right-password', stored.replace('$20000$', '$1000$')), false);
  assert.equal(await verifyPassword('right-password', null), false);
  assert.equal(await verifyPassword('right-password', ''), false);
  assert.equal(await verifyPassword('right-password', 'pbkdf2-sha512$20000$***$***'), false);
  const [a, i, s, h] = stored.split('$');
  const flipped = Buffer.from(h, 'base64');
  flipped[31] ^= 1;
  assert.equal(await verifyPassword('right-password', [a, i, s, flipped.toString('base64')].join('$')), false);
  assert.equal(await verifyPassword('right-password', [a, i, s, h.slice(0, 20)].join('$')), false);
});

test('length rules: at least 8 characters, at most 256 bytes', () => {
  assert.equal(passwordProblem('1234567'), 'Use at least 8 characters.');
  assert.equal(passwordProblem(12345678), 'Use at least 8 characters.');
  assert.equal(passwordProblem(undefined), 'Use at least 8 characters.');
  assert.equal(passwordProblem('12345678'), null);
  assert.equal(passwordProblem('a'.repeat(256)), null);
  assert.match(passwordProblem('a'.repeat(257))!, /Unable to save your password/);
  assert.match(passwordProblem('é'.repeat(129))!, /Unable to save your password/, '258 UTF-8 bytes');
});
