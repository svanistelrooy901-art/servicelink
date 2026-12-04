// PBKDF2 password hashing used by D1 sign-in (worker/password.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, passwordProblem, verifyPassword } from '../worker/password.ts';

test('hash format is pbkdf2-sha512 with 100,000 iterations, 16-byte salt and 32-byte output', async () => {
  const stored = await hashPassword('correct horse');
  const [algorithm, iterations, salt, hash] = stored.split('$');
  assert.equal(algorithm, 'pbkdf2-sha512');
  assert.equal(iterations, '100000');
  assert.equal(Buffer.from(salt, 'base64').length, 16);
  assert.equal(Buffer.from(hash, 'base64').length, 32);
  assert.notEqual(await hashPassword('correct horse'), stored, 'a fresh salt each time');
});

test('matches a known PBKDF2-HMAC-SHA-512 vector from node:crypto', async () => {
  const { pbkdf2Sync } = await import('node:crypto');
  const salt = new Uint8Array(16).fill(7);
  const expected = pbkdf2Sync('pässwörd-1', Buffer.from(salt), 100000, 32, 'sha512').toString('base64');
  assert.equal(await hashPassword('pässwörd-1', salt), `pbkdf2-sha512$100000$${Buffer.from(salt).toString('base64')}$${expected}`);
});

test('verify accepts the right password and refuses wrong, missing or malformed hashes', async () => {
  const stored = await hashPassword('right-password');
  assert.equal(await verifyPassword('right-password', stored), true);
  assert.equal(await verifyPassword('wrong-password', stored), false);
  assert.equal(await verifyPassword('right-password', stored.replace('100000', '1000')), false);
  assert.equal(await verifyPassword('right-password', null), false);
  assert.equal(await verifyPassword('right-password', ''), false);
  assert.equal(await verifyPassword('right-password', 'pbkdf2-sha512$100000$***$***'), false);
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
