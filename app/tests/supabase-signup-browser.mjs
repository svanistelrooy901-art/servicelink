// Supabase-mode signup in a real browser at 390px: the form still asks for a password, shows
// no D1 email-only helper, and the password reaches Supabase Auth's /signup call.
// Gap test for the D1 email-only signup change (SignupPage.tsx / authClient.ts): nothing else
// covers the Supabase branch, so passing `undefined` or hiding the field there went unnoticed.
// Vite serves VITE_DATA_BACKEND=supabase with a fixture project; *.supabase.co is stubbed and
// every other outside request is blocked. Fictional data only.
// Run: node tests/supabase-signup-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5198,
  origin = `http://127.0.0.1:${port}`;
const ref = 'slsignupfixture';
const supabase = `https://${ref}.supabase.co`;
const helper = "We'll email you a link. Open it to confirm your email and set your password.";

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
    ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const signups = [],
    outbound = [],
    pageErrors = [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(origin)) return route.continue();
    if (url.startsWith(`${supabase}/auth/v1/signup`)) {
      signups.push(request.postDataJSON());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: '11111111-2222-4333-8444-666666666666', email: 'new-owner@example.invalid' }),
      });
    }
    if (url.startsWith(supabase)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    outbound.push(url);
    return route.abort();
  });
  await context.addInitScript(() => localStorage.setItem('sl.language', 'en'));
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(`${origin}/signup`);
  await page.getByLabel('Email').waitFor();
  assert.equal(await page.locator('input[type="password"]').count(), 1, 'Supabase signup keeps its password field');
  checks++;
  assert.equal(await page.getByText(helper, { exact: true }).count(), 0, 'no D1 email-only helper in Supabase mode');
  checks++;
  assert.equal(await page.getByLabel('Email').getAttribute('aria-describedby'), null, 'no D1 helper reference');
  checks++;
  await page.getByLabel('Email').fill('new-owner@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('fictional-pass-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('status').filter({ hasText: 'Check your email' }).waitFor();
  assert.equal(signups.length, 1, 'one Supabase signup call');
  assert.equal(signups[0].email, 'new-owner@example.invalid');
  assert.equal(signups[0].password, 'fictional-pass-1', 'the typed password reaches Supabase');
  checks++;
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no overflow at 390px');
  checks++;
  assert.deepEqual(outbound, []);
  assert.deepEqual(pageErrors, []);
  checks++;
  await context.close();
  console.log(`Supabase signup browser flow passed at 390px (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
}
