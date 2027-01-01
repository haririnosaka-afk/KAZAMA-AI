import Link from "next/link";
import AdminLogoutButton from "../logout-button";

const items = [
  ["/studio/generator", "Buat Video", "▷"],
  ["/admin#ringkasan", "Ringkasan", "⌂"],
  ["/admin#pelanggan", "Pelanggan", "♙"],
  ["/admin#saldo", "Saldo", "▣"],
  ["/admin#notifikasi", "Notifikasi", "♧"],
  ["/admin#aktivitas", "Aktivitas", "◷"],
  ["/admin/models", "Pengaturan Model", "⚙"],
  ["/admin/video-lab", "Video Model Lab", "◈"],
  ["/admin/affiliate", "Affiliate Monitoring", "♧"],
  ["/admin/monitoring", "Monitoring Sistem", "◉"],
  ["/admin#bantuan", "Bantuan", "◉"],
] as const;

export default function AdminNavigation({ email }: { email?: string | null }) {
  return <nav className="workspace-nav admin-workspace-nav" aria-label="Navigasi admin">
    <div className="workspace-nav-links">
      {items.map(([href,label,icon]) => <Link key={href} href={href}><span className="workspace-nav-icon">{icon}</span><span>{label}</span></Link>)}
    </div>
    <div className="workspace-nav-bottom"><span className="workspace-email">{email || "Akun administrator"}</span><AdminLogoutButton /></div>
  </nav>;
}
