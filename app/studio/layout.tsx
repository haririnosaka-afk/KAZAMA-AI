import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import CustomerLogoutButton from "./customer-logout-button";
export default async function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?next=/studio");
  return <>
    <header className="shell topbar customer-topbar">
      <Link className="brand" href="/">KAZAMA AI</Link>
      <nav className="nav customer-nav" aria-label="Navigasi pelanggan"><Link href="/studio">Dashboard</Link><Link href="/studio/generator">Video Generator</Link><Link href="/studio/history">Riwayat Generate</Link><Link href="/studio/balance">Riwayat Saldo</Link><Link href="/studio/account">Akun</Link><span>{user.email}</span><CustomerLogoutButton /></nav>
    </header>
    {children}
  </>;
}
