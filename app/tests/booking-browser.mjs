import { continueLocal } from './demo-headers.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
const root = fileURLToPath(new URL('..', import.meta.url)),
  qa = fileURLToPath(new URL('../qa-output/booking/', import.meta.url));
await mkdir(qa, { recursive: true });
const origin = 'http://127.0.0.1:5194';
const bmDictionary = JSON.parse(
  await readFile(new URL('../src/i18n/bm.json', import.meta.url), 'utf8'),
);
const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    ...(process.env.SL_BROWSER_DIST ? ['preview', '--outDir', process.env.SL_BROWSER_DIST] : []),
    '--host',
    '127.0.0.1',
    '--port',
    '5194',
    '--strictPort',
  ],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VITE_DATA_BACKEND: 'local' },
  },
);
let errorLog = '';
server.stderr.on('data', (d) => (errorLog += d));
let browser;
const myDate = (v = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(v));
const bookingDate = myDate(Date.now() + 2 * 86400000),
  blockDate = myDate(Date.now() + 4 * 86400000),
  deadline = `${myDate(Date.now() + 86400000)}T08:00`;
try {
  let ready = false;
  for (let n = 0; n < 100; n++) {
    try {
      await fetch(origin);
      ready = true;
      break;
    } catch {
      if (server.exitCode !== null) throw new Error(errorLog);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  assert.ok(ready);
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--disable-gpu'],
  });
  let checks = 0;
  const errors = [],
    external = [];
  for (const width of [390, 420, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 1000 : 844 },
    });
    await context.route('**/*', async (route) => {
      const u = route.request().url();
      if (!u.startsWith(origin) && !u.startsWith('data:')) {
        external.push(u);
        await route.abort();
      } else await continueLocal(route);
    });
    await context.addInitScript(() => {
      localStorage.setItem('sl.language', 'en');
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const owner = await context.newPage();
    owner.on('pageerror', (e) => errors.push(e.message));
    const noOverflow = async (page) => {
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      checks++;
    };
    const copyLinkName = /^(Copy private booking link|Private link copied)$/;
    const saveLinkText =
      'This page is your only way to get booking updates — no email will be sent. Save or copy this link now.';
    // Customer page: the save-link banner shows only while requested / accepted.
    const expectSaveLinkBanner = async (page, shown) => {
      const banner = page.locator('.save-link-banner');
      if (!shown) {
        assert.equal(await banner.count(), 0);
        assert.equal(await page.getByText(saveLinkText, { exact: true }).count(), 0);
        assert.equal(
          await page.getByRole('link', { name: 'Send link via WhatsApp', exact: true }).count(),
          0,
        );
        assert.equal(await page.getByRole('button', { name: copyLinkName }).count(), 1);
        checks++;
        return;
      }
      await banner.getByText(saveLinkText, { exact: true }).waitFor();
      assert.equal(await banner.getByRole('button', { name: copyLinkName }).count(), 1);
      // No duplicate copy button lower on the page while the banner is up.
      assert.equal(await page.getByRole('button', { name: copyLinkName }).count(), 1);
      const wa = banner.getByRole('link', { name: 'Send link via WhatsApp', exact: true });
      const href = await wa.getAttribute('href');
      assert.ok(href.startsWith('https://wa.me/?text='), href);
      assert.equal(href, `https://wa.me/?text=${encodeURIComponent(page.url())}`);
      assert.equal(new URL(href).searchParams.get('text'), page.url());
      assert.ok(page.url().includes('#'));
      assert.equal(await wa.getAttribute('target'), '_blank');
      assert.match(await wa.getAttribute('rel'), /noreferrer/);
      checks++;
    };
    // Owner card: click-to-chat with the customer's normalised number and a status message.
    const expectOwnerWhatsApp = async (name, reference, statusText) => {
      const card = owner
        .locator('.owner-booking')
        .filter({ hasText: name })
        .filter({ hasText: reference });
      const wa = card.getByRole('link', { name: 'WhatsApp customer', exact: true });
      assert.equal(await wa.count(), 1);
      const href = await wa.getAttribute('href');
      assert.match(href, /^https:\/\/wa\.me\/\d+\?text=/);
      const url = new URL(href);
      assert.equal(url.pathname, '/60120000000');
      const text = url.searchParams.get('text');
      assert.ok(text.includes(reference), text);
      assert.ok(text.includes(name), text);
      assert.ok(text.includes(statusText), text);
      assert.equal(await wa.getAttribute('target'), '_blank');
      assert.match(await wa.getAttribute('rel'), /noreferrer/);
      checks++;
    };
    await owner.goto(`${origin}/login`);
    await owner.getByRole('button', { name: 'Explore the demo' }).click();
    await owner.getByRole('link', { name: 'My profile', exact: true }).click();
    await owner.getByLabel('WhatsApp number', { exact: true }).fill('0120000000');
    await owner.getByLabel('Show my WhatsApp number publicly').check();
    await owner.getByRole('link', { name: 'Preview & publish', exact: true }).click();
    await owner.getByRole('button', { name: 'Publish profile', exact: true }).click();
    await owner.getByRole('status').filter({ hasText: 'Profile published' }).waitFor();
    await owner.getByRole('link', { name: 'Availability', exact: true }).click();
    await owner.getByLabel('Let customers request a booking').check();
    await owner.getByLabel('Sunday', { exact: true }).check();
    await owner.getByLabel('Bank name', { exact: true }).fill('Demo Bank');
    await owner.getByLabel('Account holder', { exact: true }).fill('FICTIONAL TEST ONLY');
    await owner.getByLabel('Account number', { exact: true }).fill('DEMO-DO-NOT-PAY');
    await owner
      .getByLabel('Payment instructions (optional)')
      .fill('Demonstration details only. Do not transfer real money.');
    await owner.getByLabel('Payment QR image').setInputFiles({
      name: 'demo-payment-qr.png',
      mimeType: 'image/png',
      buffer: await QRCode.toBuffer('SERVICE LINK DEMO - DO NOT PAY', { width: 256, margin: 4 }),
    });
    await owner.getByAltText('Your payment QR', { exact: true }).waitFor();
    await owner.getByLabel('Business name', { exact: true }).fill('Mamu Demo Studio');
    await owner.getByLabel('Business registration', { exact: true }).fill('DEMO-REG-42');
    await owner.getByLabel('Invoice note', { exact: true }).fill('Balance due after service.');
    await owner.getByLabel('Upload invoice logo', { exact: true }).setInputFiles({
      name: 'demo-logo.png',
      mimeType: 'image/png',
      buffer: await QRCode.toBuffer('FAKE LOGO - DEMO', { width: 160 }),
    });
    await owner.getByAltText('Business logo', { exact: true }).waitFor();
    checks++;
    await owner
      .getByRole('button', { name: 'Save availability & payment details', exact: true })
      .click();
    await owner
      .getByRole('status')
      .filter({ hasText: 'Availability and payment instructions saved' })
      .waitFor();
    checks++;
    await owner.getByLabel('Block date', { exact: true }).fill(blockDate);
    await owner.getByLabel('Private note', { exact: true }).fill('Private family time');
    await owner.getByRole('button', { name: 'Block time', exact: true }).click();
    await owner.getByRole('status').filter({ hasText: 'Time blocked' }).waitFor();
    checks++;
    await noOverflow(owner);
    await owner.evaluate(() => scrollTo(0, 0));
    if (width === 1440)
      await owner.screenshot({ path: `${qa}desktop-availability.png`, fullPage: true });
    if (width === 420)
      await owner.screenshot({ path: `${qa}mobile-availability-420.png`, fullPage: true });
    const customer = await context.newPage();
    customer.on('pageerror', (e) => {
      errors.push(e.message);
      console.log('PAGE ERROR', e.message);
    });
    await customer.goto(`${origin}/p/aina-demo`);
    await customer.getByRole('link', { name: 'Request booking', exact: true }).click();
    await customer.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
    await customer.getByLabel('Preferred start time').selectOption('09:00');
    await customer.getByLabel('Service district / zone').selectOption('my-07-04');
    await customer.getByLabel('Your name', { exact: true }).fill('Demo Guest');
    await customer.getByLabel('Mobile number', { exact: true }).fill('0120000000');
    await customer
      .getByLabel('I agree to share these details with this provider to handle my booking.')
      .check();
    await noOverflow(customer);
    if (width === 390)
      await customer.screenshot({ path: `${qa}mobile-request-390.png`, fullPage: true });
    await customer.getByRole('button', { name: 'Send booking request', exact: true }).click();
    await customer.getByText('Awaiting provider', { exact: true }).waitFor();
    const privateUrl = customer.url();
    assert.ok(privateUrl.includes('#'));
    const reference = (await customer.locator('h1').textContent()).trim();
    assert.ok(reference.length > 0);
    await expectSaveLinkBanner(customer, true);
    await customer.evaluate(() => navigator.clipboard.writeText('clipboard-reset'));
    await customer
      .locator('.save-link-banner')
      .getByRole('button', { name: 'Copy private booking link', exact: true })
      .click();
    await customer
      .locator('.save-link-banner')
      .getByRole('button', { name: 'Private link copied', exact: true })
      .waitFor();
    assert.equal(await customer.evaluate(() => navigator.clipboard.readText()), privateUrl);
    checks++;
    assert.equal(
      await customer.getByRole('heading', { name: 'Pay the provider directly' }).count(),
      0,
    );
    checks++;
    await owner.getByRole('link', { name: 'Bookings', exact: true }).click();
    await owner.getByRole('heading', { name: 'Demo Guest', exact: true }).waitFor();
    await expectOwnerWhatsApp('Demo Guest', reference, 'Awaiting provider');
    await owner.getByLabel('Total price (RM)', { exact: true }).fill('100');
    await owner.getByLabel('Deposit (RM)', { exact: true }).fill('125');
    await owner.getByRole('button', { name: 'Accept & reserve slot', exact: true }).click();
    await owner.getByRole('alert').filter({ hasText: 'The deposit must be between' }).waitFor();
    await owner.getByLabel('Deposit (RM)', { exact: true }).fill('37.50');
    await owner.getByLabel('Payment deadline (MYT)').fill(deadline);
    await owner.getByRole('button', { name: 'Accept & reserve slot', exact: true }).click();
    await owner.getByRole('status').filter({ hasText: 'Booking accepted' }).waitFor();
    checks++;
    // UAT item 7: booking enabled + profile published, Requests tab now empty.
    const emptyBookings = owner.locator('.empty-booking');
    await emptyBookings
      .getByText('No new requests right now. New customer requests will appear here.', {
        exact: true,
      })
      .waitFor();
    await owner.getByRole('button', { name: 'Bahasa Melayu', exact: true }).click();
    await emptyBookings
      .getByText(
        'Tiada permintaan baharu buat masa ini. Permintaan pelanggan baharu akan dipaparkan di sini.',
        { exact: true },
      )
      .waitFor();
    assert.equal(await emptyBookings.getByText(/Aktifkan|Enable booking/).count(), 0);
    await owner.locator('.booking-filters button').nth(1).click();
    await owner.getByText(/PERMINTAAN PELANGGAN/).waitFor();
    await owner.locator('.booking-filters button').nth(0).click();
    await owner.getByRole('button', { name: 'English', exact: true }).click();
    await emptyBookings.getByText('No new requests right now.', { exact: false }).waitFor();
    checks += 3;
    await customer.getByRole('button', { name: 'Refresh status', exact: true }).click();
    await customer
      .getByRole('heading', { name: 'Pay the provider directly', exact: true })
      .waitFor();
    await customer.getByText('DEMO-DO-NOT-PAY', { exact: true }).waitFor();
    await customer.getByText('Accepted · awaiting payment', { exact: true }).first().waitFor();
    await expectSaveLinkBanner(customer, true);
    await customer.getByRole('button', { name: 'View invoice', exact: true }).click();
    const invoice = customer.getByRole('dialog', { name: 'Invoice', exact: true });
    await invoice.getByText('Mamu Demo Studio', { exact: true }).waitFor();
    // UAT item 6: the invoice shows the customer phone formatted, not as stored.
    await invoice.getByText('+60 12-000 0000', { exact: true }).waitFor({ timeout: 5000 });
    await invoice.getByText(/^RM\s*37\.50$/).waitFor();
    await invoice.getByText(/^RM\s*62\.50$/).waitFor();
    await invoice.getByAltText('Business logo', { exact: true }).waitFor();
    if (width === 390) {
      await customer.screenshot({ path: `${qa}invoice-390.png` });
      await customer.pdf({ path: `${qa}invoice-print.pdf`, format: 'A4' });
    }
    await invoice.getByRole('button', { name: 'Close invoice', exact: true }).click();
    checks += 4;
    await customer.getByAltText('Provider payment QR', { exact: true }).waitFor();
    assert.equal(
      await customer
        .getByRole('button', { name: 'WhatsApp receipt sharing · demo disabled', exact: true })
        .isDisabled(),
      true,
    );
    checks++;
    await customer
      .getByRole('button', { name: 'I have paid · notify provider', exact: true })
      .click();
    await customer.getByText('Customer says paid · unverified', { exact: true }).waitFor();
    assert.equal(await customer.getByText('Confirmed', { exact: true }).count(), 0);
    checks++;
    await noOverflow(customer);
    if (width === 390)
      await customer.screenshot({ path: `${qa}mobile-payment-390.png`, fullPage: true });
    await owner.getByRole('button', { name: 'Refresh bookings', exact: true }).click();
    await owner.getByRole('button', { name: 'Awaiting payment', exact: true }).click();
    await owner.getByRole('heading', { name: 'Demo Guest', exact: true }).waitFor();
    await expectOwnerWhatsApp('Demo Guest', reference, 'Accepted · awaiting payment');
    assert.equal(
      await owner.getByRole('button', { name: 'Verify money received', exact: true }).isDisabled(),
      true,
    );
    checks++;
    // UAT #16: while awaiting payment, the card still shows the payment deadline.
    assert.equal(
      await owner
        .locator('.owner-booking')
        .filter({ hasText: 'Demo Guest' })
        .getByText('Deadline:', { exact: false })
        .count(),
      1,
    );
    checks++;
    await owner
      .getByLabel('I checked my bank / wallet and the full amount due has arrived.')
      .check();
    await owner.getByRole('button', { name: 'Verify money received', exact: true }).click();
    await owner.getByRole('status').filter({ hasText: 'manually verified' }).waitFor();
    await owner.getByRole('button', { name: 'Confirmed', exact: true }).click();
    await owner.getByRole('heading', { name: 'Demo Guest', exact: true }).waitFor();
    await expectOwnerWhatsApp('Demo Guest', reference, 'Confirmed');
    // UAT #16: once confirmed, the stale payment deadline no longer shows.
    assert.equal(
      await owner
        .locator('.owner-booking')
        .filter({ hasText: 'Demo Guest' })
        .getByText('Deadline:', { exact: false })
        .count(),
      0,
    );
    checks++;
    await owner.getByLabel('View date', { exact: true }).fill(bookingDate);
    await noOverflow(owner);
    await owner.evaluate(() => scrollTo(0, 0));
    if (width === 1440)
      await owner.screenshot({ path: `${qa}desktop-bookings.png`, fullPage: true });
    if (width === 420)
      await owner.screenshot({ path: `${qa}mobile-bookings-420.png`, fullPage: true });
    await customer.getByRole('button', { name: 'Refresh status', exact: true }).click();
    await customer.getByText('Manual payment · provider verified', { exact: true }).waitFor();
    checks++;
    // Confirmed: banner gone; the single remaining copy button still copies the private link.
    await expectSaveLinkBanner(customer, false);
    await customer.reload();
    await customer.getByText('Manual payment · provider verified', { exact: true }).waitFor();
    await expectSaveLinkBanner(customer, false);
    await customer.evaluate(() => navigator.clipboard.writeText('clipboard-reset'));
    await customer.getByRole('button', { name: 'Copy private booking link', exact: true }).click();
    await customer.getByRole('button', { name: 'Private link copied', exact: true }).waitFor();
    assert.equal(customer.url(), privateUrl);
    assert.equal(await customer.evaluate(() => navigator.clipboard.readText()), privateUrl);
    checks++;
    const invalid = await context.newPage();
    await invalid.goto(privateUrl.split('#')[0] + '#' + '0'.repeat(64));
    await invalid
      .getByRole('alert')
      .filter({ hasText: 'private booking link is invalid' })
      .waitFor();
    checks++;
    await invalid.close();
    await customer.goto(`${origin}/p/aina-demo/book`);
    await customer.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
    assert.equal(
      await customer.getByLabel('Preferred start time').locator('option[value="09:00"]').count(),
      0,
    );
    checks++;
    await owner.getByRole('button', { name: 'Add phone / WhatsApp booking', exact: true }).click();
    await owner.getByLabel('Total price (RM)', { exact: true }).fill('50');
    await owner.getByLabel('Deposit (RM)', { exact: true }).fill('0');
    const manual = owner.locator('.manual-booking');
    await manual.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
    await manual.getByLabel('Preferred start time').selectOption('11:00');
    await manual.getByLabel('Service district / zone').selectOption('my-07-04');
    await manual.getByLabel('Customer name', { exact: true }).fill('Demo Manual Customer');
    await manual.getByLabel('Mobile number', { exact: true }).fill('0120000000');
    await manual
      .getByLabel('I confirm the customer agreed to this booking and these details.')
      .check();
    await manual.getByRole('button', { name: 'Add accepted manual booking', exact: true }).click();
    await owner.getByRole('status').filter({ hasText: 'Manual booking added' }).waitFor();
    await owner.getByRole('button', { name: 'Confirmed', exact: true }).click();
    await owner.getByRole('heading', { name: 'Demo Manual Customer', exact: true }).waitFor();
    checks++;
    owner.once('dialog', (d) => d.accept());
    await owner
      .locator('.owner-booking')
      .filter({ hasText: 'Demo Manual Customer' })
      .getByRole('button', { name: 'Cancel booking', exact: true })
      .click();
    await owner.getByRole('status').filter({ hasText: 'Booking cancelled' }).waitFor();
    checks++;
    await owner.reload();
    await owner.getByRole('button', { name: 'Confirmed', exact: true }).click();
    await owner.getByRole('heading', { name: 'Demo Guest', exact: true }).waitFor();
    checks++;
    if (width === 390) {
      await owner.getByRole('link', { name: 'My profile', exact: true }).click();
      await owner.getByLabel('Service category').selectOption('photography');
      await owner.getByRole('link', { name: 'Services', exact: true }).click();
      await owner.getByRole('button', { name: 'Weddings & Nikah', exact: true }).click();
      await owner.getByLabel('Starting price (RM, optional)', { exact: true }).fill('900');
      await owner.getByRole('link', { name: 'My profile', exact: true }).click();
      await owner.getByRole('button', { name: 'Add project', exact: true }).click();
      await owner.getByLabel('Project title', { exact: true }).fill('Nikah demo');
      await owner
        .getByLabel('Linked service (optional)', { exact: true })
        .selectOption({ label: 'Weddings & Nikah' });
      await owner.getByRole('link', { name: 'Preview & publish', exact: true }).click();
      await owner.getByRole('button', { name: 'Publish updates', exact: true }).click();
      await owner.getByRole('status').filter({ hasText: 'Profile published' }).waitFor();
      await customer.goto(`${origin}/marketplace`);
      await customer.locator('.filter-row select').first().selectOption('photography');
      await customer.getByText('Aina · Demo Provider', { exact: true }).waitFor();
      await customer.goto(`${origin}/p/aina-demo`);
      await customer.getByRole('button', { name: 'Nikah demo', exact: true }).click();
      await customer.getByRole('link', { name: 'Book this service', exact: true }).click();
      await customer.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
      await customer.getByText(/From RM.*900/).waitFor();
      await customer.getByLabel('Venue or area', { exact: true }).fill('Fictional Hall');
      await customer.getByLabel('Service district / zone').selectOption('my-07-04');
      await customer.getByLabel('Your name', { exact: true }).fill('Demo Event Guest');
      await customer.getByLabel('Mobile number', { exact: true }).fill('0120000000');
      await customer
        .getByLabel('I agree to share these details with this provider to handle my booking.')
        .check();
      await customer.getByRole('button', { name: 'Send booking request', exact: true }).click();
      await customer.getByText('Awaiting provider', { exact: true }).waitFor();
      await owner.getByRole('link', { name: 'Bookings', exact: true }).click();
      const eventCard = owner.locator('.owner-booking').filter({ hasText: 'Demo Event Guest' });
      await eventCard.getByLabel('Final event start (MYT)').fill(`${bookingDate}T18:00`);
      await eventCard.getByLabel('Final event end (MYT)').fill(`${bookingDate}T22:00`);
      await eventCard.getByLabel('Total price (RM)').fill('1200');
      await eventCard.getByLabel('Deposit (RM)').fill('0');
      await eventCard.getByLabel('Agreed scope').fill('Four hours of event photography');
      await eventCard.getByRole('button', { name: 'Accept & reserve slot', exact: true }).click();
      await owner.getByRole('status').filter({ hasText: 'Booking accepted' }).waitFor();
      await customer.getByRole('button', { name: 'Refresh status', exact: true }).click();
      await customer.getByText('No deposit required', { exact: true }).waitFor();
      await customer.getByRole('button', { name: 'View invoice', exact: true }).click();
      await customer
        .getByRole('dialog', { name: 'Invoice', exact: true })
        .getByText('Four hours of event photography')
        .waitFor();
      checks += 4;
    }
    if (width === 1440) {
      // UAT item 7: other filters while enabled, then the original hint once requests are off.
      const empty = owner.locator('.empty-booking');
      await owner.getByRole('button', { name: 'Awaiting payment', exact: true }).click();
      await empty.getByText('No bookings in this view yet.', { exact: true }).waitFor();
      await owner.getByRole('button', { name: 'Bahasa Melayu', exact: true }).click();
      await empty.getByText('Belum ada tempahan dalam paparan ini.', { exact: true }).waitFor();
      await owner.getByRole('button', { name: 'English', exact: true }).click();
      await owner.getByRole('link', { name: 'Availability', exact: true }).click();
      await owner.getByLabel('Let customers request a booking').uncheck();
      await owner
        .getByRole('button', { name: 'Save availability & payment details', exact: true })
        .click();
      await owner
        .getByRole('status')
        .filter({ hasText: 'Availability and payment instructions saved' })
        .waitFor();
      await owner.getByRole('link', { name: 'Bookings', exact: true }).click();
      const oldHint =
        'No bookings in this view yet. Enable booking requests in Availability and publish your profile.';
      await empty.getByText(oldHint, { exact: true }).waitFor();
      await owner.getByRole('button', { name: 'Bahasa Melayu', exact: true }).click();
      assert.ok(bmDictionary[oldHint]);
      await empty.getByText(bmDictionary[oldHint], { exact: true }).waitFor();
      assert.equal(await empty.getByText('Tiada permintaan baharu', { exact: false }).count(), 0);
      await owner.getByRole('button', { name: 'English', exact: true }).click();
      checks += 4;
    }
    if (width === 420) {
      // Owner WhatsApp message uses the live status: an accepted booking past its deadline reads as expired.
      await customer.goto(`${origin}/p/aina-demo/book`);
      await customer.getByLabel('Preferred date', { exact: true }).fill(bookingDate);
      await customer.getByLabel('Preferred start time').selectOption('11:00');
      await customer.getByLabel('Service district / zone').selectOption('my-07-04');
      await customer.getByLabel('Your name', { exact: true }).fill('Demo Late Guest');
      await customer.getByLabel('Mobile number', { exact: true }).fill('0120000000');
      await customer
        .getByLabel('I agree to share these details with this provider to handle my booking.')
        .check();
      await customer.getByRole('button', { name: 'Send booking request', exact: true }).click();
      await customer.getByText('Awaiting provider', { exact: true }).waitFor();
      const lateReference = (await customer.locator('h1').textContent()).trim();
      await owner.getByRole('button', { name: 'Refresh bookings', exact: true }).click();
      await owner.getByRole('button', { name: 'Requests', exact: true }).click();
      const lateCard = owner.locator('.owner-booking').filter({ hasText: 'Demo Late Guest' });
      await lateCard.getByLabel('Total price (RM)', { exact: true }).fill('100');
      await lateCard.getByLabel('Deposit (RM)', { exact: true }).fill('30');
      await lateCard.getByLabel('Payment deadline (MYT)').fill(deadline);
      await lateCard.getByRole('button', { name: 'Accept & reserve slot', exact: true }).click();
      await owner.getByRole('status').filter({ hasText: 'Booking accepted' }).waitFor();
      // No reload: the stored status stays 'accepted', so only the live (effective) status says expired.
      await owner.clock.setFixedTime(new Date(Date.parse(`${deadline}:00+08:00`) + 3600000));
      await owner.getByRole('button', { name: 'All bookings', exact: true }).click();
      await owner.getByRole('heading', { name: 'Demo Late Guest', exact: true }).waitFor();
      await expectOwnerWhatsApp('Demo Late Guest', lateReference, 'Payment window expired');
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    `PASS: ${checks} booking browser assertions at 390px, 420px, 1440px. No external requests or page errors.`,
  );
} finally {
  if (browser) await browser.close();
  server.kill();
  await once(server, 'exit').catch(() => {});
}
