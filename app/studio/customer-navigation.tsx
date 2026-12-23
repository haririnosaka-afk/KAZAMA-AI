import Link from "next/link";
import CustomerLogoutButton from "./customer-logout-button";

export default function CustomerNavigation({ email }: { email?: string | null }) {
  const items = [
    ["/studio", "Dashboard"],
    ["/studio/generator", "Video Generator"],
    ["/studio/history", "Riwayat Video"],
    ["/studio/balance", "Saldo"],
    ["/studio/account", "Akun"],
  ] as const;
  return <nav className="kazama-navigation customer-navigation" aria-label="Menu pelanggan">
    <div className="navigation-links">{items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}</div>
    <details className="navigation-menu">
      <summary><span className="menu-glyph">☰</span> Menu</summary>
      <div className="navigation-dropdown">
        {items.map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}
        <div className="navigation-user">{email || "Akun pelanggan"}</div>
        <CustomerLogoutButton />
      </div>
    </details>
    <div className="navigation-user desktop-user">{email}</div>
    <CustomerLogoutButton />
  </nav>;
}