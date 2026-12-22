import Link from "next/link";

export default function HomePage() {
  return (
    <main className="shell">
      <header className="topbar">
        <Link className="brand" href="/">KAZAMA AI</Link>
        <nav className="nav">
          <Link href="/studio">Studio</Link>
          <Link href="/login">Masuk</Link>
        </nav>
      </header>
      <section className="hero">
        <div className="eyebrow">Creative AI workspace</div>
        <h1>Wujudkan ide.<br />Ciptakan karya.</h1>
        <p>KAZAMA AI adalah ruang kreatif untuk membuat dan mengelola karya berbasis AI. Fondasi baru sedang disiapkan dengan tetap menjaga data akun pelanggan yang sudah ada.</p>
        <div className="actions">
          <Link className="button" href="/studio">Buka Studio</Link>
          <Link className="button secondary" href="/login">Masuk akun</Link>
        </div>
      </section>
      <section className="grid">
        <article className="panel"><h2>Studio kreatif</h2><p>Ruang kerja untuk alur pembuatan konten.</p></article>
        <article className="panel"><h2>Akun terpadu</h2><p>Fondasi integrasi akun dan saldo melalui layanan database yang sudah ada.</p></article>
        <article className="panel"><h2>Web dan Telegram</h2><p>Dirancang agar pengalaman penggunaan dapat disatukan.</p></article>
      </section>
      <footer className="footer">© {new Date().getFullYear()} KAZAMA AI</footer>
    </main>
  );
}
