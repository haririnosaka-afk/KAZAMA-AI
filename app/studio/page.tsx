import Link from "next/link";

export default function StudioPage() {
  return (
    <main className="shell">
      <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><Link className="nav" href="/login">Masuk</Link></header>
      <section className="hero">
        <div className="eyebrow">KAZAMA workspace</div>
        <h1>Studio</h1>
        <div className="panel">
          <h2>Studio sedang disiapkan</h2>
          <p>Area generator akan dibangun setelah integrasi akun, saldo, dan koneksi layanan lama diverifikasi. Belum ada model, harga, atau transaksi yang diubah.</p>
        </div>
      </section>
    </main>
  );
}
