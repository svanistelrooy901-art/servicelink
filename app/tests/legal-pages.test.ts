// Legal pages guards: /privasi and /terma are public routes, their body text is Mamu's BM
// draft word for word (headings, paragraphs and "- " bullets as <ul><li>), the [ ]
// placeholders stay unfilled, the body is not routed through t(), and the marketplace,
// sales page and signup page link to both pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const read = (p: string) => readFileSync(join(src, p), 'utf8');
const app = read('App.tsx');

// Mamu's approved draft text, exactly as given.
const privacyDraft = `DASAR PRIVASI SERVICE LINK
Tarikh berkuat kuasa: [tarikh]

Service Link ("kami") menghubungkan pelanggan dengan penyedia servis. Dasar ini menerangkan data peribadi yang kami kumpul, cara kami menggunakannya dan hak anda di bawah Akta Perlindungan Data Peribadi 2010 (PDPA).

1. Data yang kami kumpul
- Penyedia servis: nama, emel, nombor telefon (termasuk nombor WhatsApp jika anda pilih untuk tunjukkan), nama perniagaan, maklumat profil, gambar yang anda muat naik, kawasan servis dan bukti bayaran keahlian.
- Pelanggan: nama, nombor telefon atau emel, dan butiran tempahan seperti servis, tarikh, masa dan nota.
- Data teknikal: maklumat asas peranti dan log penggunaan untuk keselamatan dan membaiki masalah.

2. Cara kami gunakan data
- Untuk memaparkan profil penyedia dan menguruskan tempahan.
- Untuk menghubungkan pelanggan dengan penyedia yang dipilih.
- Untuk mengesahkan akaun, mengurus keahlian dan menyemak bukti bayaran.
- Untuk keselamatan, mencegah penyalahgunaan dan menambah baik servis.
Kami tidak menjual data peribadi anda.

3. Siapa yang boleh lihat data anda
- Profil awam penyedia boleh dilihat oleh sesiapa yang melawat Service Link.
- Butiran tempahan dikongsi antara pelanggan dan penyedia yang terlibat sahaja.
- Pembekal teknologi yang menjalankan servis untuk kami (contohnya pengehosan dan pangkalan data), di bawah perjanjian untuk melindungi data.
- Pihak berkuasa jika dikehendaki oleh undang-undang.

4. Penyimpanan dan keselamatan
Data disimpan pada pelayan pembekal pengehosan kami, yang mungkin terletak di luar Malaysia. Kami mengambil langkah munasabah untuk melindunginya, termasuk penyulitan kata laluan. Kami simpan data selagi akaun aktif atau selagi perlu untuk tujuan di atas dan keperluan undang-undang.

5. Hak anda
Anda boleh meminta untuk melihat, membetulkan atau memadam data peribadi anda, atau menarik balik persetujuan. Hubungi kami di [emel]. Kami akan membalas dalam tempoh yang munasabah.

6. Perubahan dasar
Kami mungkin mengemas kini dasar ini. Tarikh di atas menunjukkan versi terkini.

7. Hubungi kami
[Nama pemilik], [emel], [alamat].`;

const termsDraft = `TERMA PENGGUNAAN SERVICE LINK
Tarikh berkuat kuasa: [tarikh]

Dengan menggunakan Service Link, anda bersetuju dengan terma ini.

1. Tentang Service Link
Service Link ialah platform yang menyenaraikan penyedia servis dan membolehkan pelanggan membuat permintaan tempahan. Service Link bukan pihak dalam perjanjian servis antara pelanggan dan penyedia. Kualiti, harga dan pelaksanaan servis adalah tanggungjawab penyedia.

2. Akaun penyedia
- Anda mesti memberi maklumat yang benar dan terkini.
- Anda bertanggungjawab menjaga kata laluan dan semua aktiviti dalam akaun anda.
- Anda hanya boleh menyenaraikan servis yang anda sah tawarkan.

3. Tempoh percubaan dan keahlian
- Penyedia baharu mendapat tempoh percubaan penuh selama 45 hari bermula dari pengesahan emel.
- Selepas itu, keahlian berbayar diperlukan untuk terus menerima tempahan baharu. Harga dan pakej seperti di halaman harga Service Link.
- Bayaran dibuat terus kepada kami (pindahan bank atau QR) dan bukti bayaran dihantar melalui butang WhatsApp. Keahlian diaktifkan selepas bayaran disahkan.
- Jika keahlian tamat, profil anda kekal dipaparkan tetapi tidak boleh menerima tempahan baharu sehingga diperbaharui.
- [dasar bayaran balik]

4. Tempahan
- Permintaan tempahan bukan tempahan yang disahkan sehingga penyedia mengesahkannya.
- Pelanggan dan penyedia perlu berurusan dengan jujur dan menghormati masa yang dipersetujui.
- Sebarang pertikaian tentang servis atau bayaran servis diselesaikan antara pelanggan dan penyedia.

5. Kandungan anda
Anda kekal memiliki gambar dan teks yang anda muat naik. Anda memberi kami kebenaran untuk memaparkannya di Service Link. Jangan muat naik kandungan yang palsu, menyalahi undang-undang atau melanggar hak orang lain.

6. Larangan
- Menyalahgunakan platform, menghantar spam atau menipu pengguna lain.
- Cuba menceroboh atau mengganggu sistem.
- Menggunakan data pengguna lain untuk tujuan selain tempahan.
Kami boleh menggantung atau menutup akaun yang melanggar terma ini.

7. Had tanggungjawab
Service Link disediakan "seadanya". Setakat yang dibenarkan oleh undang-undang, kami tidak bertanggungjawab atas kerugian yang timbul daripada servis yang diberikan oleh penyedia atau gangguan pada platform.

8. Perubahan terma
Kami mungkin mengemas kini terma ini. Penggunaan berterusan selepas perubahan bermakna anda menerimanya.

9. Undang-undang
Terma ini tertakluk kepada undang-undang Malaysia.

10. Hubungi kami
[Nama pemilik], [emel].`;

type Block = [tag: string, text: string];

// Draft -> blocks: first line is the h1, "N. ..." lines are h2, "- " lines are li, the rest p.
function draftBlocks(draft: string): Block[] {
  return draft
    .split('\n')
    .filter((l) => l.trim())
    .map((l, i): Block => {
      if (i === 0) return ['h1', l];
      if (l.startsWith('- ')) return ['li', l.slice(2)];
      if (/^\d+\. /.test(l)) return ['h2', l];
      return ['p', l];
    });
}

// Page source -> blocks: every h1/h2/p/li inside the <article>, JSX whitespace collapsed the
// way React renders it (line breaks inside text become single spaces).
function pageBlocks(source: string): Block[] {
  const article = source.slice(source.indexOf('<article'), source.indexOf('</article>'));
  return [...article.matchAll(/<(h1|h2|p|li)>([\s\S]*?)<\/\1>/g)].map(([, tag, body]) => [
    tag,
    body.replace(/\s+/g, ' ').trim(),
  ]);
}

for (const [route, file, component, draft, h1] of [
  ['/privasi', 'PrivacyPage', 'PrivacyPage', privacyDraft, 'DASAR PRIVASI SERVICE LINK'],
  ['/terma', 'TermsPage', 'TermsPage', termsDraft, 'TERMA PENGGUNAAN SERVICE LINK'],
] as const) {
  const page = read(`pages/${file}.tsx`);

  test(`${route} is a public route (not gated by usingLocal)`, () => {
    assert.ok(app.includes(`<Route path="${route}" element={<${component} />} />`), route);
    assert.ok(app.includes(`import { ${component} } from './pages/${file}';`));
  });

  test(`${route} renders Mamu's draft word for word, bullets as list items`, () => {
    assert.deepEqual(pageBlocks(page), draftBlocks(draft));
    assert.equal(page.match(/<h1>/g)?.length, 1);
    assert.ok(page.includes(`<h1>${h1}</h1>`));
    // Every "- " bullet sits inside a <ul>, and no stray "- " text made it to the page.
    const items = draftBlocks(draft).filter(([tag]) => tag === 'li').length;
    assert.equal(page.match(/<li>/g)?.length, items);
    assert.doesNotMatch(page, />\s*- /);
  });

  test(`${route} keeps every [ ] placeholder unfilled`, () => {
    const placeholders = draft.match(/\[[^\]]+\]/g) ?? [];
    assert.ok(placeholders.length >= 3);
    const text = pageBlocks(page)
      .map(([, s]) => s)
      .join('\n');
    assert.deepEqual(text.match(/\[[^\]]+\]/g), placeholders);
  });

  test(`${route} body text is not routed through t()`, () => {
    const article = page.slice(page.indexOf('<article'), page.indexOf('</article>'));
    assert.doesNotMatch(article, /\bt\(/);
    assert.match(article, /lang="ms"/);
  });
}

test('privacy page placeholders: [tarikh], [emel] (twice), [Nama pemilik], [alamat]', () => {
  const text = pageBlocks(read('pages/PrivacyPage.tsx')).join('\n');
  for (const p of ['[tarikh]', '[Nama pemilik]', '[alamat]']) assert.ok(text.includes(p), p);
  assert.equal(text.match(/\[emel\]/g)?.length, 2);
});

test('terms page placeholders: [tarikh], [dasar bayaran balik], [Nama pemilik], [emel]', () => {
  const text = pageBlocks(read('pages/TermsPage.tsx')).join('\n');
  for (const p of ['[tarikh]', '[dasar bayaran balik]', '[Nama pemilik]', '[emel]'])
    assert.ok(text.includes(p), p);
});

const footerLinks =
  '<Link to="/privasi">Dasar Privasi</Link> · <Link to="/terma">Terma Penggunaan</Link>';

for (const file of ['MarketplacePage', 'ForProvidersPage', 'PrivacyPage', 'TermsPage']) {
  test(`${file} footer keeps the brand line and links to both legal pages`, () => {
    const page = read(`pages/${file}.tsx`);
    const footer =
      '<p className="market-footer">{t(\'Service Link · A Digital Sambal product\')}</p>';
    assert.ok(page.includes(footer), 'brand footer line intact');
    assert.ok(page.includes(footerLinks), 'legal links');
    assert.ok(page.indexOf(footer) < page.indexOf(footerLinks), 'links follow the footer line');
  });
}

test('signup page: plain consent line (no checkbox) linking to /terma and /privasi', () => {
  const page = read('pages/SignupPage.tsx');
  const line = page.match(/<p className="tiny">\s*Dengan mendaftar[\s\S]*?<\/p>/)?.[0];
  assert.ok(line, 'consent line present');
  assert.equal(
    line
      .replace(/\{' '\}/g, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    'Dengan mendaftar, anda bersetuju dengan Terma Penggunaan dan Dasar Privasi',
  );
  assert.ok(line.includes('<Link to="/terma">Terma Penggunaan</Link>'));
  assert.ok(line.includes('<Link to="/privasi">Dasar Privasi</Link>'));
  assert.doesNotMatch(page, /type="checkbox"/);
  assert.ok(page.indexOf('</form>') < page.indexOf('Dengan mendaftar'), 'below the form');
});
