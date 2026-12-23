import AdminLoginForm from "./admin-login-form";
export const metadata = { title: "Masuk Admin · KAZAMA AI" };
export default function AdminLoginPage() {
  return <main className="shell admin-login-shell">
    <header className="topbar"><span className="brand">KAZAMA AI <span className="admin-brand-label">ADMIN</span></span></header>
    <section className="hero" style={{ maxWidth: 520 }}>
      <div className="eyebrow">AREA KHUSUS ADMIN</div><h1 style={{ fontSize: "clamp(38px,7vw,58px)" }}>Masuk Admin</h1>
      <p>Gunakan akun yang telah diberi hak akses admin.</p><AdminLoginForm />
    </section>
  </main>;
}