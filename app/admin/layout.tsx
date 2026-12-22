import Link from "next/link";
import { requireAdmin } from "@/lib/access-control";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();

  return (
    <div className="area-layout admin-area">
      <header className="area-topbar">
        <Link className="brand" href="/admin">KAZAMA AI · ADMIN</Link>
        <nav className="area-nav" aria-label="Navigasi admin">
          <Link href="/admin">Ringkasan</Link>
          <Link href="/studio">Area pelanggan</Link>
        </nav>
      </header>
      <div className="area-content">{children}</div>
    </div>
  );
}
