// Gap test for app/worker/password.ts: verifyPassword must refuse a missing, malformed or
// unaccepted stored hash even if the derivation happened to equal the dummy hash (all-zero
// salt and output). The `&& parsed !== null` guard is the only thing stopping that; with a
// real PBKDF2 the collision never happens, so this stubs deriveBits to return zeros.
import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, verifyPassword } from '../worker/password.ts';

test('the dummy hash can never authenticate, even when the derivation matches it', async (t) => {
  const stored = await hashPassword('real-password');
  const proto = Object.getPrototypeOf(crypto.subtle) as SubtleCrypto;
  const original = proto.deriveBits;
  t.after(() => {
    proto.deriveBits = original;
  });
  proto.deriveBits = async (_algorithm: unknown, _key: unknown, length: number | null) =>
    new ArrayBuffer((length ?? 256) / 8);
  for (const bad of [
    null,
    undefined,
    '',
    'garbage',
    'pbkdf2-sha512$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    'pbkdf2-sha256$20000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    'pbkdf2-sha512$20000$!!notbase64!!$AAAA',
  ]) {
    assert.equal(await verifyPassword('anything', bad), false, `refused: ${String(bad).slice(0, 24)}`);
  }
  // Control: an accepted hash whose stored output is all zeros does match the stub, which
  // shows the refusals above come from the guard, not from the stub.
  const zeros = 'pbkdf2-sha512$20000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  assert.equal(await verifyPassword('anything', zeros), true);
  proto.deriveBits = original;
  assert.equal(await verifyPassword('real-password', stored), true);
});
