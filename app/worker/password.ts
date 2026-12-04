// Password hashing for D1 sign-in. Hand-written on Web Crypto (no library):
// PBKDF2-HMAC-SHA-512, 100,000 iterations (the Workers runtime maximum), 16-byte salt,
// 32-byte output, stored as `pbkdf2-sha512$100000$<salt b64>$<hash b64>`.
const ALGORITHM = 'pbkdf2-sha512';
const ITERATIONS = 100_000;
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

// Used when the email is unknown or has no password yet, so the response takes the same time.
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword(crypto.randomUUID()));

/** Constant-time check. A missing or malformed stored hash still costs one full derivation. */
export async function verifyPassword(password: string, stored: string | null | undefined) {
  let parts = (stored ?? '').split('$');
  let real = true;
  if (parts.length !== 4 || parts[0] !== ALGORITHM || parts[1] !== String(ITERATIONS)) {
    parts = (await dummyHash()).split('$');
    real = false;
  }
  let salt: Uint8Array, expected: Uint8Array;
  try {
    salt = unb64(parts[2]);
    expected = unb64(parts[3]);
  } catch {
    parts = (await dummyHash()).split('$');
    salt = unb64(parts[2]);
    expected = unb64(parts[3]);
    real = false;
  }
  const actual = await derive(password, salt, ITERATIONS);
  return equal(actual, expected) && real;
}
