// src/lib/d1Auth.ts session handling: a session the Worker refuses (401) is forgotten,
// other failures keep it, and sign-out always forgets it locally even if the Worker is down.
// Plain globals stand in for the browser (localStorage, window, fetch); no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const g = globalThis as any;
const KEY = 'servicelink:d1-session:v1';
const data = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, String(v)),
  removeItem: (k: string) => void data.delete(k),
};
g.window = { addEventListener() {}, removeEventListener() {} };
const { d1Auth, readD1Session } = await import('../src/lib/d1Auth.ts');

const session = () => ({
  token: 'a'.repeat(64),
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  user: { id: 'u-1' },
});
const respond = (status: number, body: unknown = {}) => {
  g.fetch = async () => Response.json(body, { status });
};

test('check(): a 401 from the Worker clears the stored session; a 503 keeps it', async () => {
  data.set(KEY, JSON.stringify(session()));
  respond(503, { error: 'Service Link is temporarily unavailable.' });
  await assert.rejects(d1Auth.check(), { status: 503 });
  assert.ok(readD1Session(), 'an outage does not sign the provider out');
  respond(401, { error: 'Sign in again to continue.' });
  assert.equal(await d1Auth.check(), null);
  assert.equal(data.has(KEY), false, 'the refused session is removed from storage');
});

test('logout(): forgets the session locally even when the Worker call fails', async () => {
  data.set(KEY, JSON.stringify(session()));
  let called = '';
  g.fetch = async (url: string, init: RequestInit) => {
    called = `${init.method} ${url} ${new Headers(init.headers).get('authorization')}`;
    throw new TypeError('offline');
  };
  await assert.rejects(d1Auth.logout());
  assert.equal(called, `POST /api/auth/logout Bearer ${'a'.repeat(64)}`);
  assert.equal(data.has(KEY), false);
  assert.equal(readD1Session(), null);
});
