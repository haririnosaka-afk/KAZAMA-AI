export default function AdminHomePage() {
  return (
    <>
      <div className="eyebrow">AREA ADMIN</div>
      <h1 style={{ fontSize: "clamp(34px, 6vw, 54px)", margin: "14px 0" }}>Panel pengelolaan</h1>
      <p className="notice">Fondasi akses admin aktif. Fitur pengelolaan akan dibangun pada tahap berikutnya.</p>
      <section className="grid" style={{ paddingTop: 24 }}>
        <article className="panel"><h2>Ringkasan</h2><p>Area ringkasan admin.</p></article>
        <article className="panel"><h2>Pelanggan</h2><p>Pengelolaan pelanggan akan tersedia pada tahap admin.</p></article>
        <article className="panel"><h2>Aktivitas</h2><p>Riwayat aktivitas admin akan tersedia pada tahap admin.</p></article>
      </section>
    </>
  );
}
