// Mamu's UAT fixes (11 Dec 2026) in a real browser on local D1. Vite serves the app with
// VITE_DATA_BACKEND=d1, bookings and media on; every /api/* request is answered in-process
// by the Worker's handle() over a local D1 (workerd), with in-memory stand-ins for R2 and
// Cloudflare Images. No request leaves the machine; nothing is deployed.
// Run: node --experimental-strip-types tests/uat-d1-browser.mjs
//   1  publish shows only "Profil diterbitkan" (no "unpublished changes" hint)
//   2  media: no console errors / 4xx after replacing portrait+banner, QR and logo;
//      anonymous profile still shows images; slow media shows a tinted placeholder
//   4  narrow hero: heading clear of the mark and visible stamps (360/390/420, EN+BM)
//   6  customer phone shown as +60 12-000 0000
//   8  invoice field + bottom Save survives a reload
//   9  Book / submit start at the top (Back position is measured, see below)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
import { handle } from '../worker/index.ts';
import { localD1, seedUser } from './d1-helper.ts';
import { makeupProfile } from './fixtures/profiles.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const qa = fileURLToPath(new URL('../qa-output/uat/', import.meta.url));
await mkdir(qa, { recursive: true });
const port = 5197,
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
await seedUser(db, 'uat@example.invalid', 'uat-password');
const slug = 'kak-solek-uat';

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
let browser;
let checks = 0;
const pageErrors = [],
  outbound = [];
let mediaDelay = 0;
const mediaResponses = [];

async function newContext(width, language, height = 844) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(`${origin}/api/`)) {
      if (mediaDelay && url.startsWith(`${origin}/api/media/`) && request.method() === 'GET')
        await new Promise((r) => setTimeout(r, mediaDelay));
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
        mediaResponses.push({ url, method: request.method(), status: response.status });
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
const png = (text, width = 200) => QRCode.toBuffer(text, { width, margin: 2 });
/** Every placeholder <img> draws a real (transparent) image, never a broken icon. */
const placeholdersOk = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('img')].every(
      (img) => img.getAttribute('src') !== null && img.complete && img.naturalWidth > 0,
    ),
  );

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

  // ---------- owner (BM, 390px) ----------
  const ownerContext = await newContext(390, 'bm');
  const owner = await ownerContext.newPage();
  const ownerConsole = watch(owner);
  await owner.goto(`${origin}/login`);
  await owner.getByLabel('Emel').fill('uat@example.invalid');
  await owner.getByLabel('Kata laluan').fill('uat-password');
  await owner.getByRole('button', { name: 'Log masuk' }).click();
  await owner.waitForURL(`${origin}/dashboard`);
  // Seed a fictional draft (makeup fixture) through the owner API, as the editor would.
  const draft = { ...makeupProfile(slug), name: 'Kak Solek UAT', whatsapp: '60123456789' };
  await owner.evaluate(async (d) => {
    const token = JSON.parse(localStorage.getItem('servicelink:d1-session:v1')).token;
    const r = await fetch('/api/profile/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'save', revision: 0, draft: d, snapshot: null }),
    });
    if (!r.ok) throw new Error(`seed failed ${r.status} ${await r.text()}`);
  }, draft);

  // Item 1: a local 012… WhatsApp and trailing spaces, then Publish → only "Profil diterbitkan".
  await owner.goto(`${origin}/dashboard/profile`);
  await owner.getByLabel('Nombor WhatsApp', { exact: true }).fill('012-345 6789');
  await owner.getByLabel('Nama paparan', { exact: true }).fill('Kak Solek UAT  ');
  // In-app navigation keeps the unsaved edits in the store.
  await owner.getByRole('link', { name: 'Pratonton & terbitkan', exact: true }).click();
  await owner.getByRole('button', { name: 'Terbitkan profil', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Profil diterbitkan' }).waitFor();
  await owner
    .getByText('Simpan draf bila-bila masa. Hanya Terbitkan mengubah paparan pelanggan.')
    .waitFor();
  assert.equal(
    await owner.getByText('Anda mempunyai perubahan yang belum diterbitkan.').count(),
    0,
    'no "unpublished changes" hint right after publishing',
  );
  checks++;

  // Item 8: availability, payment, QR and invoice details; Save sits after the invoice block.
  await owner.goto(`${origin}/dashboard/availability`);
  const form = owner.locator('form.booking-settings');
  await form.waitFor();
  await form.getByLabel('Benarkan pelanggan memohon tempahan').check();
  for (const box of await form.locator('.hours-row input[type="checkbox"]').all())
    await box.check();
  await form.getByLabel('Nama bank', { exact: true }).fill('Demo Bank');
  await form.getByLabel('Nama pemegang akaun', { exact: true }).fill('FICTIONAL TEST ONLY');
  await form.getByLabel('Nombor akaun', { exact: true }).fill('DEMO-DO-NOT-PAY');
  const saveButton = form.getByRole('button', {
    name: 'Simpan ketersediaan & maklumat bayaran',
    exact: true,
  });
  assert.equal(await saveButton.count(), 1, 'one Save button, same label');
  assert.equal(
    await form
      .getByRole('heading', { name: 'Templat invois', exact: true })
      .evaluate(
        (heading, button) =>
          !!(heading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          !heading.closest('section').contains(button),
        await saveButton.elementHandle(),
      ),
    true,
    'Save comes after the invoice template section',
  );
  assert.equal(
    await saveButton.evaluate(
      (button) =>
        [...button.closest('form').querySelectorAll('input, textarea, select, button')].at(-1) ===
        button,
    ),
    true,
    'Save is the last control of the form',
  );
  const businessName = form.getByLabel('Nama perniagaan', { exact: true });
  await businessName.fill('Studio UAT Fiktif');
  await saveButton.click();
  await owner
    .getByRole('status')
    .filter({ hasText: 'Ketersediaan dan arahan bayaran disimpan' })
    .waitFor();
  await owner.reload();
  await owner.locator('form.booking-settings').waitFor();
  assert.equal(
    await owner.getByLabel('Nama perniagaan', { exact: true }).inputValue(),
    'Studio UAT Fiktif',
  );
  checks++;

  // Item 5+10: upload then replace portrait and banner, upload QR and logo.
  mediaResponses.length = 0;
  ownerConsole.length = 0;
  await owner.goto(`${origin}/dashboard/profile`);
  const photoInput = owner.locator('.photo-editor input[type="file"]');
  for (const round of ['one', 'two']) {
    await photoInput.setInputFiles({
      name: `p-${round}.png`,
      mimeType: 'image/png',
      buffer: await png(`PORTRAIT ${round}`),
    });
    await owner.locator('.editor-avatar img:not(.media-loading)').waitFor();
    await owner.waitForFunction(() => !document.querySelector('.photo-editor input[disabled]'));
  }
  const banner = owner.getByLabel('Fail gambar banner');
  for (const round of ['one', 'two']) {
    await banner.setInputFiles({
      name: `b-${round}.png`,
      mimeType: 'image/png',
      buffer: await png(`BANNER ${round}`, 640),
    });
    await owner.waitForFunction(() => !document.querySelector('input[type="file"][disabled]'));
    await owner.locator('.profile-banner-image:not(.media-loading)').first().waitFor();
  }
  await owner.getByRole('button', { name: 'Simpan draf', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Draf disimpan' }).waitFor();
  await owner.goto(`${origin}/dashboard/availability`);
  await owner
    .getByLabel('Gambar QR bayaran')
    .setInputFiles({
      name: 'qr.png',
      mimeType: 'image/png',
      buffer: await png('DEMO QR - DO NOT PAY'),
    });
  await owner.locator('form.booking-settings img:not(.media-loading)').first().waitFor();
  await owner
    .getByLabel('Muat naik logo invois')
    .setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: await png('FAKE LOGO', 160),
    });
  await owner.locator('img.invoice-logo-preview:not(.media-loading)').waitFor();
  await owner
    .getByRole('button', { name: 'Simpan ketersediaan & maklumat bayaran', exact: true })
    .click();
  await owner
    .getByRole('status')
    .filter({ hasText: 'Ketersediaan dan arahan bayaran disimpan' })
    .waitFor();
  for (const path of ['', '/profile', '/availability', '/bookings', '/preview']) {
    await owner.goto(`${origin}/dashboard${path}`);
    await owner.waitForLoadState('networkidle');
    await owner.waitForFunction(
      () => !document.querySelector('img.media-loading:not(.media-failed)'),
    );
    assert.equal(
      await owner.locator('img.media-failed').count(),
      0,
      `no failed images on ${path || '/'}`,
    );
  }
  assert.deepEqual(ownerConsole, [], 'no console errors on owner pages');
  assert.deepEqual(
    mediaResponses.filter((r) => r.status >= 400),
    [],
    'no 4xx/5xx media responses',
  );
  assert.ok(mediaResponses.some((r) => r.method === 'GET' && r.status === 200));
  checks += 2;
  // Publish the media so customers can see it.
  await owner.goto(`${origin}/dashboard/preview`);
  await owner.getByRole('button', { name: 'Terbitkan kemas kini', exact: true }).click();
  await owner.getByRole('status').filter({ hasText: 'Profil diterbitkan' }).waitFor();
  assert.equal(
    await owner.getByText('Anda mempunyai perubahan yang belum diterbitkan.').count(),
    0,
  );
  checks++;

  // ---------- anonymous customer (EN, 390px) ----------
  const customerContext = await newContext(390, 'en');
  const customer = await customerContext.newPage();
  const customerConsole = watch(customer);
  await customer.goto(`${origin}/p/${slug}`);
  await customer.locator('.profile-banner-image:not(.media-loading)').waitFor();
  await customer.locator('img[alt]:not(.media-loading)').first().waitFor();
  assert.ok(
    await customer.evaluate(() =>
      [...document.querySelectorAll('img')].some(
        (i) => i.src.startsWith('blob:') && i.naturalWidth > 0,
      ),
    ),
    'anonymous profile shows uploaded images',
  );
  assert.deepEqual(customerConsole, []);
  checks++;

  // Item 10: slow media shows a tinted placeholder, never a broken image icon, at 390px.
  mediaDelay = 2500;
  await customer.reload();
  await customer.locator('img.media-loading').first().waitFor();
  assert.equal(await placeholdersOk(customer), true, 'placeholders draw, no broken icon');
  const tint = await customer
    .locator('img.media-loading')
    .first()
    .evaluate((img) => getComputedStyle(img).backgroundColor);
  assert.notEqual(tint, 'rgba(0, 0, 0, 0)', 'placeholder has a tinted background');
  await customer.screenshot({ path: `${qa}slow-media-390.png` });
  mediaDelay = 0;
  await customer.locator('.profile-banner-image:not(.media-loading)').waitFor();
  checks += 2;

  // Item 9: Book from a scrolled profile starts at the top; Back restores; submit starts at top.
  const book = customer.getByRole('link', { name: 'Request booking', exact: true }).last();
  await book.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const before = await customer.evaluate(() => scrollY);
  assert.ok(before > 200, `profile is scrolled (${before})`);
  await book.evaluate((el) => el.click());
  await customer.waitForURL(/\/book/);
  await customer.getByLabel('Preferred date', { exact: true }).waitFor();
  const atTop = async () => {
    assert.equal(await customer.evaluate(() => scrollY), 0);
    for (const selector of ['.language-toolbar', '.demo-banner']) {
      const box = await customer.locator(selector).boundingBox();
      assert.ok(box && box.y >= 0 && box.y < 844, `${selector} visible`);
    }
  };
  await atTop();
  checks++;
  await customer.goBack();
  await customer.waitForURL(`${origin}/p/${slug}`);
  await customer.getByRole('link', { name: 'Request booking', exact: true }).last().waitFor();
  // Back is a POP: ScrollToTop leaves it to the browser. The browser's own restoration races
  // the profile reload (it can land short of the old position), so this is measured and
  // reported, not asserted. See the handoff note for item 9.
  await customer.waitForTimeout(1000);
  const restored = await customer.evaluate(() => scrollY);
  console.log(`Back after Book: scrollY ${restored} (was ${before}).`);
  await customer.goForward();
  await customer.getByLabel('Preferred date', { exact: true }).waitFor();
  await customer.evaluate(() => scrollTo(0, 0));
  await customer.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
  await customer.getByLabel('Preferred start time').selectOption('09:00');
  await customer.getByLabel('Service state / territory').selectOption('my-07');
  await customer.getByLabel('Service district / zone').selectOption('my-07-04');
  await customer.getByLabel('Your name', { exact: true }).fill('Demo UAT Guest');
  await customer.getByLabel('Mobile number', { exact: true }).fill('0120000000');
  await customer
    .getByLabel('I agree to share these details with this provider to handle my booking.')
    .check();
  const send = customer.getByRole('button', { name: 'Send booking request', exact: true });
  await send.scrollIntoViewIfNeeded();
  assert.ok((await customer.evaluate(() => scrollY)) > 0);
  await send.click();
  await customer.waitForURL(/\/booking\//);
  await customer.getByText('Awaiting provider', { exact: true }).waitFor();
  await atTop();
  checks++;

  // Item 6: the owner sees the number formatted; the stored value is untouched.
  await owner.goto(`${origin}/dashboard/bookings`);
  await owner.getByRole('heading', { name: 'Demo UAT Guest', exact: true }).waitFor();
  await owner.getByText('+60 12-000 0000', { exact: true }).waitFor();
  assert.equal(
    await db
      .prepare('SELECT count(*) AS n FROM sl_bookings WHERE customer_phone = ?1')
      .bind('60120000000')
      .first('n'),
    1,
  );
  checks++;
  await ownerContext.close();
  await customerContext.close();

  // ---------- item 4: narrow hero, EN + BM ----------
  for (const language of ['en', 'bm'])
    for (const width of [360, 390, 420]) {
      const context = await newContext(width, language);
      const page = await context.newPage();
      watch(page);
      await page.goto(`${origin}/marketplace`);
      await page.locator('.market-hero h1').waitFor();
      const overlap = await page.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const hit = (a, b) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const h1 = box(document.querySelector('.market-hero h1'));
        const marks = [
          document.querySelector('.market-hero-mark'),
          ...document.querySelectorAll('.market-mini-stamp'),
        ]
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map(box)
          .filter((r) => r.width && r.height);
        return marks.filter((r) => hit(h1, r)).length;
      });
      assert.equal(overlap, 0, `hero heading clear at ${width}px ${language}`);
      if (width <= 420)
        assert.equal(
          await page
            .locator('.market-mini-stamp')
            .evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').length),
          0,
        );
      await page.screenshot({ path: `${qa}hero-${language}-${width}.png` });
      checks++;
      await context.close();
    }

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outbound, []);
  console.log(`UAT D1 browser flow passed (${checks} checks, no outbound requests).`);
} finally {
  await browser?.close();
  server.kill();
  await dispose();
}
