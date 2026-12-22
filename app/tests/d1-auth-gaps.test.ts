// Gap tests for D1 sign-in found by the tester's mutation check: rate limits not covered
// elsewhere, hashed storage of session/reset tokens, the dummy hash on every login path,
// logs and responses free of secrets, and one session never reaching another owner's data.
// Real local D1, fake mailer or fake Brevo fetcher, driven clock; no network.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Deps, type Env } from '../worker/index.ts';
import type { EmailMessage } from '../worker/email.ts';
import { sha256 } from '../worker/booking.ts';
import { login, signup, startReset, verifyEmail } from '../worker/d1/auth.ts';
import { hashPassword, verifyPassword } from '../worker/password.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const T0 = Date.UTC(2026, 11, 7, 1, 0, 0);
let db: D1Database;
let dispose: () => Promise<void>;
let env: Env;
let n = 0;
let ipN = 0;
const email = () => `gap${++n}@example.invalid`;
const freshIp = () => `198.51.100.${++ipN}`;
const noFetch = async () => {
  throw new Error('Unexpected network request');
};

function client(
  opts: {
    mail?: EmailMessage[];
    ip?: string;
    now?: number;
    target?: Env;
    fetcher?: typeof noFetch;
  } = {},
) {
  const deps: Deps = {
    mailer: opts.mail ? async (m) => void opts.mail!.push(m) : undefined,
    clock: () => opts.now ?? T0,
  };
  const ip = opts.ip ?? freshIp();
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(ORIGIN + path, {
        ...init,
        headers: {
          Origin: ORIGIN,
          'CF-Connecting-IP': ip,
          ...(init.headers as Record<string, string>),
        },
      }),
      opts.target ?? env,
      opts.fetcher ?? noFetch,
      deps,
    );
  return {
    post: (path: string, body: unknown, token?: string) =>
      call(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    get: (path: string, token?: string) =>
      call(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }),
  };
}
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any });

before(async () => {
  ({ db, dispose } = await localD1());
  env = {
    SL_ENVIRONMENT: 'staging',
    SL_APP_ORIGIN: ORIGIN,
    SL_BACKEND: 'd1',
    DB: db,
    SL_TOKEN_SECRET: 'test-only-'.repeat(8),
    SL_RATE_SECRET: 'rate-test-'.repeat(8),
    SL_BOOKINGS_ENABLED: 'true',
    ASSETS: { fetch: async () => new Response('fixture') },
  } as unknown as Env;
});
after(() => dispose?.());

test('session and reset tokens are stored only as their SHA-256', async () => {
  const e = email();
  const id = await seedUser(db, e, 'hash-only-pw', T0);
  const grant = (await login(db, e, 'hash-only-pw', T0))!;
  const sessions = (
    await db.prepare('SELECT token_hash FROM sl_sessions WHERE user_id = ?1').bind(id).all<any>()
  ).results;
  assert.deepEqual(
    sessions.map((r) => r.token_hash),
    [await sha256(grant.token)],
  );
  const reset = (await startReset(db, e, T0))!;
  const tokens = (
    await db.prepare('SELECT token_hash FROM sl_auth_tokens WHERE user_id = ?1').bind(id).all<any>()
  ).results;
  assert.deepEqual(
    tokens.map((r) => r.token_hash),
    [await sha256(reset)],
  );
});

test('an account with a password but no confirmed email can neither sign in nor get a reset link', async () => {
  const e = email();
  await db
    .prepare('INSERT INTO sl_users(id, email, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(crypto.randomUUID(), e, await hashPassword('unconfirmed-pw'), T0)
    .run();
  assert.equal(await login(db, e, 'unconfirmed-pw', T0), null);
  assert.equal(
    (await client().post('/api/auth/login', { email: e, password: 'unconfirmed-pw' })).status,
    401,
  );
  assert.equal(await startReset(db, e, T0), null);
  const mail: EmailMessage[] = [];
  assert.equal((await client({ mail }).post('/api/auth/forgot', { email: e })).status, 200);
  assert.equal(mail.length, 0);
  // Confirming a signup link sets no password and clears the older hash: neither the
  // signup's password nor the old one works until the owner sets one.
  const token = await signup(db, e, T0);
  assert.ok(await verifyEmail(db, token, T0));
  assert.equal(await login(db, e, 'chosen-at-signup', T0), null);
  assert.equal(await login(db, e, 'unconfirmed-pw', T0), null);
});

test('every login path derives exactly one PBKDF2 hash (unknown, unconfirmed, wrong, right)', async () => {
  await verifyPassword('warm-up-dummy', null); // builds the cached dummy hash once
  const confirmed = email();
  await seedUser(db, confirmed, 'timing-right-pw', T0);
  const pending = email();
  await db
    .prepare('INSERT INTO sl_users(id, email, created_at) VALUES (?1, ?2, ?3)')
    .bind(crypto.randomUUID(), pending, T0)
    .run();
  const subtle = crypto.subtle;
  const original = subtle.deriveBits.bind(subtle);
  let calls = 0;
  (subtle as any).deriveBits = (...args: Parameters<SubtleCrypto['deriveBits']>) => {
    calls++;
    return original(...args);
  };
  try {
    for (const [address, password] of [
      ['nobody-at-all@example.invalid', 'timing-right-pw'],
      [pending, 'timing-right-pw'],
      [confirmed, 'timing-wrong-pw'],
      [confirmed, 'timing-right-pw'],
    ]) {
      calls = 0;
      await login(db, address, password, T0);
      assert.equal(
        calls,
        1,
        `${address === confirmed ? 'known' : 'unknown/unconfirmed'} login derives once`,
      );
    }
  } finally {
    (subtle as any).deriveBits = original;
  }
});

test('failed logins are limited to 20 per email per hour, across IPs, without locking out the owner', async () => {
  const e = email();
  await seedUser(db, e, 'email-limit-pw', T0);
  for (let i = 0; i < 20; i++)
    assert.equal(
      (await client().post('/api/auth/login', { email: e, password: 'wrong-guess' })).status,
      401,
    );
  assert.equal(
    (await client().post('/api/auth/login', { email: e, password: 'wrong-guess' })).status,
    429,
  );
  // The owner's correct password still works: only failed attempts are limited.
  assert.equal(
    (await client().post('/api/auth/login', { email: e, password: 'email-limit-pw' })).status,
    200,
  );
  assert.equal(
    (
      await client({ now: T0 + 3600_000 }).post('/api/auth/login', {
        email: e,
        password: 'email-limit-pw',
      })
    ).status,
    200,
  );
});

test('signup is limited to 5 per IP per hour', async () => {
  const mail: EmailMessage[] = [];
  const ip = freshIp();
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await client({ mail, ip }).post('/api/auth/signup', {
          email: email(),
          password: 'signup-limit',
        })
      ).status,
      200,
    );
  assert.deepEqual(
    await json(
      await client({ mail, ip }).post('/api/auth/signup', {
        email: email(),
        password: 'signup-limit',
      }),
    ),
    {
      status: 429,
      body: { error: 'Too many requests. Please wait and try again.' },
    },
  );
  assert.equal(mail.length, 5);
});

test('forgot is limited to 5 per IP per hour and 3 emails per address per hour', async () => {
  const mail: EmailMessage[] = [];
  const ip = freshIp();
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await client({ mail, ip }).post('/api/auth/forgot', { email: email() })).status,
      200,
    );
  assert.equal(
    (await client({ mail, ip }).post('/api/auth/forgot', { email: email() })).status,
    429,
  );

  const e = email();
  await seedUser(db, e, 'forgot-cap-pw', T0);
  const before = mail.length;
  for (let i = 0; i < 4; i++)
    assert.equal((await client({ mail }).post('/api/auth/forgot', { email: e })).status, 200);
  assert.equal(mail.length - before, 3, 'a fourth reset email in the hour is not sent');
});

test('verify and recover share a limit of 20 per IP per 10 minutes', async () => {
  const ip = freshIp();
  for (let i = 0; i < 10; i++) {
    assert.equal(
      (await client({ ip }).post('/api/auth/verify', { token: 'e'.repeat(64) })).status,
      400,
    );
    assert.equal(
      (await client({ ip }).post('/api/auth/recover', { token: 'f'.repeat(64) })).status,
      400,
    );
  }
  assert.equal(
    (await client({ ip }).post('/api/auth/recover', { token: 'f'.repeat(64) })).status,
    429,
  );
  assert.equal(
    (await client({ ip }).post('/api/auth/verify', { token: 'e'.repeat(64) })).status,
    429,
  );
});

test('password change is limited to 5 per account per hour', async () => {
  const e = email();
  await seedUser(db, e, 'pw-limit-pw', T0);
  const c = client();
  const token = (await json(await c.post('/api/auth/login', { email: e, password: 'pw-limit-pw' })))
    .body.token;
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await client().post('/api/auth/password', { password: 'short' }, token)).status,
      400,
    );
  assert.equal(
    (await client().post('/api/auth/password', { password: 'long-enough-now' }, token)).status,
    429,
  );
  assert.equal(
    (await c.post('/api/auth/login', { email: e, password: 'pw-limit-pw' })).status,
    200,
    'password unchanged',
  );
});

test('a request for another host is refused before any email is sent', async () => {
  const mail: EmailMessage[] = [];
  const r = await handle(
    new Request('https://evil.example.invalid/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': freshIp() },
      body: JSON.stringify({ email: email(), password: 'host-check-pw' }),
    }),
    env,
    noFetch,
    { mailer: async (m) => void mail.push(m), clock: () => T0 },
  );
  assert.equal(r.status, 403);
  assert.equal(mail.length, 0);
});

test('full flow through the real Brevo mailer: logs and responses carry no secrets', async () => {
  const marker = `PRIVACY-PROBE-${crypto.randomUUID()}`;
  const KEY = `xkeysib-${marker}`;
  const e = `probe-${n++}@example.invalid`;
  const pw1 = `${marker}-pw1`;
  const pw2 = `${marker}-pw2`;
  const sent: any[] = [];
  const brevo = {
    ...env,
    BREVO_API_KEY: KEY,
    BREVO_SENDER_EMAIL: 'sender@example.invalid',
    BREVO_SENDER_NAME: 'Fixture',
  } as Env;
  const fetcher = async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(url), 'https://api.brevo.com/v3/smtp/email');
    sent.push(JSON.parse(String(init!.body)));
    return new Response('{"messageId":"fixture"}', { status: 201 });
  };
  const logged: string[] = [];
  const saved = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
    debug: console.debug,
  };
  console.log =
    console.warn =
    console.error =
    console.info =
    console.debug =
      (...a: unknown[]) =>
        logged.push(
          a.map((x) => (typeof x === 'string' ? x : (JSON.stringify(x) ?? String(x)))).join(' '),
        );
  const bodies: string[] = [];
  const c = client({ target: brevo, fetcher: fetcher as typeof noFetch });
  const record = async (r: Promise<Response>) => {
    const res = await r;
    const text = await res.text();
    bodies.push(text);
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  let verifyToken = '';
  let resetToken = '';
  let sessions: string[] = [];
  try {
    assert.equal(
      (await record(c.post('/api/auth/signup', { email: e, password: pw1, language: 'en' })))
        .status,
      200,
    );
    verifyToken = new URL(sent[0].textContent.split('\n').at(-1)).searchParams.get('token_hash')!;
    const v = await record(c.post('/api/auth/verify', { token: verifyToken }));
    // Confirming sets no password; the owner sets one on the fresh verify session.
    await record(c.post('/api/auth/password', { password: pw1 }, v.body.token));
    const l = await record(c.post('/api/auth/login', { email: e, password: pw1 }));
    await record(c.post('/api/auth/login', { email: e, password: `${marker}-wrong` }));
    await record(c.post('/api/auth/forgot', { email: e, language: 'bm' }));
    resetToken = new URL(sent[1].textContent.split('\n').at(-1)).searchParams.get('code')!;
    const rc = await record(c.post('/api/auth/recover', { token: resetToken }));
    assert.equal(
      (await record(c.post('/api/auth/password', { password: pw2 }, rc.body.token))).status,
      200,
    );
    await record(c.get('/api/auth/session', rc.body.token));
    await record(c.post('/api/auth/logout', {}, rc.body.token));
    sessions = [v.body.token, l.body.token, rc.body.token];
  } finally {
    Object.assign(console, saved);
  }
  assert.equal(sent.length, 2);
  const users = await db
    .prepare('SELECT password_hash FROM sl_users WHERE email = ?1')
    .bind(e)
    .first<string>('password_hash');
  const secrets = [marker, KEY, verifyToken, resetToken, users!, users!.split('$')[3], 'pbkdf2'];
  // Logs never carry the address either; replies may return it to its own signed-in owner.
  for (const line of logged)
    for (const s of [...secrets, e, ...sessions])
      assert.equal(line.includes(s), false, `log line leaks: ${line}`);
  // Session tokens appear only in the reply that grants them; nothing else is ever echoed.
  for (const [i, body] of bodies.entries()) {
    for (const s of secrets) assert.equal(body.includes(s), false, `response ${i} leaks a secret`);
    const own = sessions.filter((t) => body.includes(t));
    assert.ok(own.length <= 1, `response ${i} carries more than one session token`);
  }
  assert.equal(
    bodies.filter((b) => sessions.some((t) => b.includes(t))).length,
    3,
    'only verify, login and recover return a token',
  );
});

test("one owner's session never reads or writes another owner's profile or booking workspace", async () => {
  const a = email();
  const b = email();
  const idA = await seedUser(db, a, 'owner-a-pw', T0);
  const idB = await seedUser(db, b, 'owner-b-pw', T0);
  const c = client();
  const ta = (await json(await c.post('/api/auth/login', { email: a, password: 'owner-a-pw' })))
    .body.token;
  const tb = (await json(await c.post('/api/auth/login', { email: b, password: 'owner-b-pw' })))
    .body.token;
  const draftA = makeupProfile('owner-a-private');
  assert.equal(
    (await c.post('/api/profile/write', { action: 'save', revision: 0, draft: draftA }, ta)).status,
    200,
  );
  const readB = await json(await c.get('/api/profile/workspace', tb));
  assert.equal(readB.status, 200);
  assert.equal(readB.body, null, "B sees no workspace, not A's");
  assert.equal(JSON.stringify(readB.body ?? '').includes('owner-a-private'), false);
  const draftB = makeupProfile('owner-b-own');
  assert.equal(
    (await c.post('/api/profile/write', { action: 'save', revision: 0, draft: draftB }, tb)).status,
    200,
  );
  const rows = (
    await db
      .prepare(
        'SELECT user_id, draft FROM sl_workspaces WHERE user_id IN (?1, ?2) ORDER BY user_id',
      )
      .bind(idA, idB)
      .all<any>()
  ).results;
  const byUser = Object.fromEntries(rows.map((r) => [r.user_id, JSON.parse(r.draft)]));
  assert.equal(byUser[idA].slug, 'owner-a-private', "A's draft unchanged by B's write");
  assert.equal(byUser[idB].slug, 'owner-b-own');
  const bookingA = await json(await c.get('/api/booking/workspace', ta));
  const bookingB = await json(await c.get('/api/booking/workspace', tb));
  assert.equal(bookingA.status, 200);
  assert.equal(bookingB.status, 200);
  assert.equal(
    JSON.stringify(bookingB.body).includes(idA),
    false,
    "B's booking workspace never names A",
  );
});
