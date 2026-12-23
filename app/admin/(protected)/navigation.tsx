import Link from "next/link";
import AdminLogoutButton from "../logout-button";

const items = [
  ["/studio/generator", "Buat Video"],
  ["/admin#ringkasan", "Panel Admin"],
  ["/admin#pelanggan", "Pelanggan"],
  ["/admin#saldo", "Saldo"],
  ["/admin#notifikasi", "Notifikasi"],
  ["/admin#aktivitas", "Aktivitas"],
  ["/admin#bantuan", "Bantuan"],
] as const;

export default function AdminNavigation({ email }: { email?: string | null }) {
  return <nav className="kazama-navigation admin-navigation" aria-label="Navigasi admin">
    <div className="navigation-links">{items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}</div>
    <details className="navigation-menu">
      <summary aria-label="Buka menu admin"><span className="menu-glyph">☰</span> Menu</summary>
      <div className="navigation-dropdown">
        {items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}
      </div>
    </details>
    <details className="account-menu">
      <summary aria-label="Menu akun admin" title="Menu akun">⋮</summary>
      <div className="account-dropdown">
        <span className="account-email">{email || "Akun administrator"}</span>
        <AdminLogoutButton />
      </div>
    </details>
  </nav>;
}
