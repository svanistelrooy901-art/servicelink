// Tester gap test (step 7): BM walk at 390px on local D1 — signup, overview, profile,
// availability, bookings card; state-aware empty Requests message incl. enabled+unpublished.
// Run: node --experimental-strip-types tests/bm-walk-390-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const qa = fileURLToPath(new URL('../qa-output/bm-walk/', import.meta.url));
await mkdir(qa, { recursive: true });
const port = 5189,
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
  // In-memory R2 and a pass-through Images binding (the browser already sends WebP).
  MEDIA: {
    put: async (key, value) => void objects.set(key, new Uint8Array(value)),
    get: async (key) => (objects.has(key) ? { body: new Response(objects.get(key)).body } : null),
    delete: async (key) => void objects.delete(key),
  },
  IMAGES: {
    info: async () => ({ width: 100, height: 100 }),
    input: (stream) => ({
      transform: () => ({
        output: async () => ({ response: () => new Response(stream) }),
      }),
    }),
  },
  ASSETS: { fetch: async () => new Response('unused') },
};
const noNetwork = async () => {
  throw new Error('Unexpected network request from the Worker');
};
await seedUser(db, 'walk@example.invalid', 'walk-password');
const slug = 'kak-solek-walk';

const myDate = (v) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(v));
const bookingDate = myDate(Date.now() + 3 * 86400000);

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
// Ready only when OUR Vite process prints its own address. "Something answers on the
// port" is not enough: a stale leftover server would make this script test old code.
const ready = new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(
    () => reject(new Error(`Vite did not report ${origin} within 30s:\n${out}${serverError}`)),
    30_000,
  );
  server.stdout.on('data', (d) => {
    out += d;
    if (out.replace(/\x1b\[[0-9;]*m/g, '').includes(`${origin}/`)) {
      clearTimeout(timer);
      resolve();
    }
  });
  server.once('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`Vite exited (${code}) before it was ready:\n${out}${serverError}`));
  });
});
ready.catch(() => {});
let browser;
let checks = 0;
const pageErrors = [],
  outbound = [];

async function newContext(width, language, height = 844) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(`${origin}/api/`)) {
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
  await context.addInitScript((lang) => localStorage.setItem('sl.language', lang), language);
  return context;
}
function watch(page) {
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  return consoleErrors;
}

// Banned English product words must not be visible anywhere in the BM UI (text or labels).
const BANNED = /\b(MVP|gateway|membership|headline)\b|CUSTOMER REQUEST|MANUAL ENTRY/i;
const TAGLINE_BM =
  'Satu pelan. Semua ciri disertakan. 45 hari percubaan percuma untuk penyedia baharu.';
async function noEnglishJargon(page, where) {
  const leaks = await page.evaluate((re) => {
    const rx = new RegExp(re, 'i');
    const out = [];
    const text = document.body.innerText;
    if (rx.test(text)) out.push('text: ' + text.match(rx)[0]);
    for (const el of document.querySelectorAll('[placeholder],[aria-label],[title],[alt]'))
      for (const a of ['placeholder', 'aria-label', 'title', 'alt']) {
        const v = el.getAttribute(a);
        if (v && rx.test(v)) out.push(`${a}: ${v}`);
      }
    return out;
  }, BANNED.source);
  assert.deepEqual(leaks, [], `English jargon visible on ${where}`);
  assert.equal(await page.locator('html').getAttribute('lang'), 'ms', `BM active on ${where}`);
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `no horizontal overflow on ${where}`,
  );
  checks++;
}
const OLD_HINT_BM =
  'Belum ada tempahan dalam paparan ini. Aktifkan permintaan tempahan dalam Ketersediaan dan terbitkan profil anda.';
const NEW_REQUESTS_BM =
  'Tiada permintaan baharu buat masa ini. Permintaan pelanggan baharu akan dipaparkan di sini.';
async function emptyBookingsSays(page, text) {
  const empty = page.locator('.empty-booking');
  await empty
    .getByText(text, { exact: true })
    .waitFor({ timeout: 8000 })
    .catch(async (e) => {
      await page.screenshot({ path: `${qa}fail.png`, fullPage: true });
      console.error((await page.locator('main').innerText()).slice(0, 3000));
      throw e;
    });
  for (const other of [OLD_HINT_BM, NEW_REQUESTS_BM, 'Belum ada tempahan dalam paparan ini.'])
    if (other !== text)
      assert.equal(await empty.getByText(other, { exact: true }).count(), 0, other);
  checks++;
}

try {
  await ready;
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });

  const ownerContext = await newContext(390, 'bm');
  const owner = await ownerContext.newPage();
  const ownerConsole = watch(owner);

  // Signup (BM, 390px): approved wording, pricing figures unchanged.
  await owner.goto(`${origin}/signup`);
  await owner.getByText(TAGLINE_BM, { exact: true }).waitFor();
  const signupText = await owner.locator('body').innerText();
  // The pricing card's renewal toggle replaced the old "Perbaharui pada RM29.70 ..." line.
  for (const s of [
    'RM49 untuk tahun pertama anda',
    'Bayar RM29.70 setiap 3 bulan',
    'Bayar terus melalui pindahan bank atau QR — tiada kad diperlukan untuk mula percubaan anda.',
    'Percubaan 45 hari anda bermula sebaik sahaja anda mengesahkan emel anda.',
  ])
    assert.ok(signupText.includes(s), s);
  assert.ok(!/14 hari/.test(signupText), 'superseded offers are gone');
  // Handover section 3: no monthly plan. RM9.90 may appear only as the quarterly
  // calculation (RM29.70 ÷ 3), with "/bulan" and the quarterly line in the same block.
  const nineNinety = (s) => (s.match(/RM9\.90/g) ?? []).length;
  const paired = (await owner.locator('.pricing-headline').allInnerTexts()).filter(
    (h) => h.includes('/bulan') && h.includes('Bayar RM29.70 setiap 3 bulan'),
  );
  assert.equal(
    nineNinety(signupText),
    paired.reduce((n, h) => n + nineNinety(h), 0),
    'RM9.90 only appears next to /bulan and "Bayar RM29.70 setiap 3 bulan"',
  );
  await noEnglishJargon(owner, '/signup');
  await owner.screenshot({ path: `${qa}signup-bm-390.png`, fullPage: true });

  // Sign in and seed a fictional, unpublished draft.
  await owner.goto(`${origin}/login`);
  await owner.getByLabel('Emel').fill('walk@example.invalid');
  await owner.getByLabel('Kata laluan').fill('walk-password');
  await owner.getByRole('button', { name: 'Log masuk' }).click();
  await owner.waitForURL(`${origin}/dashboard`);
  await owner.evaluate(
    async (d) => {
      const token = JSON.parse(localStorage.getItem('servicelink:d1-session:v1')).token;
      const r = await fetch('/api/profile/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'save', revision: 0, draft: d, snapshot: null }),
      });
      if (!r.ok) throw new Error(`seed failed ${r.status}`);
    },
    { ...makeupProfile(slug), name: 'Kak Solek Walk', whatsapp: '60123456789' },
  );

  // Dashboard overview.
  await owner.goto(`${origin}/dashboard`);
  // The membership panel replaces the old static plan card.
  await owner
    .locator('.membership-panel')
    .getByText('Percubaan percuma anda tamat pada', { exact: false })
    .waitFor();
  const overview = await owner.locator('body').innerText();
  assert.ok(overview.includes('WhatsApp kami — bayar RM49 untuk 1 tahun'), 'first-year option');
  assert.ok(!/RM9\.90|14 hari/.test(overview), 'superseded offers are gone');
  await noEnglishJargon(owner, '/dashboard');
  await owner.screenshot({ path: `${qa}overview-bm-390.png`, fullPage: true });

  // Profile.
  await owner.goto(`${origin}/dashboard/profile`);
  await owner.getByText('Tajuk ringkas anda', { exact: false }).first().waitFor();
  await noEnglishJargon(owner, '/dashboard/profile');

  // Bookings: requests off, profile unpublished -> old hint.
  await owner.goto(`${origin}/dashboard/bookings`);
  await emptyBookingsSays(owner, OLD_HINT_BM);

  // Availability: enable requests and hours (profile still unpublished).
  await owner.goto(`${origin}/dashboard/availability`);
  const form = owner.locator('form.booking-settings');
  await form.waitFor();
  await owner
    .getByText(
      'Pindahan bank atau QR anda sudah memadai. Akaun gerbang pembayaran ialah pilihan.',
      { exact: true },
    )
    .waitFor();
  await form.getByLabel('Benarkan pelanggan memohon tempahan').check();
  for (const box of await form.locator('.hours-row input[type="checkbox"]').all())
    await box.check();
  await form.getByLabel('Nama bank', { exact: true }).fill('Demo Bank');
  await form.getByLabel('Nama pemegang akaun', { exact: true }).fill('FICTIONAL TEST ONLY');
  await form.getByLabel('Nombor akaun', { exact: true }).fill('DEMO-DO-NOT-PAY');
  await form
    .getByRole('button', { name: 'Simpan ketersediaan & maklumat bayaran', exact: true })
    .click();
  await owner
    .getByRole('status')
    .filter({ hasText: 'Ketersediaan dan arahan bayaran disimpan' })
    .waitFor();
  await noEnglishJargon(owner, '/dashboard/availability');
  await owner.screenshot({ path: `${qa}availability-bm-390.png`, fullPage: true });

  // Enabled but NOT published -> still the old hint (gap: guards the `!published` half).
  await owner.getByRole('link', { name: 'Tempahan', exact: true }).click();
  await emptyBookingsSays(owner, OLD_HINT_BM);

  // Publish -> enabled + published, empty Requests -> new message.
  await owner.goto(`${origin}/dashboard/preview`);
  await owner.getByRole('button', { name: 'Terbitkan profil', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Profil diterbitkan' }).waitFor();
  await owner.getByRole('link', { name: 'Tempahan', exact: true }).click();
  await emptyBookingsSays(owner, NEW_REQUESTS_BM);

  // Customer (EN) sends a request.
  const customerContext = await newContext(390, 'en');
  const customer = await customerContext.newPage();
  watch(customer);
  await customer.goto(`${origin}/p/${slug}/book`);
  await customer.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
  await customer.getByLabel('Preferred start time').selectOption('09:00');
  await customer.getByLabel('Service state / territory').selectOption('my-07');
  await customer.getByLabel('Service district / zone').selectOption('my-07-04');
  await customer.getByLabel('Your name', { exact: true }).fill('Demo Walk Guest');
  await customer.getByLabel('Mobile number', { exact: true }).fill('0120000000');
  await customer
    .getByLabel('I agree to share these details with this provider to handle my booking.')
    .check();
  await customer.getByRole('button', { name: 'Send booking request', exact: true }).click();
  await customer.waitForURL(/\/booking\//);

  // Owner Bookings card in BM: eyebrow translated, no English jargon.
  await owner.reload();
  await owner.getByRole('heading', { name: 'Demo Walk Guest', exact: true }).waitFor();
  await owner
    .locator('.eyebrow')
    .filter({ hasText: /· PERMINTAAN PELANGGAN$/ })
    .waitFor();
  await noEnglishJargon(owner, '/dashboard/bookings (card)');
  await owner.screenshot({ path: `${qa}bookings-card-bm-390.png`, fullPage: true });

  // Accept -> Requests tab empty -> new message, not the old hint.
  await owner.getByLabel('Deposit (RM)', { exact: true }).fill('0');
  await owner.getByRole('button', { name: 'Terima & tempah slot', exact: true }).click();
  await emptyBookingsSays(owner, NEW_REQUESTS_BM);
  await noEnglishJargon(owner, '/dashboard/bookings (empty requests)');

  // Manual entry (form filled in EN), card read back in BM: REKOD MANUAL.
  await owner.getByRole('button', { name: 'English', exact: true }).click();
  await owner.getByRole('button', { name: 'Add phone / WhatsApp booking', exact: true }).click();
  const manual = owner.locator('.manual-booking');
  await manual.getByLabel('Total price (RM)', { exact: true }).fill('50');
  await manual.getByLabel('Deposit (RM)', { exact: true }).fill('0');
  await manual.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
  const times = manual.getByLabel('Preferred start time');
  const lastTime = await times.locator('option').last().getAttribute('value');
  await times.selectOption(lastTime);
  await manual.getByLabel('Service district / zone').selectOption('my-07-04');
  await manual.getByLabel('Customer name', { exact: true }).fill('Demo Walk Manual');
  await manual.getByLabel('Mobile number', { exact: true }).fill('0120000001');
  await manual
    .getByLabel('I confirm the customer agreed to this booking and these details.')
    .check();
  await manual.getByRole('button', { name: 'Add accepted manual booking', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Manual booking added' }).waitFor();
  await owner.getByRole('button', { name: 'Bahasa Melayu', exact: true }).click();
  await owner.locator('.booking-filters button').nth(3).click();
  await owner.getByRole('heading', { name: 'Demo Walk Manual', exact: true }).waitFor();
  await owner
    .locator('.eyebrow')
    .filter({ hasText: /· REKOD MANUAL$/ })
    .waitFor();
  await noEnglishJargon(owner, '/dashboard/bookings (all, manual card)');
  await owner.locator('.booking-filters button').nth(0).click();
  await emptyBookingsSays(owner, NEW_REQUESTS_BM);

  // Disable requests -> old hint again.
  await owner.getByRole('link', { name: 'Ketersediaan', exact: true }).click();
  await owner
    .locator('form.booking-settings')
    .getByLabel('Benarkan pelanggan memohon tempahan')
    .uncheck();
  await owner
    .getByRole('button', { name: 'Simpan ketersediaan & maklumat bayaran', exact: true })
    .click();
  await owner
    .getByRole('status')
    .filter({ hasText: 'Ketersediaan dan arahan bayaran disimpan' })
    .waitFor();
  await owner.getByRole('link', { name: 'Tempahan', exact: true }).click();
  await emptyBookingsSays(owner, OLD_HINT_BM);

  assert.deepEqual(ownerConsole, []);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`BM 390px walk passed (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  // Wait for our server to really exit, so the next run never finds it still on the port.
  if (server.exitCode === null && server.signalCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await exited;
  }
  await dispose();
}
