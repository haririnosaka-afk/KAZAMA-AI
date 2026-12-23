import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import AdminNavigation from "./navigation";
import { isKazamaAdmin } from "@/lib/admin-access";

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login?next=/admin");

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

  const displayName = user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split("@")[0] || "Admin";
  const initial = String(displayName).trim().charAt(0).toUpperCase() || "K";
  return <div className="workspace-shell admin-workspace-shell">
    <aside className="workspace-sidebar">
      <Link className="workspace-brand" href="/admin"><span className="workspace-brand-mark">K</span><span><strong>KAZAMA AI</strong><small>Administrator Studio</small></span></Link>
      <AdminNavigation email={user.email} />
      <div className="sidebar-promo"><span className="promo-mark">♛</span><strong>KAZAMA AI</strong><b>Admin Workspace</b><p>Kelola layanan dan dukung pelanggan dari satu tempat.</p><Link href="/studio/generator">Buka Video Studio&nbsp; →</Link></div>
      <div className="sidebar-copyright">© 2026 KAZAMA AI<br/>All rights reserved.</div>
    </aside>
    <div className="workspace-content">
      <header className="workspace-topbar">
        <div className="workspace-topbar-mobile"><span className="workspace-brand-mark">K</span><strong>KAZAMA AI</strong><span className="admin-mobile-label">ADMIN</span></div>
        <div className="workspace-topbar-spacer"/>
        <div className="workspace-profile"><span className="workspace-avatar">{initial}</span><span>{displayName}</span><span className="profile-chevron">⌄</span></div>
      </header>
      <main className="admin-main workspace-admin-main">{children}</main>
    </div>
  </div>;
}
