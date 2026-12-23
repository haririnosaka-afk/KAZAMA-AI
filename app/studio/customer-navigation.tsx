import Link from "next/link";
import CustomerLogoutButton from "./customer-logout-button";

const items = [
  ["/studio", "Beranda", "⌂"],
  ["/studio/generator", "Buat Video", "▷"],
  ["/studio/history", "Riwayat", "◷"],
  ["/studio/balance", "Saldo", "▣"],
  ["/studio/account", "Pengaturan", "⚙"],
] as const;

export default function CustomerNavigation({ email, isAdmin = false }: { email?: string | null; isAdmin?: boolean }) {
  return <nav className="workspace-nav" aria-label="Navigasi pelanggan">
    <div className="workspace-nav-links">
      {items.map(([href,label,icon]) => <Link key={href} href={href}><span className="workspace-nav-icon">{icon}</span><span>{label}</span></Link>)}
      {isAdmin ? <Link href="/admin"><span className="workspace-nav-icon">♛</span><span>Panel Admin</span><em>Admin</em></Link> : null}
    </div>
    <div className="workspace-nav-bottom"><span className="workspace-email">{email || "Akun KAZAMA AI"}</span><CustomerLogoutButton /></div>
  </nav>;
}
