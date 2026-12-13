// Password hashing for D1 sign-in. Hand-written on Web Crypto (no library):
// PBKDF2-HMAC-SHA-512, 20,000 iterations, 16-byte salt, 32-byte output, stored as
// `pbkdf2-sha512$20000$<salt b64>$<hash b64>`. Hashes from before the switch use
// 100,000 iterations; they still verify and are rewritten at the next good sign-in
// (see needsRehash). Any other parameter set is refused.
//
// 20,000 is a default, not an owner decision (chosen to fit the free Workers plan's
// CPU-time limit) - see "Defaults (not owner decisions)" in docs/STAGING_SETUP.md.
// Raise this before any real user's password is stored here.
const ALGORITHM = 'pbkdf2-sha512';
const ITERATIONS = 20_000;
const LEGACY_ITERATIONS = 100_000;
const ACCEPTED = new Set([`${ALGORITHM}$${ITERATIONS}`, `${ALGORITHM}$${LEGACY_ITERATIONS}`]);
const SALT_BYTES = 16;
const HASH_BYTES = 32;
export const PASSWORD_MIN_LENGTH = 8; // Matches minLength={8} on the signup and reset forms.
export const PASSWORD_MAX_BYTES = 256;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, key, HASH_BYTES * 8);
  return new Uint8Array(bits);
}

/** Null when acceptable; otherwise a user-safe message that already exists in the UI. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) return 'Use at least 8 characters.';
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return 'Unable to save your password. Please try again.';
  return null;
}

export async function hashPassword(password: string, salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))) {
  return `${ALGORITHM}$${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}

function equal(a: Uint8Array, b: Uint8Array) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

// Used when the email is unknown, has no password yet or holds an unaccepted hash, so the
// response still costs one derivation at the current settings. Fixed at module load: a
// zero salt and zero hash need no derivation, and `real` stays false whenever it is used.
const DUMMY_HASH = `${ALGORITHM}$${ITERATIONS}$${b64(new Uint8Array(SALT_BYTES))}$${b64(new Uint8Array(HASH_BYTES))}`;

function parse(stored: string | null | undefined) {
  const parts = (stored ?? '').split('$');
  if (parts.length !== 4 || !ACCEPTED.has(`${parts[0]}$${parts[1]}`)) return null;
  try {
    return { iterations: Number(parts[1]), salt: unb64(parts[2]), expected: unb64(parts[3]) };
  } catch {
    return null;
  }
}

/** True for an accepted hash stored with older settings (it should be rewritten after a good sign-in). */
export function needsRehash(stored: string | null | undefined) {
  const parsed = parse(stored);
  return parsed !== null && parsed.iterations !== ITERATIONS;
}

/** Constant-time check. A missing, malformed or unaccepted stored hash still costs one full derivation. */
export async function verifyPassword(password: string, stored: string | null | undefined) {
  const parsed = parse(stored);
  const { iterations, salt, expected } = parsed ?? parse(DUMMY_HASH)!;
  const actual = await derive(password, salt, iterations);
  return equal(actual, expected) && parsed !== null;
}
