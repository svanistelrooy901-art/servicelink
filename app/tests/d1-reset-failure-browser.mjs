// D1 set-password escape hatch and reset-page flag handling in a real browser at 390px.
// 1. BM: the "Forgot password?" link on /auth/set-password shows "Lupa kata laluan?", is
//    inside the 390px viewport and leads to /forgot-password.
// 2. A reset whose password update FAILS (Worker clock moved past the 15-minute change
//    window) must keep the first-password flag: the owner still has no password, so the
//    dashboard must still send them to /auth/set-password. Only a successful update clears it.
// Same harness as d1-lockout-browser.mjs: in-process Worker over local D1, fake mailer,
// every outside request blocked.
// Run: node --experimental-strip-types tests/d1-reset-failure-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1 } from './d1-helper.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5196,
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

  async function newPage(language) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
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
    await context.addInitScript((lang) => localStorage.setItem('sl.language', lang), language);
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    return { context, page };
  }

  async function confirmNewOwner(page, email, confirmLabel) {
    await page.goto(`${origin}/signup`);
    const before = inbox.length;
    await page.locator('input[type="email"]').fill(email);
    assert.equal(await page.locator('input[type="password"]').count(), 0, 'D1 signup asks for the email only');
    await page.getByRole('button', { name: /^(Create account|Cipta akaun)$/ }).click();
    for (let i = 0; i < 100 && inbox.length === before; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(inbox.length, before + 1, 'signup mail sent');
    await page.goto(inbox.at(-1).text.split('\n').at(-1));
    await page.getByRole('button', { name: confirmLabel }).click();
    await page.waitForURL(`${origin}/auth/set-password`);
  }

  const pendingFlag = (page) =>
    page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('servicelink:d1-session:v1') ?? 'null');
      const keys = Object.keys(localStorage).filter((k) => k.startsWith('servicelink:password-setup:'));
      return { keys, values: keys.map((k) => localStorage.getItem(k)), hasSession: !!raw };
    });

  // 1. BM label on set-password: visible, inside 390px, leads to /forgot-password.
  {
    const { context, page } = await newPage('bm');
    await confirmNewOwner(page, 'bm-link@example.invalid', /Sahkan|Confirm/);
    await page.getByRole('heading', { name: 'Tetapkan kata laluan anda' }).waitFor();
    const link = page.locator('a[href$="/forgot-password"]').filter({ visible: true });
    assert.equal(await link.count(), 1, 'one visible forgot-password link on set-password (BM)');
    assert.equal((await link.textContent()).trim(), 'Lupa kata laluan?');
    const box = await link.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `link inside 390px viewport: ${JSON.stringify(box)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'no sideways scroll');
    await link.click();
    await page.waitForURL(`${origin}/forgot-password`);
    checks += 3;
    await context.close();
  }

  // 2. A failed reset keeps the first-password flag.
  {
    const { context, page } = await newPage('en');
    const email = 'reset-failure@example.invalid';
    await confirmNewOwner(page, email, 'Confirm email and sign in');
    await page.getByRole('heading', { name: 'Set your password' }).waitFor();
    let flag = await pendingFlag(page);
    assert.deepEqual(flag.values, ['pending'], 'confirm set the first-password flag');

    await page.locator('a[href$="/forgot-password"]').filter({ visible: true }).click();
    await page.waitForURL(`${origin}/forgot-password`);
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await page.getByRole('status').filter({ hasText: 'If an account exists' }).waitFor();
    await page.goto(inbox.at(-1).text.split('\n').at(-1));
    await page.waitForURL(`${origin}/auth/reset-password`);
    checks++;

    // Miss the change window: the Worker refuses the update.
    now += 16 * 60_000;
    await page.getByLabel('New password').fill('late-reset-password');
    await page.getByLabel('Confirm password').fill('late-reset-password');
    await page.getByRole('button', { name: 'Save new password' }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(new URL(page.url()).pathname, '/auth/reset-password', 'stays on reset after a failed update');
    const hash = await db.prepare('SELECT password_hash FROM sl_users WHERE email = ?1').bind(email).first('password_hash');
    assert.equal(hash, null, 'no password was stored');
    flag = await pendingFlag(page);
    assert.deepEqual(flag.values, ['pending'], 'a failed reset must not clear the first-password flag');
    checks += 2;

    // Still no password, so the dashboard must still route to set-password (if signed in).
    if (flag.hasSession) {
      await page.goto(`${origin}/dashboard`);
      await page.waitForURL((u) => ['/auth/set-password', '/login'].includes(u.pathname));
      assert.notEqual(new URL(page.url()).pathname, '/dashboard');
      checks++;
    }
    await context.close();
  }

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`D1 set-password link and failed-reset flag browser flow passed at 390px (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
