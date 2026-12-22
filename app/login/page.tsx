import Link from "next/link";

export default function LoginPage() {
  return (
    <main className="shell">
      <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><Link className="nav" href="/">Beranda</Link></header>
      <section className="hero">
        <div className="eyebrow">Akun KAZAMA</div>
        <h1>Masuk akun</h1>
        <div className="panel">
          <p>Halaman autentikasi sedang disiapkan. Integrasi login akan dihubungkan ke proyek Supabase lama tanpa menghapus akun pelanggan.</p>
          <p className="notice">Jangan masukkan kata sandi di halaman ini sampai integrasi autentikasi selesai.</p>
        </div>
      </section>
    </main>
  );
}
