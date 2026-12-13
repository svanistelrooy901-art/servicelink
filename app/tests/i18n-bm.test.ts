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

test('no BM value keeps MVP / gateway / membership / headline wording', () => {
  const offenders = Object.entries(bm).filter(([, v]) =>
    /\b(MVP|gateway|membership|headline)\b/i.test(v),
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
    'One plan. All MVP features. 14-day free trial.',
    'Add a short headline (up to 120 characters).',
  ])
    assert.deepEqual(figures(bm[k]), figures(k), k);
});

test('plan pricing lines keep their figures (snapshot)', () => {
  const snapshot: Record<string, string[]> = {
    'RM9.90': ['RM9.90'],
    'Or RM49 for your first annual year.': ['RM49'],
    'Renews at RM99/year from year two.': ['RM99'],
    'RM9.90 monthly or RM49 first annual year': ['RM49', 'RM9.90'],
    'Annual renewal RM99 from year two. Optional gateway included; transaction charges separate.': [
      'RM99',
    ],
    'RM9.90 monthly · RM49 first annual year': ['RM49', 'RM9.90'],
    'RM99/year on annual renewal from year two.': ['RM99'],
    '14-day free trial': ['14'],
    'One plan · 14-day free trial': ['14'],
    'One plan. All MVP features. 14-day free trial.': ['14'],
  };
  for (const [k, expected] of Object.entries(snapshot)) {
    assert.ok(k in bm, k);
    assert.deepEqual(figures(bm[k]), expected, k);
  }
});

test('approved BM wording (Mamu, 11 Dec 2026)', () => {
  const approved: Record<string, string> = {
    'One plan. All MVP features. 14-day free trial.':
      'Satu pelan. Semua ciri disertakan. Percubaan percuma 14 hari.',
    'All MVP features included. Gateway optional. Transaction charges separate. Billing is not activated yet.':
      'Semua ciri disertakan. Penggunaan gerbang pembayaran ialah pilihan. Caj transaksi berasingan. Bil belum diaktifkan.',
    'Bank transfer or your QR is enough. A gateway account is optional.':
      'Pindahan bank atau QR anda sudah memadai. Akaun gerbang pembayaran ialah pilihan.',
    'Annual renewal RM99 from year two. Optional gateway included; transaction charges separate.':
      'Pembaharuan tahunan RM99 mulai tahun kedua. Gerbang pembayaran pilihan disertakan; caj transaksi berasingan.',
    'Gateway use is optional. Transaction charges are separate.':
      'Penggunaan gerbang pembayaran ialah pilihan. Caj transaksi berasingan.',
    'Membership checkout and trial activation are not enabled in this foundation.':
      'Pembayaran keahlian dan pengaktifan percubaan belum diaktifkan dalam versi ini.',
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
    "This is only an estimate based on the service's rate.": 'Ini hanya anggaran berdasarkan kadar servis.',
    'I confirm the customer agreed to this booking and these details.':
      'Saya sahkan pelanggan telah bersetuju dengan tempahan dan butiran ini.',
    'All times are Malaysia time (MYT). This saves as an accepted booking for your records.':
      'Semua waktu mengikut waktu Malaysia (MYT). Ini akan disimpan sebagai tempahan yang telah diterima untuk rekod anda.',
  };
  for (const [k, v] of Object.entries(approved)) assert.equal(bm[k], v, k);
});
