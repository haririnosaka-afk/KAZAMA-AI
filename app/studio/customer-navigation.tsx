import Link from "next/link";
import CustomerLogoutButton from "./customer-logout-button";

const items = [
  ["/studio", "Ringkasan"],
  ["/studio/generator", "Buat Video"],
  ["/studio/history", "Riwayat"],
  ["/studio/balance", "Saldo"],
  ["/studio/account", "Akun Saya"],
] as const;

export default function CustomerNavigation({ email, isAdmin = false }: { email?: string | null; isAdmin?: boolean }) {
  return <nav className="kazama-navigation customer-navigation" aria-label="Navigasi pelanggan">
    <div className="navigation-links">{items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}{isAdmin ? <Link href="/admin">Panel Admin</Link> : null}</div>
    <details className="navigation-menu">
      <summary aria-label="Buka menu navigasi"><span className="menu-glyph">☰</span> Menu</summary>
      <div className="navigation-dropdown">
        {items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}
        {isAdmin ? <Link href="/admin">Panel Admin</Link> : null}
      </div>
    </details>
    <details className="account-menu">
      <summary aria-label="Menu akun" title="Menu akun">⋮</summary>
      <div className="account-dropdown">
        <span className="account-email">{email || "Akun KAZAMA AI"}</span>
        {isAdmin ? <Link href="/admin">Panel Admin</Link> : null}
        <Link href="/studio/account">Pengaturan akun</Link>
        <CustomerLogoutButton />
      </div>
    </details>
  </nav>;
}
