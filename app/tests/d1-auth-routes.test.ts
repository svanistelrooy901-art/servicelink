// D1 sign-in over HTTP (worker/auth.ts through handle()) on real local D1.
// A fake mailer captures emails and a driven clock replaces Date.now; no test calls the network.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Deps, type Env } from '../worker/index.ts';
import type { EmailMessage } from '../worker/email.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const ORIGIN = 'https://sl.example.invalid';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
let db: D1Database;
let dispose: () => Promise<void>;
let env: Env;
let n = 0;
let ipN = 0;
const email = () => `route${++n}@example.invalid`;
const freshIp = () => `203.0.113.${++ipN}`;
const noFetch = async () => {
  throw new Error('Unexpected network request');
};

class Inbox {
  messages: EmailMessage[] = [];
  mailer = async (m: EmailMessage) => {
    this.messages.push(m);
  };
  last() {
    return this.messages.at(-1)!;
  }
  link() {
    return this.last().text.split('\n').at(-1)!;
  }
}

function client(opts: { inbox?: Inbox; clock?: () => number; target?: Env; ip?: string } = {}) {
  const deps: Deps = { mailer: opts.inbox?.mailer, clock: opts.clock };
  const ip = opts.ip ?? freshIp();
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(ORIGIN + path, {
        ...init,
        headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip, ...(init.headers as Record<string, string>) },
      }),
      opts.target ?? env,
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

test('signup → emailed link → verify → session works on profile and booking owner APIs', async () => {
  const inbox = new Inbox();
  const c = client({ inbox });
  const e = email();
  const signup = await json(await c.post('/api/auth/signup', { email: ` ${e.toUpperCase()} `, language: 'en' }));
  assert.deepEqual(signup, { status: 200, body: { ok: true } });
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.last().to, e);
  assert.equal(inbox.last().subject, 'Confirm your Service Link account');
  const link = new URL(inbox.link());
  assert.equal(link.origin + link.pathname, `${ORIGIN}/auth/callback`);
  assert.equal(link.searchParams.get('type'), 'signup');
  const token = link.searchParams.get('token_hash')!;
  assert.match(token, /^[0-9a-f]{64}$/);

  const early = await json(await c.post('/api/auth/login', { email: e, password: 'route-pass-1' }));
  assert.equal(early.status, 401, 'login refused before verify');
  assert.equal(early.body.code, 'invalid_credentials');

  const verified = await json(await c.post('/api/auth/verify', { token }));
  assert.equal(verified.status, 200);
  assert.equal(verified.body.user.email, e);
  assert.match(verified.body.user.id, /^[0-9a-f-]{36}$/);
  const session = verified.body.token;
  assert.match(session, /^[0-9a-f]{64}$/);

  const me = await json(await c.get('/api/auth/session', session));
  assert.deepEqual(me.body.user, verified.body.user);
  assert.equal(me.body.expiresAt, verified.body.expiresAt);
  const workspace = await c.get('/api/profile/workspace', session);
  assert.equal(workspace.status, 200);
  assert.equal(await workspace.json(), null);
  const saved = await json(await c.post('/api/profile/write', { action: 'save', revision: 0, draft: makeupProfile('auth-route') }, session));
  assert.equal(saved.status, 200);
  assert.equal(saved.body.revision, 1);
  const bookings = await c.get('/api/booking/workspace', session);
  assert.equal(bookings.status, 200);
  assert.equal(await db.prepare('SELECT user_id FROM sl_workspaces WHERE user_id = ?1').bind(verified.body.user.id).first('user_id'), verified.body.user.id);

  assert.equal((await c.post('/api/auth/verify', { token })).status, 400, 'verify token is single use');
  assert.equal((await c.post('/api/auth/password', { password: 'route-pass-2' }, session)).status, 200, 'first password on the fresh verify session');
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'route-pass-2' })).status, 200);
});

test('signup and forgot reply identically for new, unconfirmed and confirmed emails; mail only when it should', async () => {
  const inbox = new Inbox();
  const confirmed = email();
  await seedUser(db, confirmed, 'confirmed-pw');
  const unconfirmed = email();
  const fresh = email();
  const replies: string[] = [];
  const signup = async (address: string) => {
    const r = await client({ inbox }).post('/api/auth/signup', { email: address, password: 'whatever-pw', language: 'bm' });
    replies.push(`${r.status} ${await r.text()} ${r.headers.get('content-type')}`);
  };
  await signup(unconfirmed);
  assert.equal(inbox.messages.length, 1);
  assert.equal(inbox.last().subject, 'Sahkan akaun Service Link anda', 'BM is the default language');
  await signup(unconfirmed);
  assert.equal(inbox.messages.length, 2, 'unconfirmed address gets a new link');
  await signup(fresh);
  assert.equal(inbox.messages.length, 3);
  await signup(confirmed);
  assert.equal(inbox.messages.length, 3, 'a confirmed account gets no signup email');
  assert.equal(new Set(replies).size, 1);

  const forgot: string[] = [];
  const ask = async (address: string) => {
    const r = await client({ inbox }).post('/api/auth/forgot', { email: address, language: 'en' });
    forgot.push(`${r.status} ${await r.text()} ${r.headers.get('content-type')}`);
  };
  await ask('nobody-here@example.invalid');
  await ask(fresh);
  await ask('not an email');
  assert.equal(inbox.messages.length, 3, 'no reset email for unknown or unconfirmed');
  await ask(confirmed);
  assert.equal(inbox.messages.length, 4);
  assert.equal(inbox.last().subject, 'Reset your Service Link password');
  assert.equal(inbox.last().to, confirmed);
  const link = new URL(inbox.link());
  assert.equal(`${link.origin}${link.pathname}`, `${ORIGIN}/auth/recovery`);
  assert.match(link.searchParams.get('code')!, /^[0-9a-f]{64}$/);
  assert.equal(new Set(forgot).size, 1);
  assert.equal(replies[0], forgot[0]);
});

test('takeover: an attacker signup never leaves a password the attacker knows on the confirmed account', async () => {
  const inbox = new Inbox();
  const e = email();
  await client({ inbox }).post('/api/auth/signup', { email: e, password: 'attacker-pass' });
  const first = new URL(inbox.link()).searchParams.get('token_hash');
  await client({ inbox }).post('/api/auth/signup', { email: e, password: 'victim-pass' });
  const second = new URL(inbox.link()).searchParams.get('token_hash');
  const c = client();
  const verified = await json(await c.post('/api/auth/verify', { token: first }));
  assert.equal(verified.status, 200);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'attacker-pass' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'victim-pass' })).status, 401);
  assert.equal((await c.post('/api/auth/verify', { token: second })).status, 400);
  assert.equal((await c.post('/api/auth/password', { password: 'victim-new-pass' }, verified.body.token)).status, 200);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'attacker-pass' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'victim-new-pass' })).status, 200);
});

test('signup needs no password; one sent by an older client is ignored, whatever it is', async () => {
  const inbox = new Inbox();
  for (const extra of [{}, { password: 'short' }, { password: 42 }, { password: 'x'.repeat(300) }, { password: 'old-client-pw' }]) {
    const e = email();
    const r = await json(await client({ inbox }).post('/api/auth/signup', { email: e, language: 'en', ...extra }));
    assert.deepEqual(r, { status: 200, body: { ok: true } }, JSON.stringify(extra).slice(0, 40));
    assert.equal(inbox.last().to, e);
  }
  assert.equal(inbox.messages.length, 5);
  const e = email();
  await client({ inbox }).post('/api/auth/signup', { email: e, password: 'old-client-pw' });
  const c = client();
  const verified = await json(await c.post('/api/auth/verify', { token: new URL(inbox.link()).searchParams.get('token_hash') }));
  assert.equal(verified.status, 200);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'old-client-pw' })).status, 401, 'never stored');
  assert.equal(await db.prepare('SELECT password_hash FROM sl_users WHERE email = ?1').bind(e).first('password_hash'), null);
});

test('wrong password gives 401 invalid_credentials; bad input is refused', async () => {
  const e = email();
  await seedUser(db, e, 'right-password');
  const c = client();
  const wrong = await json(await c.post('/api/auth/login', { email: e, password: 'wrong-password' }));
  assert.deepEqual(wrong, {
    status: 401,
    body: { error: 'Email or password is incorrect. Please try again.', code: 'invalid_credentials' },
  });
  const unknown = await json(await c.post('/api/auth/login', { email: 'ghost@example.invalid', password: 'right-password' }));
  assert.deepEqual(unknown, wrong);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 42 })).status, 401);
  const inbox = new Inbox();
  assert.equal((await client({ inbox }).post('/api/auth/signup', { email: 'nope' })).status, 400);
  assert.equal((await client({ inbox }).post('/api/auth/signup', {})).status, 400);
  assert.equal(inbox.messages.length, 0);
  assert.equal((await c.get('/api/auth/login')).status, 405);
  assert.equal((await c.post('/api/auth/unknown', {})).status, 404);
  assert.equal((await c.get('/api/auth/session?token=x')).status, 400, 'no credentials in the URL');
});

test('reset flow: recover → change password revokes old sessions; old password fails, new works', async () => {
  const inbox = new Inbox();
  const e = email();
  await seedUser(db, e, 'old-password');
  const c = client({ inbox });
  const old = (await json(await c.post('/api/auth/login', { email: e, password: 'old-password' }))).body.token;
  await c.post('/api/auth/forgot', { email: e });
  const code = new URL(inbox.link()).searchParams.get('code');
  const recovered = await json(await c.post('/api/auth/recover', { token: code }));
  assert.equal(recovered.status, 200);
  assert.equal((await c.post('/api/auth/recover', { token: code })).status, 400, 'reset link is single use');
  const fresh = recovered.body.token;
  assert.equal((await c.post('/api/auth/password', { password: 'short' }, fresh)).status, 400);
  assert.deepEqual(await json(await c.post('/api/auth/password', { password: 'new-password' }, fresh)), { status: 200, body: { ok: true } });
  assert.equal((await c.get('/api/auth/session', old)).status, 401);
  assert.equal((await c.get('/api/profile/workspace', old)).status, 401);
  assert.equal((await c.get('/api/auth/session', fresh)).status, 200);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'old-password' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'new-password' })).status, 200);
  assert.equal((await c.post('/api/auth/password', { password: 'another-pw' })).status, 401, 'needs a session');
});

test('password change is refused for a session older than 15 minutes (fake clock)', async () => {
  const e = email();
  await seedUser(db, e, 'clock-password');
  let now = Date.UTC(2026, 11, 4, 3, 0, 0);
  const c = client({ clock: () => now });
  const token = (await json(await c.post('/api/auth/login', { email: e, password: 'clock-password' }))).body.token;
  now += 15 * MINUTE + 1;
  const stale = await json(await c.post('/api/auth/password', { password: 'later-password' }, token));
  assert.deepEqual(stale, { status: 403, body: { error: 'Sign in again to continue.' } });
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'clock-password' })).status, 200);
});

test('email tokens expire (fake clock): verify after 24 h and reset after 1 h', async () => {
  const inbox = new Inbox();
  let now = Date.UTC(2026, 11, 4, 4, 0, 0);
  const c = client({ inbox, clock: () => now });
  const e = email();
  await c.post('/api/auth/signup', { email: e, password: 'expiry-pass' });
  const token = new URL(inbox.link()).searchParams.get('token_hash');
  now += 24 * HOUR + 1;
  assert.equal((await c.post('/api/auth/verify', { token })).status, 400);
  const confirmed = email();
  await seedUser(db, confirmed, 'expiry-pass', now);
  await c.post('/api/auth/forgot', { email: confirmed });
  const code = new URL(inbox.link()).searchParams.get('code');
  now += HOUR + 1;
  assert.equal((await c.post('/api/auth/recover', { token: code })).status, 400);
});

test('logout revokes the session for every owner API', async () => {
  const e = email();
  await seedUser(db, e, 'logout-password');
  const c = client();
  const token = (await json(await c.post('/api/auth/login', { email: e, password: 'logout-password' }))).body.token;
  assert.equal((await c.get('/api/profile/workspace', token)).status, 200);
  assert.deepEqual(await json(await c.post('/api/auth/logout', {}, token)), { status: 200, body: { ok: true } });
  for (const path of ['/api/auth/session', '/api/profile/workspace', '/api/booking/workspace']) {
    const r = await json(await c.get(path, token));
    assert.deepEqual(r, { status: 401, body: { error: 'Sign in again to continue.' } }, path);
  }
  assert.equal((await c.get('/api/profile/workspace')).status, 401);
  assert.equal((await c.get('/api/profile/workspace', 'not-a-token')).status, 401);
});

test('the 11th login from one IP in 5 minutes gets 429', async () => {
  const e = email();
  await seedUser(db, e, 'limit-password');
  const now = Date.UTC(2026, 11, 4, 5, 0, 0);
  const c = client({ clock: () => now });
  for (let i = 0; i < 10; i++) assert.equal((await c.post('/api/auth/login', { email: e, password: 'wrong-guess' })).status, 401);
  const blocked = await json(await c.post('/api/auth/login', { email: e, password: 'limit-password' }));
  assert.deepEqual(blocked, { status: 429, body: { error: 'Too many requests. Please wait and try again.' } });
  assert.equal((await client({ clock: () => now + 5 * MINUTE }).post('/api/auth/login', { email: e, password: 'limit-password' })).status, 200);
});

test('per-address and whole-site email caps stop sends but keep the generic reply', async () => {
  const inbox = new Inbox();
  let now = Date.UTC(2026, 11, 5, 0, 0, 0);
  const e = email();
  for (let i = 0; i < 4; i++)
    assert.equal((await client({ inbox, clock: () => now }).post('/api/auth/signup', { email: e, password: 'cap-password' })).status, 200);
  assert.equal(inbox.messages.length, 3, 'three per address per hour');

  // Fill the daily cap in one fixed window, then check one more send is skipped.
  now = Date.UTC(2026, 11, 6, 0, 0, 0);
  const { hmac } = await import('../worker/booking.ts');
  const key = await hmac(env.SL_RATE_SECRET, 'email-global');
  await db
    .prepare('INSERT INTO sl_api_limits(key, bucket, hits, expires_at) VALUES (?1, ?2, 250, ?3)')
    .bind(key, Math.floor(now / 1000 / 86400), now + 2 * 86400 * 1000)
    .run();
  const before = inbox.messages.length;
  const r = await client({ inbox, clock: () => now }).post('/api/auth/signup', { email: email(), password: 'cap-password' });
  assert.deepEqual(await json(r), { status: 200, body: { ok: true } });
  assert.equal(inbox.messages.length, before, 'global cap reached: nothing sent');
});

test('a failed send keeps the generic reply and logs only the status code', async () => {
  const logged: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => logged.push(a.join(' '));
  try {
    const e = email();
    const failing = { ...env, BREVO_API_KEY: 'xkeysib-fixture-secret', BREVO_SENDER_EMAIL: 's@example.invalid', BREVO_SENDER_NAME: 'S' } as Env;
    const r = await handle(
      new Request(ORIGIN + '/api/auth/signup', {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': freshIp() },
        body: JSON.stringify({ email: e, password: 'failing-send' }),
      }),
      failing,
      async (url) => {
        assert.equal(String(url), 'https://api.brevo.com/v3/smtp/email');
        return new Response('nope', { status: 401 });
      },
    );
    assert.deepEqual(await json(r), { status: 200, body: { ok: true } });
    assert.equal(logged.length, 1);
    assert.match(logged[0], /status 401/);
    assert.equal(logged[0].includes(e) || logged[0].includes('xkeysib'), false);
  } finally {
    console.warn = warn;
  }
});

test('no Brevo config: signup and forgot return 503, login and sessions still work', async () => {
  const e = email();
  await seedUser(db, e, 'no-mail-password');
  const c = client();
  assert.equal((await c.post('/api/auth/signup', { email: email(), password: 'no-mail-pass' })).status, 503);
  assert.equal((await c.post('/api/auth/forgot', { email: e })).status, 503);
  const login = await json(await c.post('/api/auth/login', { email: e, password: 'no-mail-password' }));
  assert.equal(login.status, 200);
  assert.equal((await c.get('/api/profile/workspace', login.body.token)).status, 200);
  assert.equal((await c.post('/api/auth/logout', {}, login.body.token)).status, 200);
});

test('Supabase backend: /api/auth/* is 404 and never reaches D1 or Brevo', async () => {
  const supabase = {
    ...env,
    SL_BACKEND: undefined,
    DB: undefined,
    SL_PROJECT_REF: 'slfixtureabcdefghijk',
    SUPABASE_URL: 'https://slfixtureabcdefghijk.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    SUPABASE_SECRET_KEY: 'sb_secret_fixture',
  } as unknown as Env;
  const inbox = new Inbox();
  const c = client({ target: supabase, inbox });
  for (const path of ['/api/auth/signup', '/api/auth/login', '/api/auth/forgot', '/api/auth/verify', '/api/auth/logout'])
    assert.equal((await c.post(path, { email: 'x@example.invalid', password: 'whatever-pw' })).status, 404, path);
  assert.equal((await c.get('/api/auth/session', 'a'.repeat(64))).status, 404);
  assert.equal(inbox.messages.length, 0);
});

test('Supabase backend: authenticate() still asks Supabase Auth with the same request and messages', async () => {
  const { authenticate } = await import('../worker/index.ts');
  const supabase = {
    ...env,
    SL_BACKEND: undefined,
    DB: undefined,
    SUPABASE_URL: 'https://slfixtureabcdefghijk.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  } as unknown as Env;
  const calls: { url: string; headers: Headers }[] = [];
  const id = '11111111-1111-4111-8111-111111111111';
  const fetcher = async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers) });
    return init && new Headers(init.headers).get('authorization') === 'Bearer good'
      ? Response.json({ id })
      : new Response('{}', { status: 401 });
  };
  const req = (auth?: string) => new Request(ORIGIN + '/api/x', { headers: auth ? { Authorization: auth } : {} });
  assert.deepEqual(await authenticate(req('Bearer good'), supabase, fetcher), { id, token: 'good' });
  assert.equal(calls[0].url, 'https://slfixtureabcdefghijk.supabase.co/auth/v1/user');
  assert.equal(calls[0].headers.get('apikey'), 'sb_publishable_fixture');
  await assert.rejects(authenticate(req('Bearer bad'), supabase, fetcher), { status: 401, message: 'Sign in again to continue.' });
  await assert.rejects(authenticate(req(), supabase, fetcher), { status: 401, message: 'Sign in required.' });
  assert.equal(calls.length, 2, 'no Supabase call without a bearer token');
});

test('a confirmed account past the set-password window gets a reset email and recovers (fake clock)', async () => {
  const inbox = new Inbox();
  const e = email();
  let now = Date.now();
  const c = client({ inbox, clock: () => now });
  await c.post('/api/auth/signup', { email: e, password: 'never-kept-pw' });
  const verified = await json(await c.post('/api/auth/verify', { token: new URL(inbox.link()).searchParams.get('token_hash') }));
  assert.equal(verified.status, 200);
  now += 16 * 60_000;
  assert.equal((await c.post('/api/auth/password', { password: 'too-late-pw' }, verified.body.token)).status, 403);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'too-late-pw' })).status, 401);
  assert.equal((await c.post('/api/auth/forgot', { email: e, language: 'en' })).status, 200);
  assert.equal(inbox.messages.length, 2);
  assert.equal(inbox.last().subject, 'Reset your Service Link password');
  const recovered = await json(await c.post('/api/auth/recover', { token: new URL(inbox.link()).searchParams.get('code') }));
  assert.equal(recovered.status, 200);
  assert.equal((await c.post('/api/auth/password', { password: 'recovered-pw' }, recovered.body.token)).status, 200);
  assert.equal((await c.post('/api/auth/login', { email: e, password: 'recovered-pw' })).status, 200);
});
