// Approved membership wording (EN + BM), 14 Dec 2026. Pins every pair so a later edit
// cannot drift from the approved text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bm: Record<string, string> = JSON.parse(
  readFileSync(new URL('../src/i18n/bm.json', import.meta.url), 'utf8'),
);

const approved: Record<string, string> = {
  'Your free trial ends {date}.': 'Percubaan percuma anda tamat pada {date}.',
  'Your membership is active until {date}.': 'Keahlian anda aktif sehingga {date}.',
  'Your membership ended on {date}. You still have full access for a few more days — renew now to avoid losing it.':
    'Keahlian anda tamat pada {date}. Anda masih ada akses penuh untuk beberapa hari lagi — perbaharui sekarang supaya tidak terputus.',
  "Your membership has expired. You can't accept new bookings or publish your profile until you renew. Your existing bookings are still here.":
    'Keahlian anda telah tamat. Anda tidak boleh terima tempahan baharu atau terbitkan profil sehingga anda perbaharui. Tempahan sedia ada anda masih ada di sini.',
  'Renew your membership': 'Perbaharui keahlian anda',
  'Transfer to our bank account or scan the QR below, then message us on WhatsApp with your proof of payment and this reference: {reference}.':
    'Pindahkan ke akaun bank kami atau imbas kod QR di bawah, kemudian hantar bukti pembayaran kepada kami melalui WhatsApp bersama rujukan ini: {reference}.',
  'Your reference': 'Rujukan anda',
  'Scan to pay': 'Imbas untuk bayar',
  'WhatsApp us — pay RM49 for 1 year': 'WhatsApp kami — bayar RM49 untuk 1 tahun',
  'WhatsApp us — pay RM29.70 for 3 months': 'WhatsApp kami — bayar RM29.70 untuk 3 bulan',
  'WhatsApp us — pay RM99 for 1 year': 'WhatsApp kami — bayar RM99 untuk 1 tahun',
  'WhatsApp us — pay RM49 for 1 year · demo disabled':
    'WhatsApp kami — bayar RM49 untuk 1 tahun · demo dinyahaktifkan',
  'WhatsApp us — pay RM29.70 for 3 months · demo disabled':
    'WhatsApp kami — bayar RM29.70 untuk 3 bulan · demo dinyahaktifkan',
  'WhatsApp us — pay RM99 for 1 year · demo disabled':
    'WhatsApp kami — bayar RM99 untuk 1 tahun · demo dinyahaktifkan',
  "Hi, I'd like to pay for my Service Link membership. Name: {name}. Reference: {reference}. Amount: RM{amount}.":
    'Hai, saya nak bayar keahlian Service Link saya. Nama: {name}. Rujukan: {reference}. Jumlah: RM{amount}.',
  'One plan. All MVP features. 45-day free trial for new providers.':
    'Satu pelan. Semua ciri disertakan. 45 hari percubaan percuma untuk penyedia baharu.',
  'RM49 for your first year': 'RM49 untuk tahun pertama anda',
  'Renew at RM29.70 every 3 months, or RM99 a year — whichever suits you.':
    'Perbaharui pada RM29.70 setiap 3 bulan, atau RM99 setahun — ikut kesesuaian anda.',
  'Pay us directly by bank transfer or QR — no card needed to start your trial.':
    'Bayar terus melalui pindahan bank atau QR — tiada kad diperlukan untuk mula percubaan anda.',
  'Your 45-day trial starts once you confirm your email.':
    'Percubaan 45 hari anda bermula sebaik sahaja anda mengesahkan emel anda.',
  'Your Service Link membership has expired. Renew to accept new bookings or publish your profile.':
    'Keahlian Service Link anda telah tamat. Perbaharui untuk terima tempahan baharu atau terbitkan profil.',
  "This provider isn't accepting new bookings right now. Please check back later.":
    'Penyedia servis ini tidak menerima tempahan baharu buat masa ini. Sila semak semula kemudian.',
  'Provider memberships': 'Keahlian penyedia',
  Status: 'Status',
  'Access until': 'Akses sehingga',
  Reference: 'Rujukan',
  '+3 months': '+3 bulan',
  '+12 months': '+12 bulan',
  'Grant {months} months to {name}? New access until: {date}.':
    'Beri {months} bulan kepada {name}? Akses baharu sehingga: {date}.',
  "You don't have access to this page.": 'Anda tiada akses ke halaman ini.',
  'Free trial': 'Percubaan percuma',
  Active: 'Aktif',
  'Renew soon': 'Perbaharui tidak lama lagi',
  Expired: 'Tamat tempoh',
};

test('approved membership wording (EN keys and BM values) is used verbatim', () => {
  for (const [k, v] of Object.entries(approved)) assert.equal(bm[k], v, k);
});

test('placeholders in each BM value match its EN key', () => {
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  for (const k of Object.keys(approved)) assert.deepEqual(slots(bm[k]), slots(k), k);
});
