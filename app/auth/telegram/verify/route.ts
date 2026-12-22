import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  const next = request.nextUrl.searchParams.get("next") || "/studio";
  const destination = next.startsWith("/") && !next.startsWith("//") ? next : "/studio";
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  if (!tokenHash || type !== "magiclink") {
    return NextResponse.redirect(new URL("/login?telegram_error=invalid", origin));
  }
  const jar = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return jar.getAll(); },
        setAll(values: Array<{ name: string; value: string; options?: any }>) {
          values.forEach(({ name, value, options }) => jar.set(name, value, options));
        }
      }
    }
  );
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (error) return NextResponse.redirect(new URL("/login?telegram_error=expired", origin));
  return NextResponse.redirect(new URL(destination, origin));
}
