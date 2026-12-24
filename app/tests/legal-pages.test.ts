// Legal pages guards: /privasi and /terma are public routes, their body text is Mamu's final
// approved BM text word for word (headings, paragraphs, bullets as <ul><li>, bold as
// <strong>), no [ ] placeholder is left, the body is not routed through t(), and the
// marketplace, sales page and signup page link to both pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const read = (p: string) => readFileSync(join(src, p), 'utf8');
const app = read('App.tsx');

// Mamu's final approved text, exactly as given: "## " is the h1, "### " an h2, "- " a bullet,
// **text** is bold and any other line is a paragraph.
const privacyText = `## DASAR PRIVASI SERVICE LINK

**Tarikh berkuat kuasa:** 24 Disember 2026

Service Link (“Service Link”, “kami”) ialah platform dalam talian yang membantu penyedia servis, seperti jurusolek, jurugambar, pengasuh, penjaga pantang dan tukang cuci, menerima permintaan tempahan daripada pelanggan. Service Link dikendalikan oleh Mohd Safwan Bin Bukhari di bawah jenama Digital Sambal.

Dasar ini menerangkan data peribadi yang kami kumpul, sebab kami mengumpulnya, dengan siapa data itu dikongsi dan hak anda di bawah Akta Perlindungan Data Peribadi 2010 (“PDPA”). Dengan menggunakan Service Link, anda bersetuju data anda diproses seperti yang diterangkan di sini.

### 1. Siapa yang bertanggungjawab ke atas data anda

Mohd Safwan Bin Bukhari ialah pengguna data bagi data peribadi yang diproses melalui Service Link. Penyedia servis yang menerima tempahan anda juga menggunakan butiran tempahan anda untuk memberikan servis, dan mereka bertanggungjawab ke atas cara mereka menggunakan data itu di luar Service Link.

### 2. Data yang kami kumpul

**Penyedia servis:**

- Butiran akaun: alamat emel dan kata laluan. Kata laluan disimpan dalam bentuk yang disulitkan sehala (hash), jadi kami tidak dapat melihatnya.
- Profil: nama atau nama perniagaan, nama pautan profil, penerangan, senarai servis dan harga, kawasan servis, waktu operasi dan ketersediaan, serta gambar profil, gambar sampul dan galeri.
- Nombor telefon atau WhatsApp jika anda memilih untuk memaparkannya, serta pautan media sosial anda.
- Maklumat bayaran untuk pelanggan: nama bank, nama pemegang akaun, nombor akaun dan kod QR bayaran yang anda masukkan supaya pelanggan boleh membayar deposit atau baki terus kepada anda. Jika anda menggunakan invois, kami juga menyimpan butiran invois anda seperti nama dan nombor pendaftaran perniagaan, maklumat hubungan, alamat dan logo.
- Keahlian: tarikh tempoh percubaan, tarikh tamat keahlian, nombor rujukan bayaran dan rekod kelulusan, serta bukti bayaran yang anda hantar kepada kami melalui WhatsApp.

**Pelanggan:**

- Nama, nombor telefon bimbit dan alamat emel (pilihan).
- Butiran tempahan: servis yang dipilih, tarikh dan masa, negeri dan kawasan, nota kepada penyedia dan butiran majlis jika berkaitan.
- Status bayaran tempahan, contohnya apabila anda menandakan bahawa anda sudah membayar, serta rekod perubahan status tempahan.
- Pautan peribadi tempahan anda. Kami menyimpan versi berkod (hash) pautan itu sahaja.

**Data teknikal:**

- Alamat IP, yang digunakan dalam bentuk berkod untuk mengehadkan cubaan log masuk dan permintaan yang berlebihan.
- Log pelayan asas daripada pembekal pengehosan kami, seperti jenis pelayar dan masa akses, untuk keselamatan dan membaiki masalah.

**Maklumat yang tidak perlu anda berikan:** Jangan masukkan maklumat sensitif seperti nombor kad pengenalan, maklumat kesihatan atau butiran terperinci tentang kanak-kanak dalam nota tempahan, melainkan benar-benar perlu untuk servis itu. Jika anda memasukkannya, anda bersetuju maklumat itu dikongsi dengan penyedia bagi tujuan servis tersebut.

### 3. Tujuan kami menggunakan data

- Membuka dan mengurus akaun, mengesahkan emel dan menetapkan semula kata laluan.
- Memaparkan profil awam penyedia.
- Menghantar permintaan tempahan kepada penyedia dan membolehkan kedua-dua pihak mengurus tempahan.
- Memaparkan maklumat bayaran penyedia kepada pelanggan yang membuat tempahan dengannya.
- Mengurus tempoh percubaan dan keahlian, termasuk menyemak bayaran keahlian.
- Menjaga keselamatan platform, mencegah spam dan penipuan, serta membaiki masalah teknikal.
- Menjawab pertanyaan, permintaan dan aduan.
- Mematuhi undang-undang.

Kami tidak menjual data peribadi anda dan tidak menggunakannya untuk iklan pihak ketiga. Kami menghantar emel berkaitan akaun, seperti pengesahan emel, tetapan semula kata laluan dan notis perubahan dasar. Kami tidak menghantar emel pemasaran tanpa persetujuan anda.

### 4. Maklumat wajib dan pilihan

Bagi penyedia, alamat emel dan kata laluan adalah wajib. Bagi pelanggan, nama dan nombor telefon bimbit adalah wajib. Tanpa maklumat ini, kami tidak dapat membuka akaun atau menghantar permintaan tempahan. Maklumat lain adalah pilihan.

### 5. Siapa yang boleh melihat data anda

- **Orang awam:** profil awam penyedia, termasuk nombor WhatsApp jika penyedia memilih untuk memaparkannya.
- **Penyedia:** butiran tempahan pelanggan yang membuat tempahan dengannya.
- **Pelanggan:** maklumat bayaran penyedia bagi tempahan yang berkaitan.
- **Kami:** untuk sokongan, pengurusan keahlian dan keselamatan.
- **Pembekal servis kami:** Cloudflare, Inc. (pengehosan, pangkalan data, storan gambar dan keselamatan) dan Brevo (penghantaran emel akaun). Mereka memproses data bagi pihak kami sahaja.
- **WhatsApp:** apabila anda menekan butang WhatsApp, aplikasi WhatsApp dibuka. Perbualan di WhatsApp tertakluk kepada dasar privasi WhatsApp, dan kami tidak melihatnya kecuali mesej yang dihantar kepada kami.
- **Pihak berkuasa:** jika dikehendaki oleh undang-undang atau untuk melindungi hak dan keselamatan pengguna.
- **Pemilik baharu:** jika Service Link dijual atau dipindahkan, data boleh dipindahkan kepada pemilik baharu yang akan terikat dengan dasar ini.

### 6. Pemindahan data ke luar Malaysia

Pembekal servis kami menyimpan dan memproses data di pusat data di luar Malaysia, termasuk di rantau Asia Pasifik, Eropah dan Amerika Syarikat. Kami memilih pembekal yang mempunyai langkah perlindungan data yang kukuh.

### 7. Tempoh simpanan

- **Akaun penyedia:** selagi akaun aktif. Jika anda meminta akaun ditutup, kami akan memadam akaun, profil, gambar dan maklumat bayaran anda dalam tempoh 30 hari, kecuali rekod tempahan dan rekod bayaran keahlian yang disimpan seperti di bawah.
- **Tempahan:** disimpan selagi perlu untuk mengurus tempahan, menyelesaikan pertikaian dan mematuhi undang-undang.
- **Rekod bayaran keahlian:** disimpan sehingga 7 tahun bagi tujuan cukai dan perakaunan.
- **Data teknikal:** disimpan untuk tempoh yang singkat sahaja. Pautan pengesahan dan tetapan semula kata laluan tamat tempoh dengan sendirinya.

### 8. Keselamatan

Kami menggunakan sambungan HTTPS, menyimpan kata laluan dan pautan peribadi dalam bentuk berkod, mengehadkan akses mengikut peranan dan mengehadkan cubaan log masuk. Tiada sistem yang selamat sepenuhnya. Jika berlaku pencerobohan data yang mungkin menyebabkan kemudaratan yang ketara, kami akan memaklumkan pengguna yang terjejas dan pihak berkuasa seperti yang dikehendaki oleh undang-undang.

### 9. Kuki dan storan pelayar

Service Link tidak menggunakan kuki iklan atau penjejak pihak ketiga. Kami menggunakan storan setempat pelayar (local storage) untuk menyimpan sesi log masuk, sehingga 30 hari atau sehingga anda log keluar, dan pilihan bahasa anda. Cloudflare mungkin menetapkan kuki teknikal untuk tujuan keselamatan. Anda boleh memadam storan ini melalui tetapan pelayar, tetapi anda perlu log masuk semula.

### 10. Hak anda

Di bawah PDPA, anda berhak untuk:

- meminta salinan data peribadi anda;
- membetulkan data yang tidak tepat (penyedia juga boleh mengemas kini profil sendiri dalam papan pemuka);
- menarik balik persetujuan dan meminta akaun atau data anda dipadam;
- meminta kami berhenti menghantar sebarang mesej pemasaran;
- meminta salinan data anda dalam format digital, setakat yang dibenarkan oleh undang-undang.

Untuk membuat permintaan, emel kepada svanistelrooy901@gmail.com dengan nama anda, alamat emel atau nombor telefon yang digunakan di Service Link, dan permintaan anda. Kami mungkin meminta pengesahan identiti sebelum bertindak. Kami akan membalas dalam tempoh 21 hari. Bagi data tempahan, kami akan memadam data dalam sistem kami, tetapi salinan yang telah disimpan sendiri oleh penyedia, contohnya nombor telefon dalam telefon mereka, berada di luar kawalan kami.

Jika anda tidak berpuas hati dengan jawapan kami, anda boleh membuat aduan kepada Jabatan Perlindungan Data Peribadi (JPDP).

### 11. Kanak-kanak

Penyedia mestilah berumur 18 tahun ke atas. Pelanggan di bawah 18 tahun perlu mendapat kebenaran ibu bapa atau penjaga. Tempahan bagi servis yang melibatkan kanak-kanak, seperti pengasuh, hendaklah dibuat oleh ibu bapa atau penjaga, yang bersetuju bahawa maklumat minimum tentang kanak-kanak itu dikongsi dengan penyedia.

### 12. Perubahan dasar

Kami mungkin mengemas kini dasar ini. Tarikh berkuat kuasa di atas menunjukkan versi terkini. Bagi perubahan besar, kami akan memaklumkan melalui emel atau notis di Service Link sekurang-kurangnya 7 hari sebelum ia berkuat kuasa.

### 13. Hubungi kami

Mohd Safwan Bin Bukhari, Service Link (Digital Sambal)

Emel: svanistelrooy901@gmail.com`;

const termsText = `## TERMA PENGGUNAAN SERVICE LINK

**Tarikh berkuat kuasa:** 24 Disember 2026

Terma ini ialah perjanjian antara anda dan Mohd Safwan Bin Bukhari, pengendali Service Link (“kami”). Dengan mendaftar atau menggunakan Service Link, anda bersetuju dengan Terma ini dan Dasar Privasi Service Link. Jika anda tidak bersetuju, sila jangan gunakan Service Link.

### 1. Takrif

- **Service Link** atau **Platform:** laman web dan aplikasi Service Link.
- **Penyedia:** individu atau perniagaan yang menyenaraikan servis di Service Link.
- **Pelanggan:** sesiapa yang membuat permintaan tempahan dengan penyedia.
- **Tempahan:** permintaan untuk servis yang dibuat melalui Service Link.
- **Keahlian:** langganan berbayar yang membolehkan penyedia menerima tempahan baharu.

### 2. Tentang Service Link

Service Link ialah platform yang menyenaraikan penyedia servis dan membolehkan pelanggan membuat permintaan tempahan. Kami hanya menghubungkan pelanggan dengan penyedia.

Kami bukan pihak dalam perjanjian servis antara pelanggan dan penyedia, dan kami bukan majikan, ejen atau rakan kongsi penyedia. Kami tidak menyemak latar belakang, kelayakan atau lesen penyedia, dan tidak menjamin kualiti, keselamatan atau ketepatan masa servis mereka. Pelanggan digalakkan menyemak sendiri portfolio dan kelayakan penyedia sebelum membuat tempahan, terutamanya bagi servis di rumah seperti pengasuh dan penjaga pantang.

### 3. Kelayakan

- Anda mestilah berumur 18 tahun ke atas dan berupaya untuk memasuki kontrak. Pelanggan di bawah 18 tahun perlu mendapat kebenaran ibu bapa atau penjaga.
- Service Link ditujukan untuk servis di Malaysia.

### 4. Akaun

- Setiap penyedia hanya boleh mempunyai satu akaun, kecuali dengan kebenaran kami.
- Anda mesti memberikan maklumat yang benar dan terkini.
- Anda bertanggungjawab menjaga kata laluan anda dan atas semua aktiviti dalam akaun anda. Maklumkan kepada kami segera di svanistelrooy901@gmail.com jika anda mengesyaki akaun anda telah digunakan tanpa kebenaran.
- Kami boleh menolak pendaftaran atau menutup akaun mengikut Seksyen 11.

### 5. Tanggungjawab penyedia

- Pastikan profil, servis, harga, kawasan servis dan ketersediaan anda tepat dan terkini.
- Tawarkan hanya servis yang sah dan yang anda layak berikan, serta pegang sebarang lesen atau permit yang diperlukan.
- Anda menetapkan harga dan terma servis anda sendiri, termasuk deposit, pembatalan dan bayaran balik kepada pelanggan. Maklumkan terma ini dengan jelas kepada pelanggan sebelum menerima sebarang bayaran.
- Balas permintaan tempahan dalam tempoh yang munasabah dan tunaikan tempahan yang telah anda sahkan.
- Akaun bank dan kod QR yang anda paparkan mestilah milik anda sendiri. Sahkan bayaran pelanggan dengan jujur.
- Gunakan data pelanggan hanya untuk tempahan berkaitan. Jangan hantar mesej pemasaran tanpa persetujuan pelanggan, dan patuhi PDPA.
- Anda bertanggungjawab ke atas cukai, insurans dan keselamatan semasa memberikan servis.
- Berkelakuan secara profesional dan menghormati pelanggan.

### 6. Tanggungjawab pelanggan

- Berikan maklumat tempahan yang benar dan hadir atau beri akses pada masa yang dipersetujui.
- Baca harga, deposit dan terma penyedia sebelum membuat bayaran.
- Bayar terus kepada penyedia seperti yang dipersetujui dan simpan bukti bayaran.
- Tandakan tempahan sebagai sudah dibayar hanya selepas anda benar-benar membuat bayaran.
- Layan penyedia dengan hormat.

### 7. Tempahan dan bayaran servis

- Permintaan tempahan belum menjadi tempahan yang sah sehingga penyedia menerimanya.
- Jika penyedia meminta deposit, slot ditahan sementara selepas penyedia menerima permintaan, sehingga tarikh akhir bayaran. Tempahan disahkan selepas penyedia mengesahkan bayaran diterima. Jika bayaran tidak disahkan sebelum tarikh akhir, slot itu dilepaskan.
- Semua bayaran servis dibuat terus antara pelanggan dan penyedia, di luar Service Link. Kami tidak memegang, memproses atau menjamin bayaran itu, dan tidak bertanggungjawab atas bayaran yang hilang, lewat atau dibuat ke akaun yang salah.
- Pembatalan, perubahan dan bayaran balik servis tertakluk kepada terma penyedia dan persetujuan antara pelanggan dan penyedia.
- Sebarang pertikaian tentang servis atau bayaran servis hendaklah diselesaikan antara pelanggan dan penyedia. Atas permintaan, kami boleh membantu menyemak rekod tempahan, tetapi kami tidak wajib berbuat demikian dan pandangan kami tidak mengikat mana-mana pihak. Pihak-pihak boleh mendapatkan remedi melalui saluran undang-undang, seperti Tribunal Tuntutan Pengguna Malaysia.
- Kami tidak akan sesekali meminta pelanggan membayar ke akaun Service Link bagi servis penyedia.

### 8. Tempoh percubaan dan keahlian penyedia

- **Tempoh percubaan:** penyedia baharu mendapat tempoh percubaan percuma selama 45 hari dengan semua ciri, bermula dari tarikh emel disahkan. Tempoh percubaan diberikan sekali sahaja bagi setiap penyedia. Tiada caj automatik selepas tempoh percubaan tamat.
- **Harga:** tahun pertama RM49 untuk 12 bulan, sekali sahaja bagi penyedia baharu. Pembaharuan seterusnya ialah RM29.70 bagi setiap 3 bulan atau RM99 setahun. Tiada pelan bulanan. Harga terkini di halaman harga Service Link diguna pakai.
- **Cara bayaran:** bayar melalui pindahan bank atau QR ke akaun yang dipaparkan dalam papan pemuka Service Link, dengan menyatakan nombor rujukan bayaran anda. Hantar bukti bayaran melalui butang WhatsApp dalam papan pemuka. Keahlian diaktifkan secara manual selepas kami mengesahkan bayaran, biasanya dalam tempoh 1 hari bekerja. Kami tidak akan meminta anda membayar ke akaun lain selain yang dipaparkan dalam papan pemuka.
- **Tiada pembaharuan automatik:** anda bertanggungjawab memperbaharui keahlian sebelum ia tamat. Tarikh tamat dipaparkan dalam papan pemuka.
- **Jika keahlian tamat:** anda masih boleh menerima tempahan baharu selama 7 hari. Selepas itu, profil anda kekal dipaparkan tetapi tidak boleh menerima tempahan baharu. Tempahan sedia ada kekal dalam rekod anda. Keahlian diaktifkan semula selepas bayaran pembaharuan disahkan.
- **Perubahan harga:** kami akan memaklumkan sebarang perubahan harga sekurang-kurangnya 14 hari lebih awal. Perubahan harga tidak menjejaskan tempoh yang telah dibayar.
- **Bayaran balik:** Yuran keahlian tidak dikembalikan selepas keahlian diaktifkan, kecuali bagi (a) bayaran berganda, (b) bayaran dengan nombor rujukan yang salah yang tidak dapat kami padankan, atau (c) bayaran bagi tempoh yang tidak dapat kami aktifkan. Dalam kes ini, bayaran dikembalikan sepenuhnya ke akaun bank anda dalam tempoh 14 hari selepas disahkan.

### 9. Kandungan dan muat naik

- Anda kekal memiliki gambar dan teks yang anda muat naik. Anda memberi kami lesen bukan eksklusif dan percuma untuk menyimpan, memaparkan dan mengubah saiz kandungan itu bagi tujuan mengendalikan Service Link, termasuk memaparkan profil anda dalam senarai penyedia. Kami tidak akan menggunakan gambar anda dalam iklan di luar Service Link tanpa kebenaran anda.
- Anda mesti mempunyai hak ke atas kandungan yang anda muat naik, termasuk kebenaran daripada orang yang muncul dalam gambar, contohnya pelanggan dalam gambar portfolio anda.
- Jangan muat naik kandungan yang palsu, mengelirukan, lucah, berunsur kebencian, menyalahi undang-undang atau melanggar hak orang lain.
- Kami boleh membuang kandungan yang melanggar Terma ini tanpa notis.

### 10. Penggunaan yang dilarang

- Menawarkan servis yang menyalahi undang-undang atau memberikan maklumat palsu.
- Menyamar sebagai orang atau perniagaan lain, atau menggunakan akaun bank orang lain.
- Membuat tempahan palsu, menghantar spam atau menipu pengguna lain.
- Mengumpul data pengguna lain, termasuk secara automatik, atau menggunakannya untuk tujuan selain tempahan.
- Cuba menceroboh, mengganggu atau memintas had dan sistem keselamatan Service Link.
- Mengganggu, mengugut atau menghina pengguna lain.

### 11. Penggantungan dan penamatan

- Kami boleh menggantung atau menutup akaun, dengan atau tanpa notis, jika anda melanggar Terma ini, jika kami mengesyaki penipuan, jika kami menerima aduan yang serius, atau jika dikehendaki oleh undang-undang.
- Anda boleh menutup akaun anda pada bila-bila masa dengan menghantar emel kepada svanistelrooy901@gmail.com.
- Apabila akaun ditutup, profil anda tidak lagi dipaparkan. Yuran keahlian tidak dikembalikan kecuali seperti yang dinyatakan dalam dasar bayaran balik di Seksyen 8.
- Seksyen 7, 9, 13, 14 dan 15 terus terpakai selepas akaun ditutup.

### 12. Ketersediaan platform

Service Link masih dalam fasa awal. Kami mungkin menambah, mengubah atau menghentikan ciri, dan platform mungkin terganggu dari semasa ke semasa untuk penyelenggaraan atau disebabkan masalah teknikal. Kami berusaha menyimpan data dengan selamat, tetapi kami menggalakkan anda menyimpan rekod tempahan penting anda sendiri.

### 13. Penafian dan had tanggungjawab

- Service Link disediakan “seadanya” dan “sebagaimana tersedia”.
- Setakat yang dibenarkan oleh undang-undang, kami tidak bertanggungjawab atas kerugian yang timbul daripada servis yang diberikan oleh penyedia, bayaran antara pelanggan dan penyedia, kelakuan mana-mana pengguna, atau gangguan pada platform. Kami juga tidak bertanggungjawab atas kerugian tidak langsung, seperti kehilangan keuntungan atau peluang perniagaan.
- Jumlah tanggungjawab kami kepada anda tidak melebihi jumlah yuran keahlian yang anda bayar kepada kami dalam tempoh 12 bulan sebelum tuntutan, atau RM100, mengikut mana-mana yang lebih tinggi.
- Tiada apa-apa dalam Terma ini mengehadkan hak yang tidak boleh dikecualikan di bawah undang-undang Malaysia, termasuk Akta Perlindungan Pengguna 1999.

### 14. Tanggung rugi

Penyedia bersetuju untuk menanggung rugi kami atas sebarang tuntutan, kerugian atau kos yang timbul daripada servis yang diberikan oleh penyedia, kandungan yang dimuat naik oleh penyedia, atau pelanggaran Terma ini oleh penyedia.

### 15. Undang-undang dan bidang kuasa

Terma ini tertakluk kepada undang-undang Malaysia. Sebarang pertikaian akan dirujuk kepada mahkamah atau tribunal di Malaysia.

### 16. Perubahan terma

Kami mungkin mengemas kini Terma ini. Bagi perubahan besar, kami akan memaklumkan melalui emel atau notis di Service Link sekurang-kurangnya 7 hari sebelum ia berkuat kuasa. Penggunaan berterusan selepas tarikh itu bermakna anda menerima Terma yang dikemas kini.

### 17. Lain-lain

- Terma ini dan Dasar Privasi ialah keseluruhan perjanjian antara anda dan kami berkaitan penggunaan Service Link.
- Jika mana-mana bahagian Terma ini didapati tidak sah, bahagian lain kekal berkuat kuasa.
- Jika kami tidak menguatkuasakan mana-mana hak, ini tidak bermakna kami melepaskan hak itu.

### 18. Hubungi kami

Mohd Safwan Bin Bukhari, Service Link (Digital Sambal)

Emel: svanistelrooy901@gmail.com`;

type Block = [tag: string, text: string];

// Approved text -> blocks, with **bold** as the <strong> markup the page should hold. A line
// that is only a **label:** is its own paragraph.
function textBlocks(text: string): Block[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => l.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'))
    .map((l): Block => {
      if (l.startsWith('### ')) return ['h2', l.slice(4)];
      if (l.startsWith('## ')) return ['h1', l.slice(3)];
      if (l.startsWith('- ')) return ['li', l.slice(2)];
      return ['p', l];
    });
}

// Number of bullets in each run of consecutive bullets.
function bulletRuns(blocks: Block[]): number[] {
  return blocks
    .map(([tag]) => (tag === 'li' ? 'x' : ' '))
    .join('')
    .split(/ +/)
    .filter(Boolean)
    .map((run) => run.length);
}

// Page source -> blocks: every h1/h2/p/li inside the <article>, JSX whitespace collapsed the
// way React renders it (line breaks inside text become single spaces).
const articleOf = (source: string) =>
  source.slice(source.indexOf('<article'), source.indexOf('</article>'));
function pageBlocks(source: string): Block[] {
  return [...articleOf(source).matchAll(/<(h1|h2|p|li)>([\s\S]*?)<\/\1>/g)].map(([, tag, body]) => [
    tag,
    body.replace(/\s+/g, ' ').trim(),
  ]);
}

for (const [route, file, component, approved, h1] of [
  ['/privasi', 'PrivacyPage', 'PrivacyPage', privacyText, 'DASAR PRIVASI SERVICE LINK'],
  ['/terma', 'TermsPage', 'TermsPage', termsText, 'TERMA PENGGUNAAN SERVICE LINK'],
] as const) {
  const page = read(`pages/${file}.tsx`);

  test(`${route} is a public route (not gated by usingLocal)`, () => {
    assert.ok(app.includes(`<Route path="${route}" element={<${component} />} />`), route);
    assert.ok(app.includes(`import { ${component} } from './pages/${file}';`));
  });

  test(`${route} renders Mamu's approved text word for word, bullets as list items`, () => {
    assert.deepEqual(pageBlocks(page), textBlocks(approved));
    assert.equal(page.match(/<h1>/g)?.length, 1);
    assert.ok(page.includes(`<h1>${h1}</h1>`));
    // Every "- " bullet sits inside a <ul>, and no stray "- " text made it to the page.
    const items = textBlocks(approved).filter(([tag]) => tag === 'li').length;
    assert.equal(page.match(/<li>/g)?.length, items);
    assert.doesNotMatch(page, />\s*- /);
    // Each run of consecutive bullets is one <ul>, and no raw ** or ## markers are left.
    const lists = [...articleOf(page).matchAll(/<ul>([\s\S]*?)<\/ul>/g)];
    assert.deepEqual(
      lists.map(([, list]) => list.match(/<li>/g)?.length),
      bulletRuns(textBlocks(approved)),
    );
    assert.doesNotMatch(articleOf(page), /\*\*|##/);
  });

  test(`${route} has no [ ] placeholder left`, () => {
    assert.ok(pageBlocks(page).length > 0, 'article has text');
    assert.doesNotMatch(articleOf(page), /[[\]]/);
  });

  test(`${route} body text is not routed through t()`, () => {
    const article = articleOf(page);
    assert.doesNotMatch(article, /\bt\(/);
    assert.match(article, /lang="ms"/);
  });
}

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
