// Membership in the browser, BM at 390px on local D1 (fictional data, fake payment config):
// trial panel with bank/QR/WhatsApp, non-admin refused on the admin page, expired panel and
// publish refusal, the public profile staying listed with booking switched off, an admin
// grant (confirm text, row update), renewal options afterwards, and the EN WhatsApp text.
// Run: node --experimental-strip-types tests/membership-390-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const qa = fileURLToPath(new URL('../qa-output/membership/', import.meta.url));
await mkdir(qa, { recursive: true });
const port = 5191,
  origin = `http://127.0.0.1:${port}`;
const DAY = 86_400_000;
const { db, dispose } = await localD1();
// A real 1x1 PNG, standing in for the payment QR (fictional).
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const objects = new Map([['sl-membership/payment-qr', { body: png, type: 'image/png' }]]);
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
  MEDIA: {
    get: async (key) => {
      const o = objects.get(key);
      return o ? { body: new Response(o.body).body, httpMetadata: { contentType: o.type } } : null;
    },
    head: async (key) => {
      const o = objects.get(key);
      return o ? { httpMetadata: { contentType: o.type } } : null;
    },
  },
  ASSETS: { fetch: async () => new Response('unused') },
};
const noNetwork = async () => {
  throw new Error('Unexpected network request from the Worker');
};

// Fictional provider (published, bookings on) and a separate admin account.
const slug = 'kak-solek-member';
const providerId = await seedUser(db, 'member@example.invalid', 'member-password');
const adminId = await seedUser(db, 'admin@example.invalid', 'admin-password');
await db.prepare('UPDATE sl_users SET is_admin = 1 WHERE id = ?1').bind(adminId).run();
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
const reference = `SLM-${providerId.replaceAll('-', '').slice(0, 8).toUpperCase()}`;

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
  consoleErrors = [],
  outbound = [];

async function newContext(language) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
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
    if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      outbound.push(url);
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript((lang) => localStorage.setItem('sl.language', lang), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  return page;
}
async function fits(page, where) {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `no horizontal overflow on ${where}`,
  );
  checks++;
}
async function signIn(page, email, password) {
  await page.goto(`${origin}/login`);
  await page.getByLabel('Emel').fill(email);
  await page.getByLabel('Kata laluan').fill(password);
  await page.getByRole('button', { name: 'Log masuk' }).click();
  await page.waitForURL(`${origin}/dashboard`);
}
const panel = (page) => page.locator('.membership-panel');
const payLinks = (page) => panel(page).locator('a.membership-pay');
const waText = (href) => new URL(href).searchParams.get('text');

// Exactly one WhatsApp CTA (link or disabled button), with this label and message amount.
async function oneCta(page, label, amount) {
  const ctas = panel(page).locator('.membership-pay');
  assert.equal(await ctas.count(), 1, `exactly one WhatsApp CTA (${label})`);
  assert.equal((await ctas.innerText()).trim(), label);
  assert.equal(
    waText(await ctas.getAttribute('href')),
    `Hai, saya nak bayar keahlian Service Link saya. Nama: ${profile.name}. Rujukan: ${reference}. Jumlah: ${amount}.`,
  );
  checks++;
}
const headlineText = async (card, sel) =>
  (await card.locator(`.pricing-headline ${sel}`).innerText()).trim();

try {
  await ready;
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });

  // 1. Trial provider (BM): panel, payment details, QR, first-year WhatsApp link.
  const provider = await newContext('bm');
  await signIn(provider, 'member@example.invalid', 'member-password');
  await panel(provider).getByText('Percubaan percuma anda tamat pada', { exact: false }).waitFor();
  assert.ok(await panel(provider).locator('.membership-badge.status-trial').isVisible());
  assert.equal(
    (await panel(provider).locator('.membership-badge').innerText()).trim(),
    'Percubaan percuma',
  );
  const trialText = await panel(provider).innerText();
  for (const s of [
    'Perbaharui keahlian anda',
    `Pindahkan ke akaun bank kami atau imbas kod QR di bawah, kemudian hantar bukti pembayaran kepada kami melalui WhatsApp bersama rujukan ini: ${reference}.`,
    'Rujukan anda',
    'Example Bank',
    'FICTIONAL TEST ONLY',
    'DEMO-DO-NOT-PAY',
  ])
    assert.ok(trialText.includes(s), s);
  await panel(provider).getByRole('img', { name: 'Imbas untuk bayar' }).waitFor();
  await panel(provider)
    .locator('figcaption')
    .getByText('Imbas untuk bayar', { exact: true })
    .waitFor();
  assert.equal(await payLinks(provider).count(), 1);
  const first = payLinks(provider).first();
  assert.equal((await first.innerText()).trim(), 'WhatsApp kami — bayar RM49 untuk 1 tahun');
  const firstHref = await first.getAttribute('href');
  assert.ok(firstHref.startsWith('https://wa.me/60120000000?text='), firstHref);
  assert.equal(
    waText(firstHref),
    `Hai, saya nak bayar keahlian Service Link saya. Nama: ${profile.name}. Rujukan: ${reference}. Jumlah: RM49.`,
  );
  assert.ok(!/RM9\.90|14 hari/.test(await provider.locator('body').innerText()));
  // Never paid: the RM49 card only. No toggle, no renewal figures, no monthly unit.
  const firstCard = panel(provider).locator('.pricing-card');
  assert.equal(await firstCard.count(), 1);
  assert.equal(
    await firstCard.locator('.pricing-toggle, .pricing-unit, .pricing-saving').count(),
    0,
  );
  assert.equal(await headlineText(firstCard, '.pricing-amount'), 'RM49');
  assert.ok(!/RM29\.70|RM99|\/bulan/.test(await firstCard.innerText()), 'no renewal on first year');
  await oneCta(provider, 'WhatsApp kami — bayar RM49 untuk 1 tahun', 'RM49');
  assert.equal(await provider.getByRole('link', { name: 'Keahlian penyedia' }).count(), 0);
  await fits(provider, 'dashboard (trial)');
  await provider.screenshot({ path: `${qa}trial-bm-390.png`, fullPage: true });

  // Non-admin on the admin URL: refused by the server, plain approved text.
  await provider.goto(`${origin}/dashboard/admin/memberships`);
  await provider.getByText('Anda tiada akses ke halaman ini.', { exact: true }).waitFor();
  assert.equal(await provider.locator('table').count(), 0);
  await fits(provider, 'admin page (non-admin)');
  checks++;

  // 2. Lapse (verified 60 days ago): expired panel, publish refused in BM.
  await db
    .prepare('UPDATE sl_users SET email_verified_at = ?2 WHERE id = ?1')
    .bind(providerId, Date.now() - 60 * DAY)
    .run();
  await provider.goto(`${origin}/dashboard`);
  await panel(provider)
    .getByText(
      'Keahlian anda telah tamat. Anda tidak boleh terima tempahan baharu atau terbitkan profil sehingga anda perbaharui. Tempahan sedia ada anda masih ada di sini.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    (await panel(provider).locator('.membership-badge').innerText()).trim(),
    'Tamat tempoh',
  );
  await fits(provider, 'dashboard (expired)');
  await provider.screenshot({ path: `${qa}expired-bm-390.png`, fullPage: true });
  await provider.goto(`${origin}/dashboard/preview`);
  await provider.getByRole('button', { name: 'Terbitkan kemas kini', exact: true }).click();
  await provider
    .getByRole('alert')
    .filter({
      hasText:
        'Keahlian Service Link anda telah tamat. Perbaharui untuk terima tempahan baharu atau terbitkan profil.',
    })
    .waitFor();
  await fits(provider, 'preview (publish refused)');
  await provider.screenshot({ path: `${qa}publish-refused-bm-390.png`, fullPage: true });

  // 3. Customer: the profile stays listed; the booking form is switched off.
  const customer = await newContext('bm');
  await customer.goto(`${origin}/p/${slug}`);
  await customer.getByRole('heading', { name: profile.name }).first().waitFor();
  await customer.goto(`${origin}/p/${slug}/book`);
  await customer
    .getByText(
      'Penyedia servis ini tidak menerima tempahan baharu buat masa ini. Sila semak semula kemudian.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await customer.locator('form.booking-form').count(), 0);
  await fits(customer, 'booking page (blocked provider)');
  await customer.screenshot({ path: `${qa}customer-blocked-bm-390.png`, fullPage: true });

  // 4. Admin grants 12 months: nav entry, table, confirm text, row becomes active.
  const admin = await newContext('bm');
  await signIn(admin, 'admin@example.invalid', 'admin-password');
  await admin.getByRole('link', { name: 'Keahlian penyedia' }).click();
  await admin.getByRole('heading', { name: 'Keahlian penyedia' }).waitFor();
  const headers = await admin.locator('thead th').allInnerTexts();
  for (const h of ['Status', 'Akses sehingga', 'Rujukan']) assert.ok(headers.includes(h), h);
  const row = admin.locator('tbody tr').filter({ hasText: reference });
  await row.waitFor();
  assert.ok(await row.locator('.membership-badge.status-expired').isVisible());
  await fits(admin, 'admin page');
  await admin.screenshot({ path: `${qa}admin-bm-390.png`, fullPage: true });
  let dialogText = '';
  admin.once('dialog', async (d) => {
    dialogText = d.message();
    await d.accept();
  });
  await row.getByRole('button', { name: '+12 bulan', exact: true }).click();
  await row.locator('.membership-badge.status-active').waitFor();
  assert.match(
    dialogText,
    new RegExp(`^Beri 12 bulan kepada ${profile.name}\\? Akses baharu sehingga: .+\\.$`),
  );
  // Cancelling the confirm grants nothing.
  admin.once('dialog', (d) => d.dismiss());
  await row.getByRole('button', { name: '+3 bulan', exact: true }).click();
  const grants = await db
    .prepare('SELECT count(*) AS n FROM sl_membership_grants WHERE user_id = ?1')
    .bind(providerId)
    .first('n');
  assert.equal(grants, 1);
  checks++;

  // 5. Provider is active again with renewal options; customers can book again.
  await provider.goto(`${origin}/dashboard`);
  await panel(provider).getByText('Keahlian anda aktif sehingga', { exact: false }).waitFor();
  assert.equal((await panel(provider).locator('.membership-badge').innerText()).trim(), 'Aktif');
  // The renewal toggle starts on "every 3 months" and shows one WhatsApp CTA at a time;
  // a renewal never shows the RM49 first-year promo.
  const renewalCard = panel(provider).locator('.pricing-card');
  assert.ok(!(await renewalCard.innerText()).includes('RM49'), 'no RM49 on renewal');
  const renewals = async () => (await payLinks(provider).allInnerTexts()).map((s) => s.trim());
  assert.deepEqual(await renewals(), ['WhatsApp kami — bayar RM29.70 untuk 3 bulan']);
  await provider.screenshot({ path: `${qa}active-bm-390.png`, fullPage: true });
  const yearly = renewalCard.locator('.pricing-toggle button').filter({ hasText: 'Setahun' });
  await yearly.click();
  assert.equal(await yearly.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await renewals(), ['WhatsApp kami — bayar RM99 untuk 1 tahun']);
  await fits(provider, 'dashboard (renewal, yearly)');
  await provider.screenshot({ path: `${qa}active-yearly-bm-390.png`, fullPage: true });
  await renewalCard.locator('.pricing-toggle button').filter({ hasText: 'Setiap 3 bulan' }).click();
  assert.deepEqual(await renewals(), ['WhatsApp kami — bayar RM29.70 untuk 3 bulan']);
  // Each toggle state: headline, exactly one CTA, and the right amount in the WhatsApp text.
  assert.equal(await renewalCard.count(), 1);
  assert.equal(await renewalCard.locator('.pricing-promo').count(), 0, 'no promo on renewal');
  const quarter = renewalCard
    .locator('.pricing-toggle button')
    .filter({ hasText: 'Setiap 3 bulan' });
  for (const [button, amount, unit, payline, label, wa] of [
    [
      yearly,
      'RM99',
      '/tahun',
      'Bayar RM99 sekali setahun',
      'WhatsApp kami — bayar RM99 untuk 1 tahun',
      'RM99',
    ],
    [
      quarter,
      'RM9.90',
      '/bulan',
      'Bayar RM29.70 setiap 3 bulan',
      'WhatsApp kami — bayar RM29.70 untuk 3 bulan',
      'RM29.70',
    ],
  ]) {
    await button.click();
    assert.equal(await headlineText(renewalCard, '.pricing-amount'), amount);
    assert.equal(await headlineText(renewalCard, '.pricing-unit'), unit);
    assert.equal(await headlineText(renewalCard, '.pricing-payline'), payline);
    assert.equal(await renewalCard.locator('.pricing-saving').count(), amount === 'RM99' ? 1 : 0);
    assert.ok(!(await renewalCard.innerText()).includes('RM49'), 'no RM49 on renewal');
    await oneCta(provider, label, wa);
  }
  // RM9.90 only inside the headline that also holds /bulan and the quarterly pay line.
  const count = (s) => (s.match(/RM9\.90/g) ?? []).length;
  const paired = (await provider.locator('.pricing-headline').allInnerTexts()).filter(
    (h) => h.includes('/bulan') && h.includes('Bayar RM29.70 setiap 3 bulan'),
  );
  assert.equal(
    count(await provider.locator('body').innerText()),
    paired.reduce((n, h) => n + count(h), 0),
    'dashboard: RM9.90 only beside /bulan and "Bayar RM29.70 setiap 3 bulan"',
  );
  checks++;
  await customer.reload();
  await customer.locator('form.booking-form').waitFor();
  checks++;

  // 6. The WhatsApp message follows the UI language (EN).
  await provider.getByRole('button', { name: 'English', exact: true }).click();
  await panel(provider).getByText('Your membership is active until', { exact: false }).waitFor();
  const enHref = await payLinks(provider).first().getAttribute('href');
  assert.equal(
    waText(enHref),
    `Hi, I'd like to pay for my Service Link membership. Name: ${profile.name}. Reference: ${reference}. Amount: RM29.70.`,
  );
  checks++;

  // The browser logs the expected refusals (non-admin admin list, lapsed publish) as 403s.
  const forbidden = /status of 403 \(Forbidden\)/;
  assert.ok(
    consoleErrors.some((e) => forbidden.test(e)),
    'the 403 refusals happened',
  );
  assert.deepEqual(
    consoleErrors.filter((e) => !forbidden.test(e)),
    [],
  );
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`Membership 390px browser test passed (${checks} checks, no outbound requests).`);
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
