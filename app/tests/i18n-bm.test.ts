// BM dictionary guards: no untranslated product jargon, every literal t() key has a BM
// value, and pricing/plan figures stay identical between EN keys and BM values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const bm: Record<string, string> = JSON.parse(readFileSync(join(src, 'i18n/bm.json'), 'utf8'));

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

// Figures as a sorted multiset: RM amounts and bare numbers (14 days, 120 characters, ...).
const figures = (s: string) =>
  (s.match(/RM\s?\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g) ?? []).map((f) => f.replace(/\s/g, '')).sort();

// The one exception: the plan tagline, whose BM ("Semua ciri MVP") was approved verbatim
// with the membership wording (relayed by the lead, 14 Dec 2026).
const approvedJargon = ['One plan. All MVP features. 45-day free trial for new providers.'];

test('no BM value keeps MVP / gateway / membership / headline wording', () => {
  const offenders = Object.entries(bm).filter(
    ([k, v]) => !approvedJargon.includes(k) && /\b(MVP|gateway|membership|headline)\b/i.test(v),
  );
  assert.deepEqual(offenders, []);
});

test('every literal t() key used in src exists in bm.json', () => {
  const call = /\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*[,)]/g;
  const missing: string[] = [];
  let count = 0;
  for (const file of sourceFiles(src))
    for (const m of readFileSync(file, 'utf8').matchAll(call)) {
      count++;
      const key = m[2].replace(/\\(.)/g, '$1');
      if (!(key in bm)) missing.push(`${file.slice(src.length)}: ${key}`);
    }
  assert.ok(count > 500, `expected to find the app's t() calls, found ${count}`);
  assert.deepEqual(missing, []);
});

test('RM and numeric figures in BM values match their EN keys', () => {
  const priced = Object.entries(bm).filter(([k, v]) => /RM\s?\d/.test(k + v));
  assert.ok(priced.length >= 10);
  for (const [k, v] of priced) assert.deepEqual(figures(v), figures(k), k);
  for (const k of [
    'One plan. All MVP features. 45-day free trial for new providers.',
    'Add a short headline (up to 120 characters).',
  ])
    assert.deepEqual(figures(bm[k]), figures(k), k);
});

test('plan pricing lines keep their figures (snapshot)', () => {
  const snapshot: Record<string, string[]> = {
    // Handover section 3 (13 Dec 2026): 45-day trial, RM49 first year, RM29.70 / 3 months or RM99 / year.
    'One plan. All MVP features. 45-day free trial for new providers.': ['45'],
    'RM49 for your first year': ['RM49'],
    'Renew at RM29.70 every 3 months, or RM99 a year — whichever suits you.': [
      '3',
      'RM29.70',
      'RM99',
    ],
    'Your 45-day trial starts the moment you sign up.': ['45'],
    'WhatsApp us — pay RM49 for 1 year': ['1', 'RM49'],
    'WhatsApp us — pay RM29.70 for 3 months': ['3', 'RM29.70'],
    'WhatsApp us — pay RM99 for 1 year': ['1', 'RM99'],
  };
  // The superseded offers (14-day trial, RM9.90 monthly, gateway add-on) are gone.
  for (const k of Object.keys(bm)) assert.doesNotMatch(k + bm[k], /RM9\.90|14-day|14 hari/, k);
  for (const [k, expected] of Object.entries(snapshot)) {
    assert.ok(k in bm, k);
    assert.deepEqual(figures(bm[k]), expected, k);
  }
});

test('approved BM wording (Mamu, 11 Dec 2026)', () => {
  const approved: Record<string, string> = {
    'Bank transfer or your QR is enough. A gateway account is optional.':
      'Pindahan bank atau QR anda sudah memadai. Akaun gerbang pembayaran ialah pilihan.',
    'Your headline': 'Tajuk ringkas anda',
    'Add a short headline (up to 120 characters).': 'Tambah tajuk ringkas (sehingga 120 aksara).',
    'CUSTOMER REQUEST': 'PERMINTAAN PELANGGAN',
    'MANUAL ENTRY': 'REKOD MANUAL',
    'No new requests right now. New customer requests will appear here.':
      'Tiada permintaan baharu buat masa ini. Permintaan pelanggan baharu akan dipaparkan di sini.',
    'No bookings in this view yet.': 'Belum ada tempahan dalam paparan ini.',
    'Add accepted manual booking': 'Terima Tempahan Manual',
    'These invoice details save together with your availability and payment details below.':
      'Butiran invois ini disimpan bersama ketersediaan dan maklumat bayaran anda di bawah.',
    'Customer name': 'Nama pelanggan',
    "This is only an estimate based on the service's rate.":
      'Ini hanya anggaran berdasarkan kadar servis.',
    'I confirm the customer agreed to this booking and these details.':
      'Saya sahkan pelanggan telah bersetuju dengan tempahan dan butiran ini.',
    'All times are Malaysia time (MYT). This saves as an accepted booking for your records.':
      'Semua waktu mengikut waktu Malaysia (MYT). Ini akan disimpan sebagai tempahan yang telah diterima untuk rekod anda.',
  };
  for (const [k, v] of Object.entries(approved)) assert.equal(bm[k], v, k);
});
