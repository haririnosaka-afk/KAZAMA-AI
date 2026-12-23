import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import AdminNavigation from "./navigation";

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/admin/login");
  const { data: profile, error: profileError } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError || profile?.is_admin !== true) redirect("/admin/login?error=forbidden");
  return <div className="shell admin-shell">
    <header className="topbar admin-topbar">
      <Link className="brand" href="/admin">KAZAMA AI <span className="admin-brand-label">ADMIN</span></Link>
      <AdminNavigation email={user.email} />
    </header>
    <main style={{ padding: "34px 0 64px" }}>{children}</main>
  </div>;
}