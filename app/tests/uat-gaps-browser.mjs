// Tester gap checks for the UAT fixes (11 Dec 2026), real browser on local D1 at 390px.
// Same harness as uat-d1-browser.mjs: Vite serves the app (VITE_DATA_BACKEND=d1); /api/* is
// answered in-process by the Worker's handle() over local D1, with in-memory R2/Images.
// No request leaves the machine. Fictional data only.
// Run: node --experimental-strip-types tests/uat-gaps-browser.mjs
//   9   ScrollToTop: link (PUSH) scrolls to top; Back (POP) never calls scrollTo
//   10  MediaImage: a visitor with a stale (server-revoked) session still sees public images
//       (token first, 401 falls back to the anonymous read; a 500 on the token read too)
//   P   the session token never appears in a URL; a fictional customer phone and name never
//       appear in a URL, in browser storage or in the console
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5198,
  origin = `http://127.0.0.1:${port}`;
const { db, dispose } = await localD1();
const objects = new Map();
const env = {
  SL_ENVIRONMENT: 'staging',
  SL_APP_ORIGIN: origin,
  SL_BACKEND: 'd1',
  DB: db,
  SL_TOKEN_SECRET: 'test-only-'.repeat(8),
  SL_RATE_SECRET: 'rate-test-'.repeat(8),
  SL_BOOKINGS_ENABLED: 'true',
  SL_MEDIA_ENABLED: 'true',
  MEDIA: {
    put: async (key, value) => void objects.set(key, new Uint8Array(value)),
    get: async (key) => (objects.has(key) ? { body: new Response(objects.get(key)).body } : null),
    delete: async (key) => void objects.delete(key),
  },
  IMAGES: {
    info: async () => ({ width: 100, height: 100 }),
    input: (stream) => ({
      transform: () => ({ output: async () => ({ response: () => new Response(stream) }) }),
    }),
  },
  ASSETS: { fetch: async () => new Response('unused') },
};
const noNetwork = async () => {
  throw new Error('Unexpected network request from the Worker');
};
await seedUser(db, 'gaps@example.invalid', 'gaps-password');
const slug = 'kak-solek-gaps';
const MARK = `PRIVACY-PROBE-${Math.random().toString(36).slice(2, 10)}`;
const PHONE = '0129876543';
const PHONE_STORED = '60129876543';

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    cwd: appRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      VITE_DATA_BACKEND: 'd1',
      VITE_SL_BOOKINGS_ENABLED: 'true',
      VITE_SL_MEDIA_ENABLED: 'true',
    },
  },
);
let serverError = '';
server.stderr.on('data', (d) => (serverError += d));
let browser;
let checks = 0;
const urls = [],
  outbound = [],
  pageErrors = [],
  consoleLines = [],
  mediaResponses = [];
// While set, /api/auth/session answers late, so images start before the app can drop a stale
// session (otherwise the order is a race and the token-first path may not run).
let sessionDelay = 0;
// While set, a media read that carries a bearer token answers 500 (a server hiccup on the
// signed-in check) without reaching the Worker.
let bearerMedia500 = false;

async function newContext(language) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    urls.push(url);
    if (url.startsWith(`${origin}/api/`)) {
      if (sessionDelay && url === `${origin}/api/auth/session`)
        await new Promise((r) => setTimeout(r, sessionDelay));
      if (
        bearerMedia500 &&
        url.startsWith(`${origin}/api/media/`) &&
        request.headers().authorization
      ) {
        mediaResponses.push({ status: 500, auth: 'bearer' });
        return route
          .fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' })
          .catch(() => {});
      }
      const body = request.postDataBuffer();
      let response;
      try {
        response = await handle(
          new Request(url, {
            method: request.method(),
            headers: await request.allHeaders(),
            ...(body && !['GET', 'HEAD'].includes(request.method()) ? { body } : {}),
          }),
          env,
          noNetwork,
        );
      } catch {
        return route.abort().catch(() => {});
      }
      if (url.startsWith(`${origin}/api/media/`))
        mediaResponses.push({
          status: response.status,
          auth: request.headers().authorization ? 'bearer' : 'anonymous',
        });
      return route
        .fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        })
        .catch(() => {});
    }
    if (!url.startsWith(origin) && !url.startsWith('data:')) {
      outbound.push(url);
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript((lang) => {
    localStorage.setItem('sl.language', lang);
    // Record every window.scrollTo call (ScrollToTop is the only caller in the app).
    window.__scrolls = [];
    const original = window.scrollTo.bind(window);
    window.scrollTo = (...args) => {
      window.__scrolls.push(JSON.stringify(args));
      return original(...args);
    };
  }, language);
  return context;
}
function watch(page) {
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => consoleLines.push(m.text()));
}
const png = (text, width = 200) => QRCode.toBuffer(text, { width, margin: 2 });

try {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(origin);
      break;
    } catch {
      if (server.exitCode !== null) throw new Error(serverError);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });

  // ---------- owner: fictional profile with an uploaded portrait and banner, published ----------
  const ownerContext = await newContext('en');
  const owner = await ownerContext.newPage();
  watch(owner);
  await owner.goto(`${origin}/login`);
  await owner.getByLabel('Email').fill('gaps@example.invalid');
  await owner.getByLabel('Password').fill('gaps-password');
  await owner.getByRole('button', { name: 'Sign In' }).click();
  await owner.waitForURL(`${origin}/dashboard`);
  const token = await owner.evaluate(
    () => JSON.parse(localStorage.getItem('servicelink:d1-session:v1')).token,
  );
  await owner.evaluate(
    async (d) => {
      const t = JSON.parse(localStorage.getItem('servicelink:d1-session:v1')).token;
      const r = await fetch('/api/profile/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ action: 'save', revision: 0, draft: d, snapshot: null }),
      });
      if (!r.ok) throw new Error(`seed failed ${r.status}`);
    },
    { ...makeupProfile(slug), name: 'Kak Solek Gaps', whatsapp: '60123456789' },
  );
  await owner.goto(`${origin}/dashboard/profile`);
  await owner
    .locator('.photo-editor input[type="file"]')
    .setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: await png('PORTRAIT') });
  await owner.locator('.editor-avatar img:not(.media-loading)').waitFor();
  await owner.waitForFunction(() => !document.querySelector('input[type="file"][disabled]'));
  await owner
    .getByLabel('Banner image file')
    .setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: await png('BANNER', 640) });
  await owner.waitForFunction(() => !document.querySelector('input[type="file"][disabled]'));
  await owner.locator('.profile-banner-image:not(.media-loading)').first().waitFor();
  await owner.getByRole('button', { name: 'Save draft', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Draft saved' }).waitFor();
  await owner.goto(`${origin}/dashboard/availability`);
  const form = owner.locator('form.booking-settings');
  await form.waitFor();
  await form.getByLabel('Let customers request a booking').check();
  for (const box of await form.locator('.hours-row input[type="checkbox"]').all())
    await box.check();
  await form.getByLabel('Bank name', { exact: true }).fill('Demo Bank');
  await form.getByLabel('Account holder', { exact: true }).fill('FICTIONAL TEST ONLY');
  await form.getByLabel('Account number', { exact: true }).fill('DEMO-DO-NOT-PAY');
  await form
    .getByRole('button', { name: 'Save availability & payment details', exact: true })
    .click();
  await owner
    .getByRole('status')
    .filter({ hasText: 'Availability and payment instructions saved' })
    .waitFor();
  await owner.goto(`${origin}/dashboard/preview`);
  await owner.getByRole('button', { name: 'Publish profile', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Profile published' }).waitFor();

  // ---------- item 10: stale session (well-formed, unexpired locally, unknown to the server) ----------
  const staleContext = await newContext('en');
  await staleContext.addInitScript(() =>
    localStorage.setItem(
      'servicelink:d1-session:v1',
      JSON.stringify({
        token: 'f'.repeat(64),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        user: { id: '99999999-9999-4999-8999-999999999999' },
      }),
    ),
  );
  const stale = await staleContext.newPage();
  watch(stale);
  mediaResponses.length = 0;
  sessionDelay = 3000;
  await stale.goto(`${origin}/p/${slug}`);
  await stale.locator('.profile-banner-image:not(.media-loading)').waitFor({ timeout: 15000 });
  assert.equal(
    await stale.locator('img.media-failed').count(),
    0,
    'no failed images (stale session)',
  );
  assert.ok(
    mediaResponses.some((r) => r.auth === 'bearer' && r.status === 401),
    'stale token was tried first and refused',
  );
  assert.ok(
    mediaResponses.some((r) => r.auth === 'anonymous' && r.status === 200),
    'then the anonymous public read succeeded',
  );
  // Same visitor, but the signed-in media read fails with a 500: still falls back to anonymous.
  mediaResponses.length = 0;
  bearerMedia500 = true;
  const hiccup = await staleContext.newPage();
  watch(hiccup);
  await hiccup.goto(`${origin}/p/${slug}`);
  await hiccup.locator('.profile-banner-image:not(.media-loading)').waitFor({ timeout: 15000 });
  assert.equal(
    await hiccup.locator('img.media-failed').count(),
    0,
    'no failed images (500 on the signed-in read)',
  );
  assert.ok(
    mediaResponses.some((r) => r.auth === 'bearer' && r.status === 500),
    'token was tried first and the server answered 500',
  );
  assert.ok(
    mediaResponses.some((r) => r.auth === 'anonymous' && r.status === 200),
    'then the anonymous public read succeeded after the 500',
  );
  bearerMedia500 = false;
  sessionDelay = 0;
  checks++;
  await staleContext.close();

  // ---------- item 9: PUSH scrolls to top, POP does not call scrollTo ----------
  const customerContext = await newContext('en');
  const customer = await customerContext.newPage();
  watch(customer);
  await customer.goto(`${origin}/p/${slug}`);
  await customer.locator('.profile-banner-image:not(.media-loading)').waitFor();
  const book = customer.getByRole('link', { name: 'Request booking', exact: true }).last();
  await book.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  assert.ok((await customer.evaluate(() => scrollY)) > 200, 'profile is scrolled');
  await customer.evaluate(() => (window.__scrolls.length = 0));
  await book.evaluate((el) => el.click());
  await customer.waitForURL(/\/book/);
  await customer.getByLabel('Preferred date', { exact: true }).waitFor();
  assert.deepEqual(
    await customer.evaluate(() => window.__scrolls),
    ['[0,0]'],
    'PUSH scrolls to top once',
  );
  assert.equal(await customer.evaluate(() => scrollY), 0);
  await customer.evaluate(() => (window.__scrolls.length = 0));
  await customer.goBack();
  await customer.waitForURL(`${origin}/p/${slug}`);
  await customer.getByRole('link', { name: 'Request booking', exact: true }).last().waitFor();
  await customer.waitForTimeout(500);
  assert.deepEqual(
    await customer.evaluate(() => window.__scrolls),
    [],
    'Back (POP) leaves scroll to the browser',
  );
  await customer.goForward();
  await customer.getByLabel('Preferred date', { exact: true }).waitFor();
  await customer.waitForTimeout(300);
  assert.deepEqual(
    await customer.evaluate(() => window.__scrolls),
    [],
    'Forward (POP) leaves scroll to the browser',
  );
  checks++;

  // ---------- privacy probe: fictional customer name/phone, session token ----------
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + 3 * 86400000));
  await customer.getByLabel('Preferred date', { exact: true }).fill(date);
  await customer.getByLabel('Preferred start time').selectOption('09:00');
  await customer.getByLabel('Service state / territory').selectOption('my-07');
  await customer.getByLabel('Service district / zone').selectOption('my-07-04');
  await customer.getByLabel('Your name', { exact: true }).fill(MARK);
  await customer.getByLabel('Mobile number', { exact: true }).fill(PHONE);
  await customer
    .getByLabel('I agree to share these details with this provider to handle my booking.')
    .check();
  await customer.getByRole('button', { name: 'Send booking request', exact: true }).click();
  await customer.waitForURL(/\/booking\//);
  await customer.getByText('Awaiting provider', { exact: true }).waitFor();
  const storage = await customer.evaluate(
    () =>
      JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie,
  );
  for (const secret of [MARK, PHONE, PHONE_STORED])
    assert.equal(storage.includes(secret), false, 'customer details not in browser storage');
  await owner.goto(`${origin}/dashboard/bookings`);
  await owner.getByRole('heading', { name: MARK, exact: true }).waitFor();
  await owner.getByText('+60 12-987 6543', { exact: true }).waitFor();
  for (const url of urls) {
    assert.equal(url.includes(token), false, 'session token never in a URL');
    for (const secret of [MARK, PHONE, PHONE_STORED])
      assert.equal(url.includes(secret), false, 'customer details never in a URL');
  }
  for (const line of consoleLines) {
    assert.equal(line.includes(token), false, 'session token never logged');
    for (const secret of [MARK, PHONE, PHONE_STORED])
      assert.equal(line.includes(secret), false, 'customer details never logged');
  }
  checks++;
  await customerContext.close();
  await ownerContext.close();

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`UAT gap browser checks passed (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
