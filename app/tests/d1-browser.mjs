// D1 sign-in in a real browser. Vite serves the app with VITE_DATA_BACKEND=d1 and every
// /api/* request is answered in-process by the Worker's handle() over a local D1 (workerd),
// with a fake mailer. No request leaves the machine; nothing is deployed.
// Run: node --experimental-strip-types tests/d1-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';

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
const deps = { mailer: async (m) => void inbox.push(m) };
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
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 1000 : 844 },
    });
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

    // 1. Seeded confirmed account: login → dashboard → save profile → sign out → owner API 401.
    await page.goto(`${origin}/dashboard`);
    await page.waitForURL(`${origin}/login`);
    await page.getByLabel('Email').fill('seeded@example.invalid');
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' }).waitFor();
    checks++;
    await page.getByLabel('Password').fill('seeded-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(`${origin}/dashboard`);
    await page.getByRole('heading', { name: /Welcome/ }).waitFor();
    checks++;
    const token = await storedToken();
    assert.match(token, /^[0-9a-f]{64}$/);
    await page.reload();
    await page.getByRole('heading', { name: /Welcome/ }).waitFor();
    checks++; // the stored session survives a reload
    await page.goto(`${origin}/dashboard/profile`);
    const name = `D1 Provider ${width}`;
    await page.getByLabel('Display name').fill(name);
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Draft saved' }).waitFor();
    await page.reload();
    await page.getByLabel('Display name').waitFor();
    assert.equal(await page.getByLabel('Display name').inputValue(), name);
    checks++;
    const ownerId = await db
      .prepare('SELECT id FROM sl_users WHERE email = ?1')
      .bind('seeded@example.invalid')
      .first('id');
    const saved = await db
      .prepare('SELECT draft FROM sl_workspaces WHERE user_id = ?1')
      .bind(ownerId)
      .first('draft');
    assert.equal(JSON.parse(saved).name, name);
    checks++;
    assert.equal(await ownerStatus(token), 200);
    await signOut();
    assert.equal(await storedToken(), null);
    assert.equal(await ownerStatus(token), 401);
    checks += 2;
    await page.goto(`${origin}/dashboard`);
    await page.waitForURL(`${origin}/login`);
    checks++;

    // 2. Signup → emailed link → confirm page (POST, not on load) → set password → dashboard.
    //    Signup keeps no password, so the confirmed owner sets one before the dashboard.
    const email = `new-${width}@example.invalid`;
    await page.goto(`${origin}/signup`);
    await page.getByLabel('Email').fill(email);
    //    D1 signup asks for the email only, with the helper text under it; no password is sent.
    assert.equal(await page.locator('input[type="password"]').count(), 0, 'no password field on D1 signup');
    await page
      .getByText("We'll email you a link. Open it to confirm your email and set your password.")
      .waitFor();
    const signupRequest = page.waitForRequest((r) => r.url().endsWith('/api/auth/signup'));
    await page.getByRole('button', { name: 'Create account' }).click();
    assert.deepEqual(Object.keys((await signupRequest).postDataJSON()).sort(), ['email', 'language']);
    await page.getByRole('status').filter({ hasText: 'Check your email' }).waitFor();
    const confirm = inbox.at(-1);
    assert.equal(confirm.to, email);
    assert.equal(confirm.subject, 'Confirm your Service Link account', 'app language is passed');
    const link = confirm.text.split('\n').at(-1);
    assert.ok(link.startsWith(`${origin}/auth/callback?type=signup&token_hash=`));
    checks++;
    await page.goto(link);
    await page.getByRole('button', { name: 'Confirm email and sign in' }).waitFor();
    assert.equal(await storedToken(), null, 'opening the link alone does not sign in');
    await page.getByRole('button', { name: 'Confirm email and sign in' }).click();
    await page.waitForURL(`${origin}/auth/set-password`);
    await page.getByRole('heading', { name: 'Set your password' }).waitFor();
    await page.goto(`${origin}/dashboard`);
    await page.waitForURL(`${origin}/auth/set-password`);
    await page.getByLabel('New password').fill('first-password');
    await page.getByLabel('Confirm password').fill('first-password');
    await page.getByRole('button', { name: 'Continue to Service Link' }).click();
    await page.waitForURL(`${origin}/dashboard`);
    await page.getByRole('heading', { name: /Welcome/ }).waitFor();
    checks++;
    await signOut();
    await page.goto(link);
    await page.getByRole('button', { name: 'Confirm email and sign in' }).click();
    await page.getByRole('alert').filter({ hasText: 'already been used' }).waitFor();
    checks++;

    // 3. Forgot → recovery link → choose new password → dashboard; old password refused.
    await page.goto(`${origin}/forgot-password`);
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await page.getByRole('status').filter({ hasText: 'If an account exists' }).waitFor();
    const reset = inbox.at(-1);
    assert.equal(reset.subject, 'Reset your Service Link password');
    await page.goto(reset.text.split('\n').at(-1));
    await page.waitForURL(`${origin}/auth/reset-password`);
    await page.getByLabel('New password').fill('changed-password');
    await page.getByLabel('Confirm password').fill('changed-password');
    await page.getByRole('button', { name: 'Save new password' }).click();
    await page.waitForURL(`${origin}/dashboard`);
    checks++;
    await signOut();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('first-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' }).waitFor();
    await page.getByLabel('Password').fill('changed-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(`${origin}/dashboard`);
    checks++;
    await signOut();
    await context.close();
  }
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`D1 sign-in browser flow passed (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
