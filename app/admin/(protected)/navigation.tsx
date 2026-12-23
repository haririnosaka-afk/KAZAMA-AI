import Link from "next/link";
import AdminLogoutButton from "../logout-button";

const items = [
  ["/admin#ringkasan", "Ringkasan"],
  ["/admin#pelanggan", "Pelanggan"],
  ["/admin#saldo", "Saldo"],
  ["/admin#notifikasi", "Notifikasi"],
  ["/admin#aktivitas", "Aktivitas"],
  ["/admin#bantuan", "Bantuan"],
] as const;

export default function AdminNavigation({ email }: { email?: string | null }) {
  return <nav className="kazama-navigation admin-navigation" aria-label="Menu admin">
    <div className="navigation-links">{items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}</div>
    <details className="navigation-menu">
      <summary><span className="menu-glyph">☰</span> Menu Admin</summary>
      <div className="navigation-dropdown">
        {items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}
        <div className="navigation-user">{email || "Administrator"}</div>
        <AdminLogoutButton />
      </div>
    </details>
    <div className="navigation-user desktop-user">{email}</div>
    <AdminLogoutButton />
  </nav>;
}