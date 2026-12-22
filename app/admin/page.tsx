export default function AdminFoundationPage() {
  return (
    <main className="admin-dashboard">
      <div className="eyebrow">AREA ADMINISTRATOR</div>
      <h1>Panel Admin</h1>
      <p className="admin-intro">Area admin terpisah dari Studio pelanggan. Fondasi autentikasi dan pemeriksaan hak akses server sudah aktif.</p>
      <section className="admin-foundation-grid" aria-label="Bagian panel admin">
        <article className="panel"><h2>Pelanggan</h2><p>Fondasi halaman pengelolaan akun pelanggan.</p></article>
        <article className="panel"><h2>Transaksi saldo</h2><p>Fondasi halaman pemantauan transaksi saldo.</p></article>
        <article className="panel"><h2>Riwayat generasi</h2><p>Fondasi halaman pemantauan proses generasi.</p></article>
        <article className="panel"><h2>Model dan pengaturan</h2><p>Fondasi halaman pengaturan katalog dan sistem.</p></article>
      </section>
      <p className="notice">Menu operasional akan dibangun pada tahap berikutnya. Belum ada data atau pengaturan yang diubah.</p>
    </main>
  );
}
