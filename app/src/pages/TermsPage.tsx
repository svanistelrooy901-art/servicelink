// Terma Penggunaan (/terma). Mamu's final, approved BM text, used word for word (approved 24
// Dec 2026, 22:35 MYT). Plain JSX on purpose (not t() / bm.json): there is no English source.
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
          <p>
            <strong>Tarikh berkuat kuasa:</strong> 24 Disember 2026
          </p>
          <p>
            Terma ini ialah perjanjian antara anda dan Mohd Safwan Bin Bukhari, pengendali Service
            Link (“kami”). Dengan mendaftar atau menggunakan Service Link, anda bersetuju dengan
            Terma ini dan Dasar Privasi Service Link. Jika anda tidak bersetuju, sila jangan gunakan
            Service Link.
          </p>

          <h2>1. Takrif</h2>
          <ul>
            <li>
              <strong>Service Link</strong> atau <strong>Platform:</strong> laman web dan aplikasi
              Service Link.
            </li>
            <li>
              <strong>Penyedia:</strong> individu atau perniagaan yang menyenaraikan servis di
              Service Link.
            </li>
            <li>
              <strong>Pelanggan:</strong> sesiapa yang membuat permintaan tempahan dengan penyedia.
            </li>
            <li>
              <strong>Tempahan:</strong> permintaan untuk servis yang dibuat melalui Service Link.
            </li>
            <li>
              <strong>Keahlian:</strong> langganan berbayar yang membolehkan penyedia menerima
              tempahan baharu.
            </li>
          </ul>

          <h2>2. Tentang Service Link</h2>
          <p>
            Service Link ialah platform yang menyenaraikan penyedia servis dan membolehkan pelanggan
            membuat permintaan tempahan. Kami hanya menghubungkan pelanggan dengan penyedia.
          </p>
          <p>
            Kami bukan pihak dalam perjanjian servis antara pelanggan dan penyedia, dan kami bukan
            majikan, ejen atau rakan kongsi penyedia. Kami tidak menyemak latar belakang, kelayakan
            atau lesen penyedia, dan tidak menjamin kualiti, keselamatan atau ketepatan masa servis
            mereka. Pelanggan digalakkan menyemak sendiri portfolio dan kelayakan penyedia sebelum
            membuat tempahan, terutamanya bagi servis di rumah seperti pengasuh dan penjaga
            pantang.
          </p>

          <h2>3. Kelayakan</h2>
          <ul>
            <li>
              Anda mestilah berumur 18 tahun ke atas dan berupaya untuk memasuki kontrak. Pelanggan
              di bawah 18 tahun perlu mendapat kebenaran ibu bapa atau penjaga.
            </li>
            <li>Service Link ditujukan untuk servis di Malaysia.</li>
          </ul>

          <h2>4. Akaun</h2>
          <ul>
            <li>
              Setiap penyedia hanya boleh mempunyai satu akaun, kecuali dengan kebenaran kami.
            </li>
            <li>Anda mesti memberikan maklumat yang benar dan terkini.</li>
            <li>
              Anda bertanggungjawab menjaga kata laluan anda dan atas semua aktiviti dalam akaun
              anda. Maklumkan kepada kami segera di svanistelrooy901@gmail.com jika anda mengesyaki
              akaun anda telah digunakan tanpa kebenaran.
            </li>
            <li>Kami boleh menolak pendaftaran atau menutup akaun mengikut Seksyen 11.</li>
          </ul>

          <h2>5. Tanggungjawab penyedia</h2>
          <ul>
            <li>
              Pastikan profil, servis, harga, kawasan servis dan ketersediaan anda tepat dan
              terkini.
            </li>
            <li>
              Tawarkan hanya servis yang sah dan yang anda layak berikan, serta pegang sebarang
              lesen atau permit yang diperlukan.
            </li>
            <li>
              Anda menetapkan harga dan terma servis anda sendiri, termasuk deposit, pembatalan dan
              bayaran balik kepada pelanggan. Maklumkan terma ini dengan jelas kepada pelanggan
              sebelum menerima sebarang bayaran.
            </li>
            <li>
              Balas permintaan tempahan dalam tempoh yang munasabah dan tunaikan tempahan yang telah
              anda sahkan.
            </li>
            <li>
              Akaun bank dan kod QR yang anda paparkan mestilah milik anda sendiri. Sahkan bayaran
              pelanggan dengan jujur.
            </li>
            <li>
              Gunakan data pelanggan hanya untuk tempahan berkaitan. Jangan hantar mesej pemasaran
              tanpa persetujuan pelanggan, dan patuhi PDPA.
            </li>
            <li>
              Anda bertanggungjawab ke atas cukai, insurans dan keselamatan semasa memberikan
              servis.
            </li>
            <li>Berkelakuan secara profesional dan menghormati pelanggan.</li>
          </ul>

          <h2>6. Tanggungjawab pelanggan</h2>
          <ul>
            <li>
              Berikan maklumat tempahan yang benar dan hadir atau beri akses pada masa yang
              dipersetujui.
            </li>
            <li>Baca harga, deposit dan terma penyedia sebelum membuat bayaran.</li>
            <li>Bayar terus kepada penyedia seperti yang dipersetujui dan simpan bukti bayaran.</li>
            <li>
              Tandakan tempahan sebagai sudah dibayar hanya selepas anda benar-benar membuat
              bayaran.
            </li>
            <li>Layan penyedia dengan hormat.</li>
          </ul>

          <h2>7. Tempahan dan bayaran servis</h2>
          <ul>
            <li>
              Permintaan tempahan belum menjadi tempahan yang sah sehingga penyedia menerimanya.
            </li>
            <li>
              Jika penyedia meminta deposit, slot ditahan sementara selepas penyedia menerima
              permintaan, sehingga tarikh akhir bayaran. Tempahan disahkan selepas penyedia
              mengesahkan bayaran diterima. Jika bayaran tidak disahkan sebelum tarikh akhir, slot
              itu dilepaskan.
            </li>
            <li>
              Semua bayaran servis dibuat terus antara pelanggan dan penyedia, di luar Service Link.
              Kami tidak memegang, memproses atau menjamin bayaran itu, dan tidak bertanggungjawab
              atas bayaran yang hilang, lewat atau dibuat ke akaun yang salah.
            </li>
            <li>
              Pembatalan, perubahan dan bayaran balik servis tertakluk kepada terma penyedia dan
              persetujuan antara pelanggan dan penyedia.
            </li>
            <li>
              Sebarang pertikaian tentang servis atau bayaran servis hendaklah diselesaikan antara
              pelanggan dan penyedia. Atas permintaan, kami boleh membantu menyemak rekod tempahan,
              tetapi kami tidak wajib berbuat demikian dan pandangan kami tidak mengikat mana-mana
              pihak. Pihak-pihak boleh mendapatkan remedi melalui saluran undang-undang, seperti
              Tribunal Tuntutan Pengguna Malaysia.
            </li>
            <li>
              Kami tidak akan sesekali meminta pelanggan membayar ke akaun Service Link bagi servis
              penyedia.
            </li>
          </ul>

          <h2>8. Tempoh percubaan dan keahlian penyedia</h2>
          <ul>
            <li>
              <strong>Tempoh percubaan:</strong> penyedia baharu mendapat tempoh percubaan percuma
              selama 45 hari dengan semua ciri, bermula dari tarikh emel disahkan. Tempoh percubaan
              diberikan sekali sahaja bagi setiap penyedia. Tiada caj automatik selepas tempoh
              percubaan tamat.
            </li>
            <li>
              <strong>Harga:</strong> tahun pertama RM49 untuk 12 bulan, sekali sahaja bagi penyedia
              baharu. Pembaharuan seterusnya ialah RM29.70 bagi setiap 3 bulan atau RM99 setahun.
              Tiada pelan bulanan. Harga terkini di halaman harga Service Link diguna pakai.
            </li>
            <li>
              <strong>Cara bayaran:</strong> bayar melalui pindahan bank atau QR ke akaun yang
              dipaparkan dalam papan pemuka Service Link, dengan menyatakan nombor rujukan bayaran
              anda. Hantar bukti bayaran melalui butang WhatsApp dalam papan pemuka. Keahlian
              diaktifkan secara manual selepas kami mengesahkan bayaran, biasanya dalam tempoh 1
              hari bekerja. Kami tidak akan meminta anda membayar ke akaun lain selain yang
              dipaparkan dalam papan pemuka.
            </li>
            <li>
              <strong>Tiada pembaharuan automatik:</strong> anda bertanggungjawab memperbaharui
              keahlian sebelum ia tamat. Tarikh tamat dipaparkan dalam papan pemuka.
            </li>
            <li>
              <strong>Jika keahlian tamat:</strong> anda masih boleh menerima tempahan baharu
              selama 7 hari. Selepas itu, profil anda kekal dipaparkan tetapi tidak boleh menerima
              tempahan baharu. Tempahan sedia ada kekal dalam rekod anda. Keahlian diaktifkan
              semula selepas bayaran pembaharuan disahkan.
            </li>
            <li>
              <strong>Perubahan harga:</strong> kami akan memaklumkan sebarang perubahan harga
              sekurang-kurangnya 14 hari lebih awal. Perubahan harga tidak menjejaskan tempoh yang
              telah dibayar.
            </li>
            <li>
              <strong>Bayaran balik:</strong> Yuran keahlian tidak dikembalikan selepas keahlian
              diaktifkan, kecuali bagi (a) bayaran berganda, (b) bayaran dengan nombor rujukan yang
              salah yang tidak dapat kami padankan, atau (c) bayaran bagi tempoh yang tidak dapat
              kami aktifkan. Dalam kes ini, bayaran dikembalikan sepenuhnya ke akaun bank anda dalam
              tempoh 14 hari selepas disahkan.
            </li>
          </ul>

          <h2>9. Kandungan dan muat naik</h2>
          <ul>
            <li>
              Anda kekal memiliki gambar dan teks yang anda muat naik. Anda memberi kami lesen bukan
              eksklusif dan percuma untuk menyimpan, memaparkan dan mengubah saiz kandungan itu bagi
              tujuan mengendalikan Service Link, termasuk memaparkan profil anda dalam senarai
              penyedia. Kami tidak akan menggunakan gambar anda dalam iklan di luar Service Link
              tanpa kebenaran anda.
            </li>
            <li>
              Anda mesti mempunyai hak ke atas kandungan yang anda muat naik, termasuk kebenaran
              daripada orang yang muncul dalam gambar, contohnya pelanggan dalam gambar portfolio
              anda.
            </li>
            <li>
              Jangan muat naik kandungan yang palsu, mengelirukan, lucah, berunsur kebencian,
              menyalahi undang-undang atau melanggar hak orang lain.
            </li>
            <li>Kami boleh membuang kandungan yang melanggar Terma ini tanpa notis.</li>
          </ul>

          <h2>10. Penggunaan yang dilarang</h2>
          <ul>
            <li>Menawarkan servis yang menyalahi undang-undang atau memberikan maklumat palsu.</li>
            <li>
              Menyamar sebagai orang atau perniagaan lain, atau menggunakan akaun bank orang lain.
            </li>
            <li>Membuat tempahan palsu, menghantar spam atau menipu pengguna lain.</li>
            <li>
              Mengumpul data pengguna lain, termasuk secara automatik, atau menggunakannya untuk
              tujuan selain tempahan.
            </li>
            <li>
              Cuba menceroboh, mengganggu atau memintas had dan sistem keselamatan Service Link.
            </li>
            <li>Mengganggu, mengugut atau menghina pengguna lain.</li>
          </ul>

          <h2>11. Penggantungan dan penamatan</h2>
          <ul>
            <li>
              Kami boleh menggantung atau menutup akaun, dengan atau tanpa notis, jika anda
              melanggar Terma ini, jika kami mengesyaki penipuan, jika kami menerima aduan yang
              serius, atau jika dikehendaki oleh undang-undang.
            </li>
            <li>
              Anda boleh menutup akaun anda pada bila-bila masa dengan menghantar emel kepada
              svanistelrooy901@gmail.com.
            </li>
            <li>
              Apabila akaun ditutup, profil anda tidak lagi dipaparkan. Yuran keahlian tidak
              dikembalikan kecuali seperti yang dinyatakan dalam dasar bayaran balik di Seksyen 8.
            </li>
            <li>Seksyen 7, 9, 13, 14 dan 15 terus terpakai selepas akaun ditutup.</li>
          </ul>

          <h2>12. Ketersediaan platform</h2>
          <p>
            Service Link masih dalam fasa awal. Kami mungkin menambah, mengubah atau menghentikan
            ciri, dan platform mungkin terganggu dari semasa ke semasa untuk penyelenggaraan atau
            disebabkan masalah teknikal. Kami berusaha menyimpan data dengan selamat, tetapi kami
            menggalakkan anda menyimpan rekod tempahan penting anda sendiri.
          </p>

          <h2>13. Penafian dan had tanggungjawab</h2>
          <ul>
            <li>Service Link disediakan “seadanya” dan “sebagaimana tersedia”.</li>
            <li>
              Setakat yang dibenarkan oleh undang-undang, kami tidak bertanggungjawab atas kerugian
              yang timbul daripada servis yang diberikan oleh penyedia, bayaran antara pelanggan dan
              penyedia, kelakuan mana-mana pengguna, atau gangguan pada platform. Kami juga tidak
              bertanggungjawab atas kerugian tidak langsung, seperti kehilangan keuntungan atau
              peluang perniagaan.
            </li>
            <li>
              Jumlah tanggungjawab kami kepada anda tidak melebihi jumlah yuran keahlian yang anda
              bayar kepada kami dalam tempoh 12 bulan sebelum tuntutan, atau RM100, mengikut
              mana-mana yang lebih tinggi.
            </li>
            <li>
              Tiada apa-apa dalam Terma ini mengehadkan hak yang tidak boleh dikecualikan di bawah
              undang-undang Malaysia, termasuk Akta Perlindungan Pengguna 1999.
            </li>
          </ul>

          <h2>14. Tanggung rugi</h2>
          <p>
            Penyedia bersetuju untuk menanggung rugi kami atas sebarang tuntutan, kerugian atau kos
            yang timbul daripada servis yang diberikan oleh penyedia, kandungan yang dimuat naik
            oleh penyedia, atau pelanggaran Terma ini oleh penyedia.
          </p>

          <h2>15. Undang-undang dan bidang kuasa</h2>
          <p>
            Terma ini tertakluk kepada undang-undang Malaysia. Sebarang pertikaian akan dirujuk
            kepada mahkamah atau tribunal di Malaysia.
          </p>

          <h2>16. Perubahan terma</h2>
          <p>
            Kami mungkin mengemas kini Terma ini. Bagi perubahan besar, kami akan memaklumkan
            melalui emel atau notis di Service Link sekurang-kurangnya 7 hari sebelum ia berkuat
            kuasa. Penggunaan berterusan selepas tarikh itu bermakna anda menerima Terma yang
            dikemas kini.
          </p>

          <h2>17. Lain-lain</h2>
          <ul>
            <li>
              Terma ini dan Dasar Privasi ialah keseluruhan perjanjian antara anda dan kami
              berkaitan penggunaan Service Link.
            </li>
            <li>
              Jika mana-mana bahagian Terma ini didapati tidak sah, bahagian lain kekal berkuat
              kuasa.
            </li>
            <li>
              Jika kami tidak menguatkuasakan mana-mana hak, ini tidak bermakna kami melepaskan hak
              itu.
            </li>
          </ul>

          <h2>18. Hubungi kami</h2>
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
