import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import CustomerNavigation from "./customer-navigation";
import { isKazamaAdmin } from "@/lib/admin-access";

export default async function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?next=/studio");

  // Resolve the configured admin directly so the admin navigation remains
  // visible even when the profiles RLS function is unavailable.
  let isAdmin = isKazamaAdmin(user, null);
  if (!isAdmin) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();
    isAdmin = isKazamaAdmin(user, profile);
  }

  return <>
    <header className="shell topbar customer-topbar">
      <Link className="brand" href="/">KAZAMA AI</Link>
      <CustomerNavigation email={user.email} isAdmin={isAdmin} />
    </header>
    {children}
  </>;
}
