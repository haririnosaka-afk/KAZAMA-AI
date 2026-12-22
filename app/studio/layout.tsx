import Link from "next/link";
import { requireUser } from "@/lib/access-control";

export default async function CustomerStudioLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  return (
    <div className="area-layout">
      <header className="area-topbar">
        <Link className="brand" href="/">KAZAMA AI</Link>
        <nav className="area-nav" aria-label="Navigasi pelanggan">
          <Link href="/studio">Studio</Link>
          <span title={user.email || "Akun pelanggan"}>{user.email || "Akun pelanggan"}</span>
        </nav>
      </header>
      <div className="area-content">{children}</div>
    </div>
  );
}
