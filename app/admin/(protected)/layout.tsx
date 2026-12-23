import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import AdminNavigation from "./navigation";
import { isKazamaAdmin } from "@/lib/admin-access";

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login?next=/admin");
  const { data: profile, error: profileError } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) redirect("/login?next=/admin&auth_error=1");
  if (!isKazamaAdmin(user, profile)) redirect("/studio");
  return <div className="shell admin-shell">
    <header className="topbar admin-topbar">
      <Link className="brand" href="/admin">KAZAMA AI <span className="admin-brand-label">ADMIN</span></Link>
      <AdminNavigation email={user.email} />
    </header>
    <main className="admin-main">{children}</main>
  </div>;
}
