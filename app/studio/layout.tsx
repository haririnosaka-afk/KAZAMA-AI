import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import CustomerNavigation from "./customer-navigation";

export default async function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?next=/studio");
  const { data: profile } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profile?.is_admin === true) redirect("/admin");
  return <>
    <header className="shell topbar customer-topbar">
      <Link className="brand" href="/">KAZAMA AI</Link>
      <CustomerNavigation email={user.email} />
    </header>
    {children}
  </>;
}
