import Link from "next/link";

export default function HomePage() {
  return (
    <main className="shell">
      <header className="topbar">
        <Link className="brand" href="/">KAZAMA AI</Link>
        <nav className="nav">
          <Link href="/login">Studio</Link>
        </nav>
      </header>
      <section className="hero">
        <div className="eyebrow">RUANG KREATIF BERBASIS AI</div>
        <h1>Mulai dari ide.<br />Jadikan karya.</h1>
        <p>Buat video kreatif dengan alur yang praktis melalui satu akun KAZAMA AI.</p>
        <div className="actions">
          <Link className="button" href="/login">Masuk / Daftar</Link>\n          <Link className="button secondary" href="/admin/login">Masuk Admin</Link>
        </div>
      </section>
      <section className="grid">
        <article className="panel"><h2>Buat karya dengan AI</h2><p>Pilih model dan mulai buat video sesuai kebutuhanmu.</p></article>
        <article className="panel"><h2>Satu akun untuk semua</h2><p>Akses Studio dan saldo menggunakan akun KAZAMA AI.</p></article>
        <article className="panel"><h2>Terhubung di web dan Telegram</h2><p>Nikmati pengalaman KAZAMA AI melalui website dan bot Telegram.</p></article>
      </section>
      <footer className="footer">© {new Date().getFullYear()} KAZAMA AI</footer>
    </main>
  );
}
