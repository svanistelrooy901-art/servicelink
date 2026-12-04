// D1 first-password lockout path in a real browser at 390px: a newly confirmed owner who
// misses the 15-minute set-password window (driven Worker clock) is refused, recovers
// through forgot password, sets a password, signs in, and after sign-out the old session
// gets 401 from the owner API. Same harness as d1-browser.mjs: in-process Worker over local
// D1, fake mailer, every outside request blocked.
// Run: node --experimental-strip-types tests/d1-lockout-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5198,
  origin = `http://127.0.0.1:${port}`;
const { db, dispose } = await localD1();
const inbox = [];
const env = {
  SL_ENVIRONMENT: 'staging',
  SL_APP_ORIGIN: origin,
  SL_BACKEND: 'd1',
  DB: db,
  SL_TOKEN_SECRET: 'test-only-'.repeat(8),
  SL_RATE_SECRET: 'rate-test-'.repeat(8),
  SL_BOOKINGS_ENABLED: 'false',
  SL_MEDIA_ENABLED: 'false',
  ASSETS: { fetch: async () => new Response('unused') },
};
let now = Date.now();
const deps = { mailer: async (m) => void inbox.push(m), clock: () => now };
const noNetwork = async () => {
  throw new Error('Unexpected network request from the Worker');
};
await seedUser(db, 'seeded@example.invalid', 'seeded-password');

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    cwd: appRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VITE_DATA_BACKEND: 'd1', VITE_SL_BOOKINGS_ENABLED: 'false' },
  },
);
let serverError = '';
server.stderr.on('data', (d) => (serverError += d));
let browser;
let checks = 0;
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
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });
  const pageErrors = [],
    outbound = [];
  const width = 390;
  {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = request.url();
      if (url.startsWith(`${origin}/api/`)) {
        const body = request.postDataBuffer();
        const response = await handle(
          new Request(url, {
            method: request.method(),
            headers: await request.allHeaders(),
            ...(body && !['GET', 'HEAD'].includes(request.method()) ? { body } : {}),
          }),
          env,
          noNetwork,
          deps,
        );
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      }
      if (!url.startsWith(origin) && !url.startsWith('data:')) {
        outbound.push(url);
        return route.abort();
      }
      return route.continue();
    });
    await context.addInitScript(() => localStorage.setItem('sl.language', 'en'));
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    const signOut = async () => {
      await page
        .getByRole('button', { name: 'Sign out', exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await page.waitForURL(`${origin}/login`);
    };
    const storedToken = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('servicelink:d1-session:v1') ?? 'null')?.token ?? null,
      );
    const ownerStatus = (token) =>
      page.evaluate(
        async (t) =>
          (await fetch('/api/profile/workspace', { headers: { Authorization: `Bearer ${t}` } }))
            .status,
        token,
      );

    const email = 'lockout-390@example.invalid';
    await page.goto(`${origin}/signup`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('signup-password');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('status').filter({ hasText: 'Check your email' }).waitFor();
    await page.goto(inbox.at(-1).text.split('\n').at(-1));
    await page.getByRole('button', { name: 'Confirm email and sign in' }).click();
    await page.waitForURL(`${origin}/auth/set-password`);
    const verifyToken = await storedToken();
    assert.match(verifyToken, /^[0-9a-f]{64}$/);
    checks++;

    // Miss the window: 16 minutes later the first password is refused.
    now += 16 * 60_000;
    await page.getByLabel('New password').fill('too-late-password');
    await page.getByLabel('Confirm password').fill('too-late-password');
    await page.getByRole('button', { name: 'Continue to Service Link' }).click();
    await page.getByRole('alert').filter({ hasText: 'Sign in again' }).waitFor();
    const hash = await db.prepare('SELECT password_hash FROM sl_users WHERE email = ?1').bind(email).first('password_hash');
    assert.equal(hash, null, 'no password was stored');
    await page.goto(`${origin}/dashboard`);
    await page.waitForURL(`${origin}/auth/set-password`);
    checks++; // the dashboard still forces set-password

    // The stuck owner has no password, so /login just bounces back to set-password.
    // The page itself must offer a way out: a forgot-password link, or sign out.
    await page.goto(`${origin}/login`);
    await page.waitForURL(`${origin}/auth/set-password`);
    await page.getByRole('heading', { name: 'Set your password' }).waitFor();
    const forgotLink = page.locator('a[href$="/forgot-password"]').filter({ visible: true });
    const signOutButton = page.getByRole('button', { name: 'Sign out', exact: true }).filter({ visible: true });
    if (await forgotLink.count()) {
      await forgotLink.first().click();
    } else {
      assert.ok(await signOutButton.count(), 'set-password offers neither a forgot-password link nor sign out: the owner is stuck');
      await signOutButton.first().click();
      await page.waitForURL(`${origin}/login`);
      await page.locator('a[href$="/forgot-password"]').first().click();
    }
    await page.waitForURL(`${origin}/forgot-password`);
    checks++;

    // Recover: forgot password → reset link → new password → dashboard, with no second prompt.
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await page.getByRole('status').filter({ hasText: 'If an account exists' }).waitFor();
    const reset = inbox.at(-1);
    assert.equal(reset.to, email);
    assert.equal(reset.subject, 'Reset your Service Link password');
    await page.goto(reset.text.split('\n').at(-1));
    await page.waitForURL((u) => ['/auth/reset-password', '/auth/set-password'].includes(u.pathname));
    const landed = new URL(page.url()).pathname;
    await page.getByLabel('New password').fill('recovered-password');
    await page.getByLabel('Confirm password').fill('recovered-password');
    await page
      .getByRole('button', { name: landed === '/auth/reset-password' ? 'Save new password' : 'Continue to Service Link' })
      .click();
    await page.waitForURL(`${origin}/dashboard`);
    await page.getByRole('heading', { name: /Welcome/ }).waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`after saving the recovered password the owner is at ${page.url()}, not the dashboard`);
    });
    checks++;
    assert.equal(await ownerStatus(verifyToken), 401, 'the stale verify session was signed out by the password change');
    checks++;

    // Sign out → owner API 401 → sign in with the recovered password → dashboard.
    const recoveredToken = await storedToken();
    await signOut();
    assert.equal(await ownerStatus(recoveredToken), 401);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('too-late-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' }).waitFor();
    await page.getByLabel('Password').fill('recovered-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(`${origin}/dashboard`);
    const loginToken = await storedToken();
    assert.equal(await ownerStatus(loginToken), 200);
    await signOut();
    assert.equal(await ownerStatus(loginToken), 401);
    checks += 2;
    await context.close();
  }
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`D1 lockout recovery browser flow passed at 390px (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
