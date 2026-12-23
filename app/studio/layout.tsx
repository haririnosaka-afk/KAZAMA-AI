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
      <nav className="nav" aria-label="Navigasi pelanggan"><Link href="/">Beranda</Link><span>{user.email}</span><CustomerLogoutButton /></nav>
    </header>
    {children}
  </>;
}
