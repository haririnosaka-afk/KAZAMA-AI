import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import AdminLogoutButton from "./logout-button";

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login?next=/admin");
  const { data: profile, error: profileError } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError || profile?.is_admin !== true) redirect("/");
  return (
    <div className="shell">
      <header className="topbar">
        <Link className="brand" href="/admin">KAZAMA AI · ADMIN</Link>
        <nav className="nav">
          <Link href="/">Area pelanggan</Link>
          <Link href="/admin">Ringkasan</Link>
          <span>{user.email}</span>
          <AdminLogoutButton />
        </nav>
      </header>
      <main style={{ padding: "34px 0 64px" }}>{children}</main>
    </div>
  );
}
