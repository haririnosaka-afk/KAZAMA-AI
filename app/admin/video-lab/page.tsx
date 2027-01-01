import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { createClient } from "@supabase/supabase-js";
import AdminVideoLabClient from "./lab-client";

export const dynamic = "force-dynamic";

export default async function AdminVideoLabPage() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) redirect("/login");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) redirect("/");
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError || !isKazamaAdmin(user, profile)) redirect("/");
  return <AdminVideoLabClient />;
}
