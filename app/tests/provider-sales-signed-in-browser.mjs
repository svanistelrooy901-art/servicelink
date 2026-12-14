// Provider sales page, signed-in branch on local D1 (the browser-local demo has no signed-in
// user): marketplace and /for-providers header links go to /for-providers and /login when
// signed out, and to /dashboard after sign-in. Fictional seeded user, no outbound requests.
// Run: node --experimental-strip-types tests/provider-sales-signed-in-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5208,
  origin = `http://127.0.0.1:${port}`;
const { db, dispose } = await localD1();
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
const noNetwork = async () => {
  throw new Error('Unexpected network request from the Worker');
};
await seedUser(db, 'sales@example.invalid', 'sales-password');

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    cwd: appRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VITE_DATA_BACKEND: 'd1' },
  },
);
let browser;
let checks = 0;
const pageErrors = [],
  outbound = [];
try {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(origin);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox'],
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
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
  const headerLink = () => page.locator('header.public-header a.btn-secondary');

  // Signed out.
  await page.goto(`${origin}/marketplace`);
  await page.locator('.market-hero').waitFor();
  assert.equal(await headerLink().getAttribute('href'), '/for-providers');
  await page.goto(`${origin}/for-providers`);
  await page.getByRole('link', { name: 'Sign In', exact: true }).waitFor();
  assert.equal(await headerLink().getAttribute('href'), '/login');
  checks += 2;

  // Signed in.
  await page.goto(`${origin}/login`);
  await page.getByLabel('Email').fill('sales@example.invalid');
  await page.getByLabel('Password').fill('sales-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.waitForURL(`${origin}/dashboard`);
  await page.goto(`${origin}/marketplace`);
  await page.locator('.market-hero').waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector('header.public-header a.btn-secondary')?.getAttribute('href') ===
      '/dashboard',
    null,
    { timeout: 5000 },
  );
  checks++;
  await page.goto(`${origin}/for-providers`);
  const workspace = page.getByRole('link', { name: 'Provider workspace', exact: true });
  await workspace.waitFor();
  assert.equal(await workspace.getAttribute('href'), '/dashboard');
  await workspace.click();
  await page.waitForURL(`${origin}/dashboard`);
  checks += 2;

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`${checks} provider sales signed-in checks passed (local D1, 390px).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
