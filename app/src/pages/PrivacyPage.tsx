// Dasar Privasi (/privasi). Mamu's final, approved BM text, used word for word (approved 24 Dec
// 2026, 22:35 MYT). Plain JSX on purpose (not t() / bm.json): there is no English source.
import { t } from '../i18n';
import { Link } from 'react-router-dom';
import { ServiceLinkBrand } from '../components/ServiceLinkBrand';
export function PrivacyPage() {
  return (
    <div className="marketplace-page">
      <header className="public-header">
        <Link to="/marketplace">
          <ServiceLinkBrand />
        </Link>
      </header>
      <main className="marketplace-main">
        <article className="legal-page" lang="ms">
          <h1>DASAR PRIVASI SERVICE LINK</h1>
          <p>
            <strong>Tarikh berkuat kuasa:</strong> 24 Disember 2026
          </p>
          <p>
            Service Link (“Service Link”, “kami”) ialah platform dalam talian yang membantu penyedia
            servis, seperti jurusolek, jurugambar, pengasuh, penjaga pantang dan tukang cuci,
            menerima permintaan tempahan daripada pelanggan. Service Link dikendalikan oleh Mohd
            Safwan Bin Bukhari di bawah jenama Digital Sambal.
          </p>
          <p>
            Dasar ini menerangkan data peribadi yang kami kumpul, sebab kami mengumpulnya, dengan
            siapa data itu dikongsi dan hak anda di bawah Akta Perlindungan Data Peribadi 2010
            (“PDPA”). Dengan menggunakan Service Link, anda bersetuju data anda diproses seperti
            yang diterangkan di sini.
          </p>

          <h2>1. Siapa yang bertanggungjawab ke atas data anda</h2>
          <p>
            Mohd Safwan Bin Bukhari ialah pengguna data bagi data peribadi yang diproses melalui
            Service Link. Penyedia servis yang menerima tempahan anda juga menggunakan butiran
            tempahan anda untuk memberikan servis, dan mereka bertanggungjawab ke atas cara mereka
            menggunakan data itu di luar Service Link.
          </p>

          <h2>2. Data yang kami kumpul</h2>
          <p>
            <strong>Penyedia servis:</strong>
          </p>
          <ul>
            <li>
              Butiran akaun: alamat emel dan kata laluan. Kata laluan disimpan dalam bentuk yang
              disulitkan sehala (hash), jadi kami tidak dapat melihatnya.
            </li>
            <li>
              Profil: nama atau nama perniagaan, nama pautan profil, penerangan, senarai servis dan
              harga, kawasan servis, waktu operasi dan ketersediaan, serta gambar profil, gambar
              sampul dan galeri.
            </li>
            <li>
              Nombor telefon atau WhatsApp jika anda memilih untuk memaparkannya, serta pautan media
              sosial anda.
            </li>
            <li>
              Maklumat bayaran untuk pelanggan: nama bank, nama pemegang akaun, nombor akaun dan kod
              QR bayaran yang anda masukkan supaya pelanggan boleh membayar deposit atau baki terus
              kepada anda. Jika anda menggunakan invois, kami juga menyimpan butiran invois anda
              seperti nama dan nombor pendaftaran perniagaan, maklumat hubungan, alamat dan logo.
            </li>
            <li>
              Keahlian: tarikh tempoh percubaan, tarikh tamat keahlian, nombor rujukan bayaran dan
              rekod kelulusan, serta bukti bayaran yang anda hantar kepada kami melalui WhatsApp.
            </li>
          </ul>
          <p>
            <strong>Pelanggan:</strong>
          </p>
          <ul>
            <li>Nama, nombor telefon bimbit dan alamat emel (pilihan).</li>
            <li>
              Butiran tempahan: servis yang dipilih, tarikh dan masa, negeri dan kawasan, nota
              kepada penyedia dan butiran majlis jika berkaitan.
            </li>
            <li>
              Status bayaran tempahan, contohnya apabila anda menandakan bahawa anda sudah membayar,
              serta rekod perubahan status tempahan.
            </li>
            <li>
              Pautan peribadi tempahan anda. Kami menyimpan versi berkod (hash) pautan itu sahaja.
            </li>
          </ul>
          <p>
            <strong>Data teknikal:</strong>
          </p>
          <ul>
            <li>
              Alamat IP, yang digunakan dalam bentuk berkod untuk mengehadkan cubaan log masuk dan
              permintaan yang berlebihan.
            </li>
            <li>
              Log pelayan asas daripada pembekal pengehosan kami, seperti jenis pelayar dan masa
              akses, untuk keselamatan dan membaiki masalah.
            </li>
          </ul>
          <p>
            <strong>Maklumat yang tidak perlu anda berikan:</strong> Jangan masukkan maklumat
            sensitif seperti nombor kad pengenalan, maklumat kesihatan atau butiran terperinci
            tentang kanak-kanak dalam nota tempahan, melainkan benar-benar perlu untuk servis itu.
            Jika anda memasukkannya, anda bersetuju maklumat itu dikongsi dengan penyedia bagi
            tujuan servis tersebut.
          </p>

          <h2>3. Tujuan kami menggunakan data</h2>
          <ul>
            <li>Membuka dan mengurus akaun, mengesahkan emel dan menetapkan semula kata laluan.</li>
            <li>Memaparkan profil awam penyedia.</li>
            <li>
              Menghantar permintaan tempahan kepada penyedia dan membolehkan kedua-dua pihak
              mengurus tempahan.
            </li>
            <li>
              Memaparkan maklumat bayaran penyedia kepada pelanggan yang membuat tempahan dengannya.
            </li>
            <li>Mengurus tempoh percubaan dan keahlian, termasuk menyemak bayaran keahlian.</li>
            <li>
              Menjaga keselamatan platform, mencegah spam dan penipuan, serta membaiki masalah
              teknikal.
            </li>
            <li>Menjawab pertanyaan, permintaan dan aduan.</li>
            <li>Mematuhi undang-undang.</li>
          </ul>
          <p>
            Kami tidak menjual data peribadi anda dan tidak menggunakannya untuk iklan pihak ketiga.
            Kami menghantar emel berkaitan akaun, seperti pengesahan emel, tetapan semula kata
            laluan dan notis perubahan dasar. Kami tidak menghantar emel pemasaran tanpa persetujuan
            anda.
          </p>

          <h2>4. Maklumat wajib dan pilihan</h2>
          <p>
            Bagi penyedia, alamat emel dan kata laluan adalah wajib. Bagi pelanggan, nama dan nombor
            telefon bimbit adalah wajib. Tanpa maklumat ini, kami tidak dapat membuka akaun atau
            menghantar permintaan tempahan. Maklumat lain adalah pilihan.
          </p>

          <h2>5. Siapa yang boleh melihat data anda</h2>
          <ul>
            <li>
              <strong>Orang awam:</strong> profil awam penyedia, termasuk nombor WhatsApp jika
              penyedia memilih untuk memaparkannya.
            </li>
            <li>
              <strong>Penyedia:</strong> butiran tempahan pelanggan yang membuat tempahan dengannya.
            </li>
            <li>
              <strong>Pelanggan:</strong> maklumat bayaran penyedia bagi tempahan yang berkaitan.
            </li>
            <li>
              <strong>Kami:</strong> untuk sokongan, pengurusan keahlian dan keselamatan.
            </li>
            <li>
              <strong>Pembekal servis kami:</strong> Cloudflare, Inc. (pengehosan, pangkalan data,
              storan gambar dan keselamatan) dan Brevo (penghantaran emel akaun). Mereka memproses
              data bagi pihak kami sahaja.
            </li>
            <li>
              <strong>WhatsApp:</strong> apabila anda menekan butang WhatsApp, aplikasi WhatsApp
              dibuka. Perbualan di WhatsApp tertakluk kepada dasar privasi WhatsApp, dan kami tidak
              melihatnya kecuali mesej yang dihantar kepada kami.
            </li>
            <li>
              <strong>Pihak berkuasa:</strong> jika dikehendaki oleh undang-undang atau untuk
              melindungi hak dan keselamatan pengguna.
            </li>
            <li>
              <strong>Pemilik baharu:</strong> jika Service Link dijual atau dipindahkan, data boleh
              dipindahkan kepada pemilik baharu yang akan terikat dengan dasar ini.
            </li>
          </ul>

          <h2>6. Pemindahan data ke luar Malaysia</h2>
          <p>
            Pembekal servis kami menyimpan dan memproses data di pusat data di luar Malaysia,
            termasuk di rantau Asia Pasifik, Eropah dan Amerika Syarikat. Kami memilih pembekal yang
            mempunyai langkah perlindungan data yang kukuh.
          </p>

          <h2>7. Tempoh simpanan</h2>
          <ul>
            <li>
              <strong>Akaun penyedia:</strong> selagi akaun aktif. Jika anda meminta akaun ditutup,
              kami akan memadam akaun, profil, gambar dan maklumat bayaran anda dalam tempoh 30
              hari, kecuali rekod tempahan dan rekod bayaran keahlian yang disimpan seperti di
              bawah.
            </li>
            <li>
              <strong>Tempahan:</strong> disimpan selagi perlu untuk mengurus tempahan,
              menyelesaikan pertikaian dan mematuhi undang-undang.
            </li>
            <li>
              <strong>Rekod bayaran keahlian:</strong> disimpan sehingga 7 tahun bagi tujuan cukai
              dan perakaunan.
            </li>
            <li>
              <strong>Data teknikal:</strong> disimpan untuk tempoh yang singkat sahaja. Pautan
              pengesahan dan tetapan semula kata laluan tamat tempoh dengan sendirinya.
            </li>
          </ul>

          <h2>8. Keselamatan</h2>
          <p>
            Kami menggunakan sambungan HTTPS, menyimpan kata laluan dan pautan peribadi dalam bentuk
            berkod, mengehadkan akses mengikut peranan dan mengehadkan cubaan log masuk. Tiada
            sistem yang selamat sepenuhnya. Jika berlaku pencerobohan data yang mungkin menyebabkan
            kemudaratan yang ketara, kami akan memaklumkan pengguna yang terjejas dan pihak berkuasa
            seperti yang dikehendaki oleh undang-undang.
          </p>

          <h2>9. Kuki dan storan pelayar</h2>
          <p>
            Service Link tidak menggunakan kuki iklan atau penjejak pihak ketiga. Kami menggunakan
            storan setempat pelayar (local storage) untuk menyimpan sesi log masuk, sehingga 30 hari
            atau sehingga anda log keluar, dan pilihan bahasa anda. Cloudflare mungkin menetapkan
            kuki teknikal untuk tujuan keselamatan. Anda boleh memadam storan ini melalui tetapan
            pelayar, tetapi anda perlu log masuk semula.
          </p>

          <h2>10. Hak anda</h2>
          <p>Di bawah PDPA, anda berhak untuk:</p>
          <ul>
            <li>meminta salinan data peribadi anda;</li>
            <li>
              membetulkan data yang tidak tepat (penyedia juga boleh mengemas kini profil sendiri
              dalam papan pemuka);
            </li>
            <li>menarik balik persetujuan dan meminta akaun atau data anda dipadam;</li>
            <li>meminta kami berhenti menghantar sebarang mesej pemasaran;</li>
            <li>
              meminta salinan data anda dalam format digital, setakat yang dibenarkan oleh
              undang-undang.
            </li>
          </ul>
          <p>
            Untuk membuat permintaan, emel kepada svanistelrooy901@gmail.com dengan nama anda,
            alamat emel atau nombor telefon yang digunakan di Service Link, dan permintaan anda.
            Kami mungkin meminta pengesahan identiti sebelum bertindak. Kami akan membalas dalam
            tempoh 21 hari. Bagi data tempahan, kami akan memadam data dalam sistem kami, tetapi
            salinan yang telah disimpan sendiri oleh penyedia, contohnya nombor telefon dalam
            telefon mereka, berada di luar kawalan kami.
          </p>
          <p>
            Jika anda tidak berpuas hati dengan jawapan kami, anda boleh membuat aduan kepada
            Jabatan Perlindungan Data Peribadi (JPDP).
          </p>

          <h2>11. Kanak-kanak</h2>
          <p>
            Penyedia mestilah berumur 18 tahun ke atas. Pelanggan di bawah 18 tahun perlu mendapat
            kebenaran ibu bapa atau penjaga. Tempahan bagi servis yang melibatkan kanak-kanak,
            seperti pengasuh, hendaklah dibuat oleh ibu bapa atau penjaga, yang bersetuju bahawa
            maklumat minimum tentang kanak-kanak itu dikongsi dengan penyedia.
          </p>

          <h2>12. Perubahan dasar</h2>
          <p>
            Kami mungkin mengemas kini dasar ini. Tarikh berkuat kuasa di atas menunjukkan versi
            terkini. Bagi perubahan besar, kami akan memaklumkan melalui emel atau notis di Service
            Link sekurang-kurangnya 7 hari sebelum ia berkuat kuasa.
          </p>

          <h2>13. Hubungi kami</h2>
          <p>Mohd Safwan Bin Bukhari, Service Link (Digital Sambal)</p>
          <p>Emel: svanistelrooy901@gmail.com</p>
        </article>
        <p className="market-footer">{t('Service Link · A Digital Sambal product')}</p>
        <p className="legal-links">
          <Link to="/privasi">Dasar Privasi</Link> · <Link to="/terma">Terma Penggunaan</Link>
        </p>
      </main>
    </div>
  );
}
