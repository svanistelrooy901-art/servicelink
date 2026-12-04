// Supabase-mode signup confirmation in a real browser: confirming a signup link must go
// straight to the dashboard and must not force a password setup (Supabase keeps the signup
// password; only D1 sends a newly confirmed owner to /auth/set-password).
// Vite serves the app with VITE_DATA_BACKEND=supabase and a fixture project; every
// *.supabase.co request is answered by a stub; any other outside request is blocked.
// Run: node tests/supabase-callback-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5197,
  origin = `http://127.0.0.1:${port}`;
const ref = 'slcallbackfixture';
const supabase = `https://${ref}.supabase.co`;
const userId = '11111111-2222-4333-8444-555555555555';
const user = {
  id: userId,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'supabase-owner@example.invalid',
  email_confirmed_at: '2026-12-07T01:00:00Z',
  app_metadata: { provider: 'email' },
  user_metadata: {},
  created_at: '2026-12-07T01:00:00Z',
};
const session = () => ({
  access_token: 'fixture-access-token',
  refresh_token: 'fixture-refresh-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user,
});

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    cwd: appRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      VITE_DATA_BACKEND: 'supabase',
      VITE_SUPABASE_URL: supabase,
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
      VITE_SL_PROJECT_REF: ref,
      VITE_SL_BOOKINGS_ENABLED: 'false',
    },
  },
);
let serverError = '';
server.stderr.on('data', (d) => (serverError += d));
let browser;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(origin);
      ready = true;
      break;
    } catch {
      if (server.exitCode !== null) throw new Error(serverError);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  assert.ok(ready, 'Vite started');
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const outbound = [];
  const verifyCalls = [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === supabase) {
      const json = (body, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
          body: JSON.stringify(body),
        });
      if (request.method() === 'OPTIONS') return json({});
      if (url.pathname === '/auth/v1/verify') {
        verifyCalls.push(request.postDataJSON());
        return json(session());
      }
      if (url.pathname === '/auth/v1/user') return json(user);
      if (url.pathname.startsWith('/rest/v1/')) return json(url.pathname.includes('/rpc/') ? null : []);
      return json({ message: 'not stubbed' }, 404);
    }
    if (url.origin !== origin && !request.url().startsWith('data:')) {
      outbound.push(request.url());
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(() => localStorage.setItem('sl.language', 'en'));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(`${origin}/auth/callback?type=signup&token_hash=fixture-token-hash`);
  await page.getByRole('button', { name: 'Confirm email and sign in' }).click();
  await page.waitForURL((u) => ['/dashboard', '/auth/set-password'].includes(u.pathname));
  assert.equal(new URL(page.url()).pathname, '/dashboard', 'Supabase signup confirm goes to the dashboard');
  assert.equal(
    await page.evaluate((id) => localStorage.getItem(`servicelink:password-setup:${id}`), userId),
    null,
    'no password setup is forced in Supabase mode',
  );
  assert.equal(verifyCalls.length, 1);
  assert.equal(verifyCalls[0].token_hash, 'fixture-token-hash');
  assert.deepEqual(outbound, [], 'no request outside the app and the stubbed Supabase project');
  assert.deepEqual(pageErrors, []);
  console.log('Supabase signup callback browser flow passed at 390px (stubbed Supabase, no outbound requests).');
} finally {
  await browser?.close();
  server.kill();
}
