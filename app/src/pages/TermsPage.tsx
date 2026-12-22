// Terma Penggunaan (/terma). Mamu's own BM draft, used word for word. The body text is plain
// JSX on purpose (not t() / bm.json): there is no English source. Fill the [ ] placeholders
// here when Mamu has the real values.
import { t } from '../i18n';
import { Link } from 'react-router-dom';
import { ServiceLinkBrand } from '../components/ServiceLinkBrand';
export function TermsPage() {
  return (
    <div className="marketplace-page">
      <header className="public-header">
        <Link to="/marketplace">
          <ServiceLinkBrand />
        </Link>
      </header>
      <main className="marketplace-main">
        <article className="legal-page" lang="ms">
          <h1>TERMA PENGGUNAAN SERVICE LINK</h1>
          <p>Tarikh berkuat kuasa: [tarikh]</p>
          <p>Dengan menggunakan Service Link, anda bersetuju dengan terma ini.</p>

          <h2>1. Tentang Service Link</h2>
          <p>
            Service Link ialah platform yang menyenaraikan penyedia servis dan membolehkan pelanggan
            membuat permintaan tempahan. Service Link bukan pihak dalam perjanjian servis antara
            pelanggan dan penyedia. Kualiti, harga dan pelaksanaan servis adalah tanggungjawab
            penyedia.
          </p>

          <h2>2. Akaun penyedia</h2>
          <ul>
            <li>Anda mesti memberi maklumat yang benar dan terkini.</li>
            <li>Anda bertanggungjawab menjaga kata laluan dan semua aktiviti dalam akaun anda.</li>
            <li>Anda hanya boleh menyenaraikan servis yang anda sah tawarkan.</li>
          </ul>

          <h2>3. Tempoh percubaan dan keahlian</h2>
          <ul>
            <li>
              Penyedia baharu mendapat tempoh percubaan penuh selama 45 hari bermula dari pengesahan
              emel.
            </li>
            <li>
              Selepas itu, keahlian berbayar diperlukan untuk terus menerima tempahan baharu. Harga
              dan pakej seperti di halaman harga Service Link.
            </li>
            <li>
              Bayaran dibuat terus kepada kami (pindahan bank atau QR) dan bukti bayaran dihantar
              melalui butang WhatsApp. Keahlian diaktifkan selepas bayaran disahkan.
            </li>
            <li>
              Jika keahlian tamat, profil anda kekal dipaparkan tetapi tidak boleh menerima tempahan
              baharu sehingga diperbaharui.
            </li>
            <li>[dasar bayaran balik]</li>
          </ul>

          <h2>4. Tempahan</h2>
          <ul>
            <li>
              Permintaan tempahan bukan tempahan yang disahkan sehingga penyedia mengesahkannya.
            </li>
            <li>
              Pelanggan dan penyedia perlu berurusan dengan jujur dan menghormati masa yang
              dipersetujui.
            </li>
            <li>
              Sebarang pertikaian tentang servis atau bayaran servis diselesaikan antara pelanggan
              dan penyedia.
            </li>
          </ul>

          <h2>5. Kandungan anda</h2>
          <p>
            Anda kekal memiliki gambar dan teks yang anda muat naik. Anda memberi kami kebenaran
            untuk memaparkannya di Service Link. Jangan muat naik kandungan yang palsu, menyalahi
            undang-undang atau melanggar hak orang lain.
          </p>

          <h2>6. Larangan</h2>
          <ul>
            <li>Menyalahgunakan platform, menghantar spam atau menipu pengguna lain.</li>
            <li>Cuba menceroboh atau mengganggu sistem.</li>
            <li>Menggunakan data pengguna lain untuk tujuan selain tempahan.</li>
          </ul>
          <p>Kami boleh menggantung atau menutup akaun yang melanggar terma ini.</p>

          <h2>7. Had tanggungjawab</h2>
          <p>
            Service Link disediakan "seadanya". Setakat yang dibenarkan oleh undang-undang, kami
            tidak bertanggungjawab atas kerugian yang timbul daripada servis yang diberikan oleh
            penyedia atau gangguan pada platform.
          </p>

          <h2>8. Perubahan terma</h2>
          <p>
            Kami mungkin mengemas kini terma ini. Penggunaan berterusan selepas perubahan bermakna
            anda menerimanya.
          </p>

          <h2>9. Undang-undang</h2>
          <p>Terma ini tertakluk kepada undang-undang Malaysia.</p>

          <h2>10. Hubungi kami</h2>
          <p>[Nama pemilik], [emel].</p>
        </article>
        <p className="market-footer">{t('Service Link · A Digital Sambal product')}</p>
        <p className="legal-links">
          <Link to="/privasi">Dasar Privasi</Link> · <Link to="/terma">Terma Penggunaan</Link>
        </p>
      </main>
    </div>
  );
}
