// Provider sales page guards: route exists, approved EN/BM copy is exact, step 3 makes no
// email/WhatsApp promise, the page stays static and reuses only the existing plan figures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const bm: Record<string, string> = JSON.parse(readFileSync(join(src, 'i18n/bm.json'), 'utf8'));
const app = readFileSync(join(src, 'App.tsx'), 'utf8');
const page = readFileSync(join(src, 'pages/ForProvidersPage.tsx'), 'utf8');
const card = readFileSync(join(src, 'components/PricingCard.tsx'), 'utf8');

const approved: Record<string, string> = {
  'List your services. Let customers find you.':
    'Senaraikan perkhidmatan anda. Biar pelanggan jumpa anda.',
  '45 days free trial, no credit card needed.':
    '45 hari percubaan percuma, tiada kad kredit diperlukan.',
  'Sign up and complete your profile': 'Daftar akaun & lengkapkan profil anda',
  'Customers find you on Service Link': 'Pelanggan jumpa anda di Service Link',
  'Get booking requests in your dashboard': 'Terima permintaan tempahan dalam dashboard anda',
  'You handle the booking and payment directly with your customer':
    'Anda uruskan tempahan & bayaran terus dengan pelanggan',
  'One simple profile — no hassle': 'Satu profil mudah, tiada kerumitan',
  'Visible to customers across Malaysia': 'Kelihatan kepada pelanggan di seluruh Malaysia',
  'No commission cut — you keep 100% of what you charge':
    'Tiada potongan komisen, anda simpan 100% bayaran anda',
  'Start free for 45 days': 'Mula percuma selama 45 hari',
  'Create your free account': 'Buat akaun percuma',
  'How it works': 'Macam mana ia berfungsi',
  'Why join Service Link': 'Kenapa sertai Service Link',
};

test('App.tsx routes /for-providers to the sales page', () => {
  assert.match(app, /<Route path="\/for-providers" element={<ForProvidersPage \/>} \/>/);
});

test('approved sales page EN keys have their exact BM values', () => {
  assert.equal(Object.keys(approved).length, 13);
  for (const [en, value] of Object.entries(approved)) assert.equal(bm[en], value, en);
});

test('every approved sales page key is used on the page', () => {
  for (const en of Object.keys(approved)) assert.ok(page.includes(`t('${en}')`), en);
});

test('step 3 does not promise email or WhatsApp notifications', () => {
  const en = 'Get booking requests in your dashboard';
  for (const s of [en, bm[en]]) assert.doesNotMatch(s, /email|emel|whatsapp/i);
});

test('sales page stays static and adds no new RM figure', () => {
  assert.doesNotMatch(page, /repository|authClient/);
  // The price card is the shared PricingCard; the page itself types no RM figure.
  assert.ok(page.includes('<PricingCard variant="intro" />'));
  assert.deepEqual(page.match(/RM\s?\d+(?:\.\d+)?/g) ?? [], []);
  // The card's literal figures are the plan prices plus the derived yearly saving
  // (4 × RM29.70 − RM99). RM9.90 is computed (RM29.70 ÷ 3), never typed.
  const figures = card.match(/RM\s?\d+(?:\.\d+)?/g) ?? [];
  assert.ok(figures.length > 0);
  for (const f of figures) assert.ok(['RM49', 'RM29.70', 'RM99', 'RM19.80'].includes(f), f);
});

test('exactly two signup CTAs (hero and final)', () => {
  assert.equal(page.match(/to="\/signup"/g)?.length, 2);
});

test('page has a single h1 and h2 section headings', () => {
  assert.equal(page.match(/<h1[\s>]/g)?.length, 1);
  assert.ok(page.includes('<h2 className="provider-sales-heading">{t(\'How it works\')}</h2>'));
  assert.ok(
    page.includes('<h2 className="provider-sales-heading">{t(\'Why join Service Link\')}</h2>'),
  );
});

test('marketplace bridge line: plain question, only "List your business" links to /for-providers', () => {
  const market = readFileSync(join(src, 'pages/MarketplacePage.tsx'), 'utf8');
  assert.equal(bm['Are you a service provider?'], 'Anda penyedia perkhidmatan?');
  assert.equal(bm['List your business'], 'Senaraikan perniagaan anda');
  assert.match(
    market,
    /\{t\('Are you a service provider\?'\)\}\{' '\}\s*<Link to="\/for-providers">\{t\('List your business'\)\}<\/Link>/,
  );
  assert.ok(
    market.indexOf("t('List your business')") < market.indexOf('className="market-footer"'),
  );
});
