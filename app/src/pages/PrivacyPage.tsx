// Dasar Privasi (/privasi). Mamu's own BM draft, used word for word. The body text is plain
// JSX on purpose (not t() / bm.json): there is no English source. Fill the [ ] placeholders
// here when Mamu has the real values.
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
          <p>Tarikh berkuat kuasa: [tarikh]</p>
          <p>
            Service Link ("kami") menghubungkan pelanggan dengan penyedia servis. Dasar ini
            menerangkan data peribadi yang kami kumpul, cara kami menggunakannya dan hak anda di
            bawah Akta Perlindungan Data Peribadi 2010 (PDPA).
          </p>

          <h2>1. Data yang kami kumpul</h2>
          <ul>
            <li>
              Penyedia servis: nama, emel, nombor telefon (termasuk nombor WhatsApp jika anda pilih
              untuk tunjukkan), nama perniagaan, maklumat profil, gambar yang anda muat naik,
              kawasan servis dan bukti bayaran keahlian.
            </li>
            <li>
              Pelanggan: nama, nombor telefon atau emel, dan butiran tempahan seperti servis,
              tarikh, masa dan nota.
            </li>
            <li>
              Data teknikal: maklumat asas peranti dan log penggunaan untuk keselamatan dan membaiki
              masalah.
            </li>
          </ul>

          <h2>2. Cara kami gunakan data</h2>
          <ul>
            <li>Untuk memaparkan profil penyedia dan menguruskan tempahan.</li>
            <li>Untuk menghubungkan pelanggan dengan penyedia yang dipilih.</li>
            <li>Untuk mengesahkan akaun, mengurus keahlian dan menyemak bukti bayaran.</li>
            <li>Untuk keselamatan, mencegah penyalahgunaan dan menambah baik servis.</li>
          </ul>
          <p>Kami tidak menjual data peribadi anda.</p>

          <h2>3. Siapa yang boleh lihat data anda</h2>
          <ul>
            <li>Profil awam penyedia boleh dilihat oleh sesiapa yang melawat Service Link.</li>
            <li>Butiran tempahan dikongsi antara pelanggan dan penyedia yang terlibat sahaja.</li>
            <li>
              Pembekal teknologi yang menjalankan servis untuk kami (contohnya pengehosan dan
              pangkalan data), di bawah perjanjian untuk melindungi data.
            </li>
            <li>Pihak berkuasa jika dikehendaki oleh undang-undang.</li>
          </ul>

          <h2>4. Penyimpanan dan keselamatan</h2>
          <p>
            Data disimpan pada pelayan pembekal pengehosan kami, yang mungkin terletak di luar
            Malaysia. Kami mengambil langkah munasabah untuk melindunginya, termasuk penyulitan kata
            laluan. Kami simpan data selagi akaun aktif atau selagi perlu untuk tujuan di atas dan
            keperluan undang-undang.
          </p>

          <h2>5. Hak anda</h2>
          <p>
            Anda boleh meminta untuk melihat, membetulkan atau memadam data peribadi anda, atau
            menarik balik persetujuan. Hubungi kami di [emel]. Kami akan membalas dalam tempoh yang
            munasabah.
          </p>

          <h2>6. Perubahan dasar</h2>
          <p>Kami mungkin mengemas kini dasar ini. Tarikh di atas menunjukkan versi terkini.</p>

          <h2>7. Hubungi kami</h2>
          <p>[Nama pemilik], [emel], [alamat].</p>
        </article>
        <p className="market-footer">{t('Service Link · A Digital Sambal product')}</p>
        <p className="legal-links">
          <Link to="/privasi">Dasar Privasi</Link> · <Link to="/terma">Terma Penggunaan</Link>
        </p>
      </main>
    </div>
  );
}
