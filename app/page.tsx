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
        <div className="eyebrow">Creative AI workspace</div>
        <h1>Wujudkan ide.<br />Ciptakan karya.</h1>
        <p>KAZAMA AI adalah ruang kreatif untuk membuat dan mengelola karya berbasis AI.</p>
        <div className="actions">
          <Link className="button" href="/login">Buka Studio</Link>
        </div>
      </section>
      <section className="grid">
        <article className="panel"><h2>Studio kreatif</h2><p>Ruang kerja untuk membuat karya berbasis AI.</p></article>
        <article className="panel"><h2>Akun terpadu</h2><p>Masuk ke akun untuk mengakses Studio dan saldo.</p></article>
        <article className="panel"><h2>Web dan Telegram</h2><p>Gunakan akun KAZAMA untuk pengalaman yang terhubung.</p></article>
      </section>
      <footer className="footer">© {new Date().getFullYear()} KAZAMA AI</footer>
    </main>
  );
}
