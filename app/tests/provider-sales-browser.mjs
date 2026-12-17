// Provider sales page (/for-providers) browser QA: both languages at 390px and 1280px,
// hero CTA not covered by the hero background/overlay, both CTAs go to /signup, no
// network requests leave the local origin. In the local demo the marketplace header link
// keeps going to /dashboard (demo workspace); the marketplace bridge line links to
// /for-providers. The signed-out/signed-in D1 branches are in provider-sales-signed-in-browser.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { continueLocal } from './demo-headers.mjs';

const port = 5207;
const origin = `http://127.0.0.1:${port}`;
const dist = process.env.SL_BROWSER_DIST ?? 'dist-demo';
const qa = fileURLToPath(new URL('../qa-output/provider-sales/', import.meta.url));
await mkdir(qa, { recursive: true });
const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--outDir',
    dist,
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
let serverOutput = '';
server.stderr.on('data', (d) => (serverOutput += d));
// Ready only when OUR Vite process prints its own address. "Something answers on the
// port" is not enough: a stale leftover server would make this script test old code.
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error(`Vite did not report ${origin} within 30s:\n${serverOutput}`)),
    30_000,
  );
  server.stdout.on('data', (d) => {
    serverOutput += d;
    if (serverOutput.replace(/\x1b\[[0-9;]*m/g, '').includes(`${origin}/`)) {
      clearTimeout(timer);
      resolve();
    }
  });
  server.once('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`Vite exited (${code}) before it was ready:\n${serverOutput}`));
  });
});
ready.catch(() => {});

const copy = {
  en: {
    button: 'English',
    lang: 'en',
    headline: 'List your services. Let customers find you.',
    subhead: '45 days free trial, no credit card needed.',
    cta: 'Create your free account',
    yearly: 'Yearly',
    quarterly: 'Every 3 months',
    quarterLine: 'Pay RM29.70 every 3 months',
    yearLine: 'Pay RM99 once a year',
    perMonth: '/month',
    perYear: '/year',
    badge: 'Save 2 months',
    saving: "Save RM19.80 — 2 months' value — compared with paying every 3 months for a year.",
    steps: [
      'Sign up and complete your profile',
      'Customers find you on Service Link',
      'Get booking requests in your dashboard',
      'You handle the booking and payment directly with your customer',
    ],
    ticks: [
      'One simple profile — no hassle',
      'Visible to customers across Malaysia',
      'No commission cut — you keep 100% of what you charge',
      'Start free for 45 days',
    ],
  },
  bm: {
    button: 'Bahasa Melayu',
    lang: 'ms',
    headline: 'Senaraikan perkhidmatan anda. Biar pelanggan jumpa anda.',
    subhead: '45 hari percubaan percuma, tiada kad kredit diperlukan.',
    cta: 'Buat akaun percuma',
    yearly: 'Setahun',
    quarterly: 'Setiap 3 bulan',
    quarterLine: 'Bayar RM29.70 setiap 3 bulan',
    yearLine: 'Bayar RM99 sekali setahun',
    perMonth: '/bulan',
    perYear: '/tahun',
    badge: 'Jimat 2 bulan',
    saving: 'Jimat RM19.80 — nilai 2 bulan — berbanding bayar setiap 3 bulan selama setahun.',
    steps: [
      'Daftar akaun & lengkapkan profil anda',
      'Pelanggan jumpa anda di Service Link',
      'Terima permintaan tempahan dalam dashboard anda',
      'Anda uruskan tempahan & bayaran terus dengan pelanggan',
    ],
    ticks: [
      'Satu profil mudah, tiada kerumitan',
      'Kelihatan kepada pelanggan di seluruh Malaysia',
      'Tiada potongan komisen, anda simpan 100% bayaran anda',
      'Mula percuma selama 45 hari',
    ],
  },
};

let browser;
let checks = 0;
// Every piece of the headline for one toggle state, read from the rendered card.
async function headline(card) {
  const h = card.locator('.pricing-headline');
  const text = async (sel) => {
    const el = h.locator(sel);
    return (await el.count()) ? (await el.innerText()).trim() : null;
  };
  return {
    amount: await text('.pricing-amount'),
    unit: await text('.pricing-unit'),
    payline: await text('.pricing-payline'),
    saving: await text('.pricing-saving'),
  };
}
// Handover section 3: no monthly plan. Every RM9.90 on the page must sit inside a
// .pricing-headline that also holds the monthly unit and the quarterly pay line.
async function rm990OnlyBesideQuarterly(page, c, tag) {
  const count = (s) => (s.match(/RM9\.90/g) ?? []).length;
  const body = await page.locator('body').innerText();
  const paired = (await page.locator('.pricing-headline').allInnerTexts()).filter(
    (h) => h.includes(c.perMonth) && h.includes(c.quarterLine),
  );
  assert.equal(
    count(body),
    paired.reduce((n, h) => n + count(h), 0),
    `${tag} RM9.90 only beside ${c.perMonth} and "${c.quarterLine}"`,
  );
}

try {
  await ready;
  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox'],
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  for (const width of [390, 1280]) {
    for (const lang of ['bm', 'en']) {
      const c = copy[lang];
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const outside = [];
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (!url.startsWith(origin)) {
          outside.push(url);
          return route.abort();
        }
        return continueLocal(route);
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      const failedAssets = [];
      page.on(
        'response',
        (r) => r.status() >= 400 && failedAssets.push(`${r.status()} ${r.url()}`),
      );

      await page.goto(origin + '/for-providers');
      await page.getByRole('button', { name: c.button, exact: true }).click();
      assert.equal(await page.locator('html').getAttribute('lang'), c.lang);
      const tag = `${width}px ${lang}`;

      const hero = page.locator('.provider-sales-hero');
      for (const text of [c.headline, c.subhead]) {
        assert.ok(await hero.getByText(text, { exact: true }).isVisible(), `${tag} ${text}`);
        checks++;
      }
      // Hero background image actually loaded.
      const bg = await hero.evaluate((el) => getComputedStyle(el).backgroundImage);
      assert.match(bg, /marketplace-hero.*\.jpg/, `${tag} hero background`);
      checks++;

      const ctas = page.getByRole('link', { name: c.cta, exact: true });
      assert.equal(await ctas.count(), 2, `${tag} two CTAs`);
      for (let i = 0; i < 2; i++) {
        assert.equal(await ctas.nth(i).getAttribute('href'), '/signup', `${tag} CTA ${i}`);
        assert.ok(await ctas.nth(i).isVisible(), `${tag} CTA ${i} visible`);
        checks += 2;
      }
      // The hero CTA must be the top-most element at its own centre (no overlay on top).
      const heroCta = hero.getByRole('link', { name: c.cta, exact: true });
      await heroCta.scrollIntoViewIfNeeded();
      const onTop = await heroCta.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el === hit || el.contains(hit);
      });
      assert.ok(onTop, `${tag} hero CTA covered by another element`);
      checks++;

      const steps = page.locator('.provider-sales-step');
      assert.equal(await steps.count(), 4, `${tag} step count`);
      for (const [i, s] of c.steps.entries()) {
        assert.ok(await steps.nth(i).getByText(s, { exact: true }).isVisible(), `${tag} ${s}`);
        assert.equal(
          (await steps.nth(i).locator('.provider-sales-step-number').innerText()).trim(),
          String(i + 1),
        );
        checks += 2;
      }
      const ticks = page.locator('.provider-sales-ticks li');
      assert.equal(await ticks.count(), 4, `${tag} tick count`);
      for (const [i, s] of c.ticks.entries()) {
        assert.ok(await ticks.nth(i).getByText(s, { exact: true }).isVisible(), `${tag} ${s}`);
        checks++;
      }

      // The renewal toggle starts on "every 3 months": RM49 promo, RM9.90 only next to
      // the RM29.70 quarterly line. RM99 shows once the yearly side is picked.
      const priceCard = page.locator('.provider-sales-price');
      const price = await priceCard.innerText();
      for (const figure of ['RM49', 'RM29.70', 'RM9.90', c.quarterLine, '45']) {
        assert.ok(price.includes(figure), `${tag} price card missing ${figure}`);
        checks++;
      }
      await priceCard.screenshot({ path: `${qa}price-card-${width}-${lang}-quarter.png` });
      const quarterly = priceCard
        .locator('.pricing-toggle button')
        .filter({ hasText: c.quarterly });
      const yearly = priceCard.locator('.pricing-toggle button').filter({ hasText: c.yearly });
      assert.equal(await priceCard.locator('.pricing-toggle button').count(), 2, `${tag} toggle`);
      assert.equal(
        (await yearly.locator('.pricing-save-badge').innerText()).trim(),
        c.badge,
        `${tag} save badge on the yearly button`,
      );
      // Every headline piece swaps with the toggle, and swaps back.
      const quarterState = {
        amount: 'RM9.90',
        unit: c.perMonth,
        payline: c.quarterLine,
        saving: null,
      };
      const yearState = { amount: 'RM99', unit: c.perYear, payline: c.yearLine, saving: c.saving };
      assert.deepEqual(await headline(priceCard), quarterState, `${tag} quarterly headline`);
      assert.equal(await quarterly.getAttribute('aria-pressed'), 'true', `${tag} quarter pressed`);
      await rm990OnlyBesideQuarterly(page, c, tag);
      await yearly.click();
      assert.deepEqual(await headline(priceCard), yearState, `${tag} yearly headline`);
      assert.equal(await quarterly.getAttribute('aria-pressed'), 'false', `${tag} quarter off`);
      await quarterly.click();
      assert.deepEqual(await headline(priceCard), quarterState, `${tag} back to quarterly`);
      await rm990OnlyBesideQuarterly(page, c, tag);
      await yearly.click();
      checks += 7;
      assert.equal(await yearly.getAttribute('aria-pressed'), 'true', `${tag} yearly pressed`);
      const yearPrice = await priceCard.innerText();
      for (const figure of ['RM49', 'RM99', 'RM19.80']) {
        assert.ok(yearPrice.includes(figure), `${tag} yearly card missing ${figure}`);
        checks++;
      }
      assert.ok(!yearPrice.includes('RM9.90'), `${tag} RM9.90 only on the quarterly side`);
      checks++;
      await priceCard.screenshot({ path: `${qa}price-card-${width}-${lang}-year.png` });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${tag} horizontal overflow`,
      );
      checks++;

      // Real click on the hero CTA lands on /signup.
      await heroCta.click();
      await page.waitForURL(origin + '/signup');
      checks++;

      // Marketplace (local demo): header link stays on /dashboard; bridge line goes to
      // /for-providers; page still works.
      await page.goto(origin + '/marketplace');
      const header = page.locator('header.public-header a.btn-secondary');
      assert.equal(await header.getAttribute('href'), '/dashboard', `${tag} marketplace link`);
      checks++;
      await page.locator('.market-hero').waitFor({ timeout: 5000 });
      await page.locator('.market-filters').first().waitFor({ timeout: 5000 });
      checks += 2;
      const bridge = page.locator('.market-bridge a');
      assert.equal(await bridge.getAttribute('href'), '/for-providers', `${tag} bridge link`);
      checks++;
      await bridge.click();
      await page.waitForURL(origin + '/for-providers');
      await page.getByText(c.headline, { exact: true }).waitFor({ timeout: 5000 });
      checks++;

      await page.screenshot({
        path: `${qa}for-providers-${width}-${lang}.png`,
        fullPage: true,
      });
      assert.deepEqual(outside, [], `${tag} outside requests`);
      assert.deepEqual(failedAssets, [], `${tag} failed responses`);
      assert.deepEqual(errors, [], `${tag} console/page errors`);
      checks += 3;
      await context.close();
    }
  }

  console.log(`${checks} provider sales page browser checks passed (390px, 1280px; BM, EN).`);
} finally {
  await browser?.close();
  // Wait for our server to really exit, so the next run never finds it still on the port.
  if (server.exitCode === null && server.signalCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await exited;
  }
}
