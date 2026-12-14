// Tester gap checks for the membership UI, BM at 390px on local D1 (fictional data):
// the grace-period panel (badge and "few more days" sentence) with customers still able to
// book, no QR request when no QR is configured, and a blocked provider's own manual-booking form still showing (the customer-facing
// "not accepting" notice is for the public form only; the server refuses the manual write).
// Run: node --experimental-strip-types tests/membership-gaps-390-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5192,
  origin = `http://127.0.0.1:${port}`;
const DAY = 86_400_000;
const NOT_ACCEPTING_BM =
  'Penyedia servis ini tidak menerima tempahan baharu buat masa ini. Sila semak semula kemudian.';
const { db, dispose } = await localD1();
const env = {
  SL_ENVIRONMENT: 'staging',
  SL_APP_ORIGIN: origin,
  SL_BACKEND: 'd1',
  DB: db,
  SL_TOKEN_SECRET: 'test-only-'.repeat(8),
  SL_RATE_SECRET: 'rate-test-'.repeat(8),
  SL_BOOKINGS_ENABLED: 'true',
  // Fake payment configuration: never real values.
  SL_MEMBERSHIP_BANK_NAME: 'Example Bank',
  SL_MEMBERSHIP_ACCOUNT_NAME: 'FICTIONAL TEST ONLY',
  SL_MEMBERSHIP_ACCOUNT_NUMBER: 'DEMO-DO-NOT-PAY',
  SL_MEMBERSHIP_WHATSAPP: '012-000 0000',
  ASSETS: { fetch: async () => new Response('unused') },
};
const noNetwork = async () => {
  throw new Error('Unexpected network request from the Worker');
};

// Fictional provider confirmed 48 days ago: trial ended 3 days ago, inside the 7-day grace.
const slug = 'kak-solek-grace';
const providerId = await seedUser(
  db,
  'grace@example.invalid',
  'grace-password',
  Date.now() - 48 * DAY,
);
const profile = makeupProfile(slug);
await db
  .prepare('INSERT INTO sl_workspaces(user_id, draft, revision, saved_at) VALUES (?1, ?2, 1, ?3)')
  .bind(providerId, JSON.stringify(profile), Date.now())
  .run();
await db
  .prepare(
    'INSERT INTO sl_public_profiles(user_id, slug, profile, published_at) VALUES (?1, ?2, ?3, ?4)',
  )
  .bind(providerId, slug, JSON.stringify(profile), Date.now())
  .run();
const weekly = Array.from({ length: 7 }, (_, d) => ({
  day: d,
  enabled: true,
  start: '08:00',
  end: '20:00',
}));
await db
  .prepare(
    'INSERT INTO sl_booking_settings(user_id, enabled, weekly, payment_details) VALUES (?1, 1, ?2, ?3)',
  )
  .bind(
    providerId,
    JSON.stringify(weekly),
    JSON.stringify({
      bankName: 'Demo Bank',
      accountName: 'Demo',
      accountNumber: '0',
      instructions: '',
      qrPhoto: '',
    }),
  )
  .run();

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    cwd: appRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VITE_DATA_BACKEND: 'd1', VITE_SL_BOOKINGS_ENABLED: 'true' },
  },
);
let serverError = '';
server.stderr.on('data', (d) => (serverError += d));
let browser;
let checks = 0;
const pageErrors = [],
  outbound = [],
  qrRequests = [];

async function newContext() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(`${origin}/api/membership/qr`)) qrRequests.push(url);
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
    if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      outbound.push(url);
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(() => localStorage.setItem('sl.language', 'bm'));
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  return page;
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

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

  // 1. Grace: its own badge and the "few more days" sentence, never the expired text.
  const provider = await newContext();
  await provider.goto(`${origin}/login`);
  await provider.getByLabel('Emel').fill('grace@example.invalid');
  await provider.getByLabel('Kata laluan').fill('grace-password');
  await provider.getByRole('button', { name: 'Log masuk' }).click();
  await provider.waitForURL(`${origin}/dashboard`);
  const panel = provider.locator('.membership-panel');
  await panel.locator('.membership-badge.status-grace').waitFor();
  const text = await panel.innerText();
  assert.match(
    text,
    /Keahlian anda tamat pada .+\. Anda masih ada akses penuh untuk beberapa hari lagi — perbaharui sekarang supaya tidak terputus\./,
  );
  assert.ok(!text.includes('Keahlian anda telah tamat.'), 'not the expired sentence');
  const badge = (await panel.locator('.membership-badge').innerText()).trim();
  assert.notEqual(badge, 'Active');
  assert.notEqual(badge, 'Tamat tempoh');
  assert.ok(await fits(provider), 'grace dashboard fits 390px');
  // No payment QR is configured (no MEDIA binding): the panel never asks for it.
  assert.equal(await panel.locator('.membership-qr').count(), 0);
  assert.deepEqual(qrRequests, [], 'no QR request when none is configured');
  checks++;

  // Customers can still book a provider in grace.
  const customer = await newContext();
  await customer.goto(`${origin}/p/${slug}/book`);
  await customer.locator('form.booking-form').waitFor();
  assert.equal(await customer.getByText(NOT_ACCEPTING_BM, { exact: true }).count(), 0);
  checks++;

  // 2. Past grace: the provider's own manual-booking form still shows (no customer notice).
  await db
    .prepare('UPDATE sl_users SET email_verified_at = ?2 WHERE id = ?1')
    .bind(providerId, Date.now() - 60 * DAY)
    .run();
  await provider.goto(`${origin}/dashboard/bookings`);
  await provider.getByRole('button', { name: 'Tambah tempahan telefon / WhatsApp' }).click();
  const manual = provider.locator('.manual-booking');
  await manual.locator('form.booking-form').waitFor();
  assert.equal(await manual.getByText(NOT_ACCEPTING_BM, { exact: true }).count(), 0);
  assert.ok(await fits(provider), 'manual form fits 390px');
  checks++;
  // The public form for the same provider is off.
  await customer.reload();
  await customer.getByText(NOT_ACCEPTING_BM, { exact: true }).waitFor();
  assert.equal(await customer.locator('form.booking-form').count(), 0);
  checks++;

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`Membership gap 390px browser test passed (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
