import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import AdminNavigation from "./navigation";
import { isKazamaAdmin } from "@/lib/admin-access";

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login?next=/admin");

  // The configured admin email is sufficient. Do not run a profiles query
  // for this account: its RLS policy calls a function that may be denied.
  let isAdmin = isKazamaAdmin(user, null);
  if (!isAdmin) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) redirect("/login?next=/admin&auth_error=1");
    isAdmin = isKazamaAdmin(user, profile);
  }
  if (!isAdmin) redirect("/studio");

  return <div className="shell admin-shell">
    <header className="topbar admin-topbar">
      <Link className="brand" href="/admin">KAZAMA AI <span className="admin-brand-label">ADMIN</span></Link>
      <AdminNavigation email={user.email} />
    </header>
    <main className="admin-main">{children}</main>
  </div>;
}
