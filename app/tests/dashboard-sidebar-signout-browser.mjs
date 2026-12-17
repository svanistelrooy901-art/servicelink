// Dashboard sidebar: "Sign out" stays reachable on a short laptop screen (local demo, no backend).
// The desktop sidebar is fixed and exactly the window's height; once its links plus the bottom
// block are taller than the window, the sidebar itself must scroll so Sign out can be reached.
// Covers: the base width and the two narrower desktop/tablet breakpoints (<=1150px, <=950px),
// the extra admin-only nav row, the "before" condition (no sidebar scroll -> button below the
// fold), and that the 390px mobile layout is unaffected.
// Run: node tests/dashboard-sidebar-signout-browser.mjs
import { continueLocal } from './demo-headers.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = 5209,
  origin = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    ...(process.env.SL_BROWSER_DIST ? ['preview', '--outDir', process.env.SL_BROWSER_DIST] : []),
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  {
    cwd: appRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VITE_DATA_BACKEND: 'local' },
  },
);
let serverError = '';
server.stderr.on('data', (d) => (serverError += d));
let browser;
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
  let checks = 0;
  const errors = [],
    outbound = [];
  const check = (actual, expected, message) => {
    assert.deepEqual(actual, expected, message);
    checks++;
  };

  async function openDashboard(viewport) {
    const context = await browser.newContext({ viewport });
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (!url.startsWith(origin) && !url.startsWith('data:')) {
        outbound.push(url);
        await route.abort();
      } else await continueLocal(route);
    });
    await context.addInitScript(() => {
      localStorage.setItem('sl.language', 'en');
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => errors.push(`Unexpected dialog: ${d.message()}`));
    await page.goto(`${origin}/login`);
    await page.getByRole('button', { name: 'Explore the demo' }).click();
    await page.waitForURL(`${origin}/dashboard`);
    await page.locator('.sidebar .logout').waitFor({ state: 'attached' });
    return { context, page };
  }

  // Geometry of the sidebar and its Sign out button, in viewport coordinates.
  const measure = (page) =>
    page.evaluate(() => {
      const sidebar = document.querySelector('.sidebar');
      const button = sidebar.querySelector('.logout');
      const s = sidebar.getBoundingClientRect(),
        b = button.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return {
        overflowY: getComputedStyle(sidebar).overflowY,
        position: getComputedStyle(sidebar).position,
        scrollHeight: sidebar.scrollHeight,
        clientHeight: sidebar.clientHeight,
        scrollWidth: sidebar.scrollWidth,
        clientWidth: sidebar.clientWidth,
        sidebarTop: s.top,
        sidebarBottom: s.bottom,
        top: b.top,
        bottom: b.bottom,
        innerHeight: window.innerHeight,
        pageScrollY: window.scrollY,
        onTop: Boolean(hit && button.contains(hit)),
      };
    });

  // The sidebar scrolls on its own and Sign out, once scrolled to, is inside the window,
  // inside the sidebar, not covered by anything, and signs the demo out when clicked.
  async function assertReachable(page, label) {
    const before = await measure(page);
    check(before.position, 'fixed', `${label}: sidebar is the fixed desktop sidebar`);
    check(before.overflowY, 'auto', `${label}: sidebar scrolls on its own`);
    check(before.clientHeight, before.innerHeight, `${label}: sidebar is the window's height`);
    await page.evaluate(() => {
      const sidebar = document.querySelector('.sidebar');
      sidebar.scrollTop = sidebar.scrollHeight;
    });
    const after = await measure(page);
    check(after.pageScrollY, 0, `${label}: reached without scrolling the page`);
    check(
      after.top >= after.sidebarTop && after.bottom <= after.sidebarBottom,
      true,
      `${label}: Sign out lies within the sidebar's visible area (${after.top}-${after.bottom})`,
    );
    check(after.bottom <= after.innerHeight, true, `${label}: Sign out is above the window edge`);
    check(after.onTop, true, `${label}: Sign out is not covered by anything`);
    await page.locator('.sidebar .logout').click({ timeout: 5000 });
    await page.waitForURL(`${origin}/login`);
    check(
      await page.evaluate(() => sessionStorage.getItem('servicelink:demo-access:v1')),
      null,
      `${label}: demo access cleared after sign out`,
    );
    return before;
  }

  // 1. Short laptop screens at the base width and both narrower desktop/tablet breakpoints.
  for (const viewport of [
    { width: 1366, height: 680 },
    { width: 1100, height: 680 },
    { width: 900, height: 680 },
  ]) {
    const { context, page } = await openDashboard(viewport);
    const label = `${viewport.width}x${viewport.height}`;
    const before = await assertReachable(page, label);
    if (viewport.width === 1366)
      check(
        before.scrollHeight > before.clientHeight && before.bottom > before.innerHeight,
        true,
        `${label}: content is taller than the window, so Sign out starts below the fold`,
      );
    await context.close();
  }

  // 2. Admin: one extra nav row ("Provider memberships"). The local demo is never an admin, so
  //    the row is added to the DOM here; it only makes the list taller, same scroll mechanism.
  {
    const { context, page } = await openDashboard({ width: 1366, height: 680 });
    await page.evaluate(() => {
      const nav = document.querySelector('.sidebar nav');
      const row = nav.lastElementChild.cloneNode(true);
      row.setAttribute('href', '/dashboard/admin/memberships');
      row.querySelector('span').textContent = 'Provider memberships';
      nav.appendChild(row);
    });
    check(await page.locator('.sidebar nav a').count(), 8, 'admin: eight nav rows');
    await assertReachable(page, 'admin 1366x680');
    await context.close();
  }

  // 3. The "before" bug: with the sidebar's own scroll switched off, Sign out sits below the
  //    window's bottom edge and cannot be reached by scrolling the sidebar.
  {
    const { context, page } = await openDashboard({ width: 1366, height: 680 });
    await page.addStyleTag({ content: '.sidebar { overflow-y: visible !important; }' });
    await page.evaluate(() => {
      const sidebar = document.querySelector('.sidebar');
      sidebar.scrollTop = sidebar.scrollHeight;
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const m = await measure(page);
    check(m.bottom > m.innerHeight, true, 'without sidebar scroll, Sign out is below the fold');
    await context.close();
  }

  // 4. Mobile (390px) is unchanged: the sidebar is a normal block, not a scroll box, and the
  //    header icon button signs out.
  {
    const { context, page } = await openDashboard({ width: 390, height: 844 });
    const m = await measure(page);
    check(m.position, 'relative', 'mobile: sidebar is in the page flow');
    check(m.scrollHeight, m.clientHeight, 'mobile: sidebar has no vertical scroll of its own');
    check(m.scrollWidth, m.clientWidth, 'mobile: sidebar has no horizontal scroll of its own');
    check(
      await page.locator('.sidebar .logout').isVisible(),
      false,
      'mobile: sidebar block hidden',
    );
    await page.locator('.mobile-signout').click();
    await page.waitForURL(`${origin}/login`);
    checks++;
    await context.close();
  }

  check(errors, [], 'no page errors or unexpected dialogs');
  check(outbound, [], 'no outbound requests');
  console.log(`Dashboard sidebar sign-out browser checks passed (${checks} checks).`);
} finally {
  await browser?.close();
  server.kill();
}
