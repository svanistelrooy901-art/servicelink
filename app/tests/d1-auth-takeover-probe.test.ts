// Tester probes for D1 sign-in after the pre-account takeover fix (attempt 2), driven
// through the HTTP routes: the takeover cases in every link order, a confirmed owner with
// no password yet, identical signup/forgot replies for every account state, and the
// stale-session and unconfirmed guards on the first-password and reset paths.
// Real local D1, fake mailer, driven clock; no network.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Deps, type Env } from '../worker/index.ts';
import type { EmailMessage } from '../worker/email.ts';
import { hashPassword } from '../worker/password.ts';
import { localD1, seedUser } from './d1-helper.ts';

const ORIGIN = 'https://sl.example.invalid';
const T0 = Date.UTC(2026, 11, 8, 2, 0, 0);
const MINUTE = 60_000;
let db: D1Database;
let dispose: () => Promise<void>;
let env: Env;
let n = 0;
let ipN = 0;
const email = () => `probe${++n}@example.invalid`;
const noFetch = async () => {
  throw new Error('Unexpected network request');
};

function client(mail: EmailMessage[], clock: () => number = () => T0) {
  const ip = `203.0.113.${++ipN}`;
  const deps: Deps = { mailer: async (m) => void mail.push(m), clock };
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(ORIGIN + path, {
        ...init,
        headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip, ...(init.headers as Record<string, string>) },
      }),
      env,
      noFetch,
      deps,
    );
  return {
    post: (path: string, body: unknown, token?: string) =>
      call(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      }),
    get: (path: string, token?: string) => call(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }),
  };
}
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any });
const linkOf = (m: EmailMessage) => new URL(m.text.split('\n').at(-1)!);
const verifyToken = (m: EmailMessage) => linkOf(m).searchParams.get('token_hash');
const resetCode = (m: EmailMessage) => linkOf(m).searchParams.get('code');
const passwordHash = async (e: string) =>
  (await db.prepare('SELECT password_hash FROM sl_users WHERE email = ?1').bind(e).first<any>())?.password_hash ?? null;

before(async () => {
  ({ db, dispose } = await localD1());
  env = {
    SL_ENVIRONMENT: 'staging',
    SL_APP_ORIGIN: ORIGIN,
    SL_BACKEND: 'd1',
    DB: db,
    SL_TOKEN_SECRET: 'probe-only'.repeat(8),
    SL_RATE_SECRET: 'probe-rate'.repeat(8),
    SL_BOOKINGS_ENABLED: 'true',
    ASSETS: { fetch: async () => new Response('fixture') },
  } as unknown as Env;
});
after(() => dispose?.());

test('signup stores no password hash, even before the email is confirmed', async () => {
  const mail: EmailMessage[] = [];
  const e = email();
  assert.equal((await client(mail).post('/api/auth/signup', { email: e, password: 'attacker-choice' })).status, 200);
  assert.equal(mail.length, 1);
  assert.equal(await passwordHash(e), null);
  assert.equal((await client(mail).post('/api/auth/signup', { email: e, password: 'second-choice' })).status, 200);
  assert.equal(await passwordHash(e), null, 'a repeated signup stores nothing either');
});

// Case A: attacker and victim both sign up with the victim's address (either order); the
// victim clicks either link. Case B: only the attacker signs up; the victim clicks it.
for (const order of ['attacker first', 'victim first'] as const)
  for (const clicked of ['attacker', 'victim'] as const)
    test(`case A over HTTP: ${order}, victim clicks the ${clicked} link; attacker never gets in`, async () => {
      const mail: EmailMessage[] = [];
      const e = email();
      const links: Record<string, string | null> = {};
      for (const who of order === 'attacker first' ? ['attacker', 'victim'] : ['victim', 'attacker']) {
        await client(mail).post('/api/auth/signup', { email: e, password: `${who}-signup-pw` });
        links[who] = verifyToken(mail.at(-1)!);
      }
      const victim = client(mail);
      const attacker = client(mail);
      const v = await json(await victim.post('/api/auth/verify', { token: links[clicked] }));
      assert.equal(v.status, 200);
      for (const pw of ['attacker-signup-pw', 'victim-signup-pw'])
        assert.equal((await attacker.post('/api/auth/login', { email: e, password: pw })).status, 401);
      assert.equal(
        (await attacker.post('/api/auth/verify', { token: links[clicked === 'attacker' ? 'victim' : 'attacker'] })).status,
        400,
        'the other link is dead',
      );
      assert.equal((await attacker.post('/api/auth/password', { password: 'attacker-new-pw' })).status, 401);
      assert.equal(await passwordHash(e), null, 'nobody but the victim session can set the first password');
      assert.equal((await victim.post('/api/auth/password', { password: 'victim-final-pw' }, v.body.token)).status, 200);
      assert.equal((await attacker.post('/api/auth/login', { email: e, password: 'attacker-signup-pw' })).status, 401);
      assert.equal((await victim.post('/api/auth/login', { email: e, password: 'victim-final-pw' })).status, 200);
    });

test('case B over HTTP: only the attacker signed up; victim clicks; attacker password never works', async () => {
  const mail: EmailMessage[] = [];
  const e = email();
  await client(mail).post('/api/auth/signup', { email: e, password: 'attacker-signup-pw' });
  const v = await json(await client(mail).post('/api/auth/verify', { token: verifyToken(mail[0]) }));
  assert.equal(v.status, 200);
  assert.equal((await client(mail).post('/api/auth/login', { email: e, password: 'attacker-signup-pw' })).status, 401);
  assert.equal(await passwordHash(e), null);
});

test('a confirmed owner with no password: no one else can set one, and every reset link goes to the owner', async () => {
  const mail: EmailMessage[] = [];
  const e = email();
  let now = T0;
  const clock = () => now;
  await client(mail, clock).post('/api/auth/signup', { email: e, password: 'unused-pw-1' });
  const owner = await json(await client(mail, clock).post('/api/auth/verify', { token: verifyToken(mail[0]) }));
  assert.equal(owner.status, 200);
  now += 20 * MINUTE;
  const attacker = client(mail, clock);
  // Another signup for the address sends nothing and stores nothing.
  assert.equal((await attacker.post('/api/auth/signup', { email: e, password: 'attacker-pw' })).status, 200);
  assert.equal(mail.length, 1);
  // The attacker's own account and session cannot reach the owner's password.
  const other = email();
  await seedUser(db, other, 'attacker-own-pw', now);
  const own = await json(await attacker.post('/api/auth/login', { email: other, password: 'attacker-own-pw' }));
  assert.equal((await attacker.post('/api/auth/password', { password: 'attacker-pw', email: e }, own.body.token)).status, 200);
  assert.equal(await passwordHash(e), null, "changing one's own password never touches another account");
  // The owner's stale verify session cannot set it either.
  assert.equal((await attacker.post('/api/auth/password', { password: 'stale-pw' }, owner.body.token)).status, 403);
  // Forgot sends to the owner's address only.
  assert.equal((await attacker.post('/api/auth/forgot', { email: e })).status, 200);
  assert.equal(mail.length, 2);
  assert.equal(mail[1].to, e);
  assert.equal(await passwordHash(e), null);
  assert.equal((await attacker.post('/api/auth/login', { email: e, password: 'attacker-pw' })).status, 401);
});

test('a session older than 15 minutes cannot set a first password; one inside the window can', async () => {
  const mail: EmailMessage[] = [];
  const e = email();
  let now = T0;
  const c = client(mail, () => now);
  await c.post('/api/auth/signup', { email: e, password: 'unused-pw-2' });
  const v = await json(await c.post('/api/auth/verify', { token: verifyToken(mail[0]) }));
  now += 15 * MINUTE + 1;
  const r = await json(await c.post('/api/auth/password', { password: 'too-late-first' }, v.body.token));
  assert.equal(r.status, 403);
  assert.equal(await passwordHash(e), null);
  now = T0 + 15 * MINUTE;
  assert.equal((await c.post('/api/auth/password', { password: 'just-in-time' }, v.body.token)).status, 200);
});

test('signup and forgot replies are identical for new, unconfirmed, confirmed and confirmed-no-password emails', async () => {
  const mail: EmailMessage[] = [];
  const fresh = email();
  const unconfirmed = email();
  await client(mail).post('/api/auth/signup', { email: unconfirmed, password: 'unused-pw-3' });
  const confirmed = email();
  await seedUser(db, confirmed, 'confirmed-pw', T0);
  const noPassword = email();
  await client(mail).post('/api/auth/signup', { email: noPassword, password: 'unused-pw-4' });
  assert.equal((await client(mail).post('/api/auth/verify', { token: verifyToken(mail.at(-1)!) })).status, 200);
  const legacy = email();
  await db
    .prepare('INSERT INTO sl_users(id, email, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(crypto.randomUUID(), legacy, await hashPassword('planted-pw'), T0)
    .run();
  const shape = async (r: Response) => `${r.status}|${r.headers.get('content-type')}|${await r.text()}`;
  const before = mail.length;
  const signups = new Set<string>();
  const forgots = new Set<string>();
  for (const e of [fresh, unconfirmed, confirmed, noPassword, legacy]) {
    signups.add(await shape(await client(mail).post('/api/auth/signup', { email: e, password: 'any-pw-123' })));
    forgots.add(await shape(await client(mail).post('/api/auth/forgot', { email: e })));
  }
  assert.equal(signups.size, 1, [...signups].join('\n'));
  assert.equal(forgots.size, 1, [...forgots].join('\n'));
  assert.deepEqual([...signups], [...forgots]);
  // Signup mail: fresh, unconfirmed, legacy. Reset mail: confirmed, noPassword. Nothing else.
  const sent = mail.slice(before).map((m) => `${m.to} ${linkOf(m).pathname}`);
  assert.deepEqual(sent.sort(), [
    `${fresh} /auth/callback`,
    `${unconfirmed} /auth/callback`,
    `${confirmed} /auth/recovery`,
    `${noPassword} /auth/recovery`,
    `${legacy} /auth/callback`,
  ].sort());
});

test('an unconfirmed account (even one holding a planted hash) never gets a reset link', async () => {
  const mail: EmailMessage[] = [];
  const e = email();
  await db
    .prepare('INSERT INTO sl_users(id, email, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(crypto.randomUUID(), e, await hashPassword('planted-pw'), T0)
    .run();
  const plain = email();
  await client(mail).post('/api/auth/signup', { email: plain, password: 'unused-pw-5' });
  const before = mail.length;
  await client(mail).post('/api/auth/forgot', { email: e });
  await client(mail).post('/api/auth/forgot', { email: plain });
  assert.equal(mail.length, before);
  const rows = await db
    .prepare("SELECT count(*) AS c FROM sl_auth_tokens t JOIN sl_users u ON u.id = t.user_id WHERE t.purpose = 'reset' AND u.email IN (?1, ?2)")
    .bind(e, plain)
    .first<any>();
  assert.equal(rows.c, 0);
});

test('the reset path for a confirmed no-password account keeps its per-address and daily caps', async () => {
  const mail: EmailMessage[] = [];
  const e = email();
  await client(mail).post('/api/auth/signup', { email: e, password: 'unused-pw-6' });
  assert.equal((await client(mail).post('/api/auth/verify', { token: verifyToken(mail[0]) })).status, 200);
  // Per address: the signup above used 1 of 3 per hour for this address; 2 resets go out, then none.
  for (let i = 0; i < 4; i++) assert.equal((await client(mail).post('/api/auth/forgot', { email: e })).status, 200);
  assert.equal(mail.filter((m) => m.to === e && linkOf(m).pathname === '/auth/recovery').length, 2);
  assert.match(resetCode(mail.at(-1)!)!, /^[0-9a-f]{64}$/);

  // Daily cap: fill the whole-site counter for one fixed day; the reset is skipped.
  const day = Date.UTC(2026, 11, 20, 0, 0, 0);
  const { hmac } = await import('../worker/booking.ts');
  await db
    .prepare('INSERT INTO sl_api_limits(key, bucket, hits, expires_at) VALUES (?1, ?2, 250, ?3)')
    .bind(await hmac(env.SL_RATE_SECRET, 'email-global'), Math.floor(day / 1000 / 86400), day + 2 * 86400 * 1000)
    .run();
  const before = mail.length;
  const r = await client(mail, () => day).post('/api/auth/forgot', { email: e });
  assert.deepEqual(await json(r), { status: 200, body: { ok: true } });
  assert.equal(mail.length, before, 'global cap reached: no reset email');
});

test('a verify link that reaches an already confirmed account (race or old row) never wipes its password', async () => {
  // Two links clicked at once can both pass the token check before either confirms; the
  // later one must not clear the password the owner set in between.
  const e = email();
  const id = await seedUser(db, e, 'owner-set-pw', T0);
  const { sha256 } = await import('../worker/booking.ts');
  const raw = 'ab'.repeat(32);
  await db
    .prepare("INSERT INTO sl_auth_tokens(token_hash, user_id, purpose, expires_at, created_at) VALUES (?1, ?2, 'verify', ?3, ?4)")
    .bind(await sha256(raw), id, T0 + 60 * MINUTE, T0)
    .run();
  const mail: EmailMessage[] = [];
  assert.equal((await client(mail).post('/api/auth/verify', { token: raw })).status, 200);
  assert.notEqual(await passwordHash(e), null);
  assert.equal((await client(mail).post('/api/auth/login', { email: e, password: 'owner-set-pw' })).status, 200);
});
