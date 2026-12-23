import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import CustomerNavigation from "./customer-navigation";
import { isKazamaAdmin } from "@/lib/admin-access";

export default async function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?next=/studio");
  let isAdmin = isKazamaAdmin(user, null);
  if (!isAdmin) {
    const { data: profile } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
    isAdmin = isKazamaAdmin(user, profile);
  }
  return <div className="workspace-shell">
    <aside className="workspace-sidebar">
      <Link className="workspace-brand" href="/studio"><span className="workspace-brand-mark">K</span><span><strong>KAZAMA AI</strong><small>Creative Video Studio</small></span></Link>
      <CustomerNavigation email={user.email} isAdmin={isAdmin} />
      <div className="sidebar-promo"><span className="promo-mark">✦</span><strong>KAZAMA AI Studio</strong><p>Ruang kreatif untuk mengubah ide menjadi karya.</p></div>
      <div className="sidebar-copyright">© 2026 KAZAMA AI<br/>All rights reserved.</div>
    </aside>
    <div className="workspace-content">
      <header className="workspace-topbar"><div className="mobile-brand"><span className="workspace-brand-mark">K</span><strong>KAZAMA AI</strong></div><div className="topbar-spacer"/><span className="workspace-account">{user.email || "Akun KAZAMA AI"}</span></header>
      {children}
    </div>
  </div>;
}
