import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { isKazamaAdmin } from "@/lib/admin-access";

function safeDestination(value: string | null) {
  return ["/studio", "/studio/generator", "/studio/history", "/studio/balance", "/studio/account", "/admin"].includes(value || "") ? value! : "/studio";
}

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const requestedDestination = safeDestination(requestUrl.searchParams.get("next"));
  const jar = await cookies();
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() { return jar.getAll(); },
      setAll(values: Array<{ name: string; value: string; options?: any }>) {
        try { values.forEach(({ name, value, options }) => jar.set(name, value, options)); } catch {}
      },
    },
  });
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return NextResponse.redirect(new URL("/login?auth_error=1", requestUrl.origin));
  }
  const { data: { user } } = await supabase.auth.getUser();
  let destination = requestedDestination;
  if (user) {
    const { data: profile } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
    if (isKazamaAdmin(user, profile)) destination = "/admin";
    else if (destination === "/admin") destination = "/studio";
  }
  const publicOrigin = process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL).origin : requestUrl.origin;
  return NextResponse.redirect(new URL(destination, publicOrigin));
}
