"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import CustomerLogoutButton from "./customer-logout-button";

const items = [
  ["/studio", "Beranda", "⌂"],
  ["/studio/generator", "Buat Video", "▷"],
  ["/studio/creator", "Video Studio", "✦"],
  ["/studio/history", "Riwayat", "◷"],
  ["/studio/balance", "Top Up & Saldo", "▣"],
  ["/studio/affiliate", "Affiliate", "♧"],
  ["/studio/account", "Pengaturan", "⚙"],
] as const;

export default function CustomerNavigation({ email, isAdmin = false }: { email?: string | null; isAdmin?: boolean }) {
  const pathname = usePathname();
  return <nav className="workspace-nav" aria-label="Navigasi utama">
    <div className="workspace-nav-links">
      {items.map(([href,label,icon]) => <Link key={href} href={href} aria-current={pathname===href?"page":undefined}><span className="workspace-nav-icon">{icon}</span><span>{label}</span></Link>)}
      {isAdmin ? <Link href="/admin" aria-current={pathname.startsWith("/admin")?"page":undefined}><span className="workspace-nav-icon">♛</span><span>Panel Admin</span><em>Admin</em></Link> : null}
    </div>
    <div className="workspace-nav-bottom"><span className="workspace-email">{email || "Akun KAZAMA AI"}</span><CustomerLogoutButton /></div>
  </nav>;
}
