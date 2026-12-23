import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  if (!tokenHash || type !== "magiclink") return NextResponse.redirect(new URL("/login?telegram_error=invalid", origin));
  const jar = await cookies();
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() { return jar.getAll(); },
      setAll(values: Array<{ name: string; value: string; options?: any }>) {
        values.forEach(({ name, value, options }) => jar.set(name, value, options));
      }
    }
  });
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (error) return NextResponse.redirect(new URL("/login?telegram_error=expired", origin));
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle()
    : { data: null };
  return NextResponse.redirect(new URL(profile?.is_admin === true ? "/admin" : "/studio", origin));
}
