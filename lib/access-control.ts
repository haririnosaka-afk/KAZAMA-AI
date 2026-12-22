import { createClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";

export async function getCurrentAccess() {
  const auth = await supabaseServer();
  const { data, error } = await auth.auth.getUser();
  if (error || !data.user) return { user: null, isAdmin: false };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return { user: data.user, isAdmin: false };
  }

  const db = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("is_admin")
    .eq("id", data.user.id)
    .maybeSingle();

  const allowlist = (process.env.KAZAMA_STUDIO_ALLOWED_EMAILS || process.env.KAZAMA_ADMIN_EMAIL || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  return {
    user: data.user,
    isAdmin: !profileError && (profile?.is_admin === true || allowlist.includes(String(data.user.email || "").toLowerCase())),
  };
}

export async function requireUser() {
  const access = await getCurrentAccess();
  if (!access.user) redirect("/login?next=%2Fstudio");
  return access.user;
}

export async function requireAdmin() {
  const access = await getCurrentAccess();
  if (!access.user) redirect("/login?next=%2Fadmin");
  if (!access.isAdmin) redirect("/studio");
  return access.user;
}
