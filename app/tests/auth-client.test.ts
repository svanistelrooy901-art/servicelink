// src/lib/authClient.ts: Supabase builds make exactly the Supabase Auth calls the pages made
// before; D1 builds use /api/auth/* and keep the session in localStorage.
// Loaded through Vite's SSR loader (like session-token.test.ts) with a recording Supabase stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type Plugin } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const g = globalThis as any;

const stubSupabase: Plugin = {
  name: 'stub-supabase',
  enforce: 'pre',
  resolveId(id, importer) {
    if (importer?.includes('/src/') && /(^|\/)supabase$/.test(id)) return '\0stub-supabase';
  },
  load(id) {
    if (id === '\0stub-supabase')
      return `export function getSupabaseClient() { return globalThis.__supabaseStub; }`;
  },
};

async function load(backend: string) {
  const saved = { ...process.env };
  Object.assign(process.env, { VITE_DATA_BACKEND: backend });
  const envDir = mkdtempSync(join(tmpdir(), 'sl-env-'));
  const server = await createServer({
    root,
    configFile: false,
    envDir,
    logLevel: 'silent',
    plugins: [stubSupabase],
    resolve: { alias: { '@': join(root, 'src') } },
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const close = async () => {
    await server.close();
    rmSync(envDir, { recursive: true, force: true });
    process.env = saved;
  };
  try {
    return {
      client: await server.ssrLoadModule('/src/lib/authClient.ts'),
      session: await server.ssrLoadModule('/src/lib/session.ts'),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

test('Supabase mode: same Supabase Auth calls and arguments as before', async () => {
  const calls: [string, unknown[]][] = [];
  const rec =
    (name: string, result: unknown) =>
    async (...args: unknown[]) => {
      calls.push([name, args]);
      return result;
    };
  const auth = {
    signUp: rec('signUp', { error: null }),
    resetPasswordForEmail: rec('resetPasswordForEmail', { error: null }),
    exchangeCodeForSession: rec('exchangeCodeForSession', { data: { user: { id: 'u1' } }, error: null }),
    updateUser: rec('updateUser', { error: null }),
    getUser: rec('getUser', { data: { user: { id: 'u1' } }, error: null }),
  };
  g.__supabaseStub = { auth };
  g.window = { location: { origin: 'https://sl.example.invalid' }, addEventListener() {}, removeEventListener() {} };
  const m = await load('supabase');
  try {
    await m.client.signUp('a@example.invalid', 'password-1');
    await m.client.resetPasswordForEmail('a@example.invalid');
    assert.equal(await m.client.exchangeRecoveryCode('code-1'), 'u1');
    await m.client.updatePassword('password-2');
    assert.equal(await m.client.currentUserId(), 'u1');
    assert.equal(m.client.callbackAuth(), auth, 'the callback page gets the Supabase auth client itself');
    assert.deepEqual(calls, [
      ['signUp', [{ email: 'a@example.invalid', password: 'password-1', options: { emailRedirectTo: 'https://sl.example.invalid/auth/callback' } }]],
      ['resetPasswordForEmail', ['a@example.invalid', { redirectTo: 'https://sl.example.invalid/auth/recovery' }]],
      ['exchangeCodeForSession', ['code-1']],
      ['updateUser', [{ password: 'password-2' }]],
      ['getUser', []],
    ]);
    const failure = { message: 'boom' };
    auth.signUp = async () => ({ error: failure });
    await assert.rejects(m.client.signUp('a@example.invalid', 'x'), (e) => e === failure);
    auth.updateUser = async () => ({ error: failure });
    await assert.rejects(m.client.updatePassword('x'), (e) => e === failure);
    auth.exchangeCodeForSession = async () => ({ data: { user: null }, error: null });
    await assert.rejects(m.client.exchangeRecoveryCode('c'), /Invalid recovery session|Sesi pemulihan/);
  } finally {
    await m.close();
    delete g.__supabaseStub;
    delete g.window;
  }
});

test('D1 mode: uses /api/auth/*, stores the session, and never touches Supabase', async () => {
  g.__supabaseStub = new Proxy({}, { get: () => { throw new Error('Supabase must not be used in D1 mode'); } });
  const storage = memoryStorage();
  g.localStorage = storage;
  const listeners: unknown[] = [];
  g.window = { location: { origin: 'https://sl.example.invalid' }, addEventListener: (...a: unknown[]) => listeners.push(a), removeEventListener() {} };
  const requests: { url: string; method: string; auth: string | null; body: any }[] = [];
  const token = 'b'.repeat(64);
  const session = { token, expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'd1-user', email: 'a@example.invalid' } };
  const realFetch = g.fetch;
  g.fetch = async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    requests.push({ url, method: init.method!, auth: headers.get('authorization'), body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url === '/api/auth/recover' || url === '/api/auth/verify') return Response.json(session);
    if (url === '/api/auth/session') return Response.json({ user: session.user, expiresAt: session.expiresAt });
    if (url === '/api/auth/password' && init.body && JSON.parse(String(init.body)).password === 'short')
      return Response.json({ error: 'Use at least 8 characters.' }, { status: 400 });
    return Response.json({ ok: true });
  };
  const m = await load('d1');
  try {
    assert.equal(await m.session.getAccessToken(), null);
    await m.client.signUp('a@example.invalid');
    await m.client.signUp('b@example.invalid', 'never-sent-pw');
    await m.client.resetPasswordForEmail('a@example.invalid');
    assert.deepEqual(requests.map((r) => [r.url, r.method, r.body]), [
      ['/api/auth/signup', 'POST', { email: 'a@example.invalid', language: 'bm' }],
      ['/api/auth/signup', 'POST', { email: 'b@example.invalid', language: 'bm' }],
      ['/api/auth/forgot', 'POST', { email: 'a@example.invalid', language: 'bm' }],
    ]);
    assert.equal(await m.client.exchangeRecoveryCode('c'.repeat(64)), 'd1-user');
    assert.deepEqual(requests.at(-1)!.body, { token: 'c'.repeat(64) });
    assert.equal(await m.session.getAccessToken(), token, 'recovery signs in');
    await m.client.updatePassword('password-2');
    assert.deepEqual(requests.at(-1), { url: '/api/auth/password', method: 'POST', auth: `Bearer ${token}`, body: { password: 'password-2' } });
    await assert.rejects(m.client.updatePassword('short'), { message: 'Use at least 8 characters.' });
    assert.equal(await m.client.currentUserId(), 'd1-user');
    assert.equal(requests.at(-1)!.auth, `Bearer ${token}`);

    storage.data.clear();
    const auth = m.client.callbackAuth();
    assert.deepEqual(await auth.getSession(), { data: { session: null }, error: null });
    const verified = await auth.verifyOtp({ token_hash: 'd'.repeat(64), type: 'email' });
    assert.deepEqual(verified, { data: { user: session.user }, error: null });
    assert.deepEqual(requests.at(-1)!.body, { token: 'd'.repeat(64) });
    assert.deepEqual(await auth.getSession(), { data: { session: { user: session.user } }, error: null });
    for (const r of [await auth.getUser('x'), await auth.exchangeCodeForSession('x'), await auth.verifyOtp({ token_hash: 'x', type: 'invite' })])
      assert.ok(r.error && !r.data.user, 'invites and code links are Supabase-only');

    storage.setItem('servicelink:d1-session:v1', JSON.stringify({ ...session, expiresAt: new Date(Date.now() - 1).toISOString() }));
    assert.equal(await m.session.getAccessToken(), null, 'expired sessions are ignored');
  } finally {
    await m.close();
    g.fetch = realFetch;
    delete g.__supabaseStub;
    delete g.localStorage;
    delete g.window;
  }
});
