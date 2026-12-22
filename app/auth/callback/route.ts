import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const next = requestUrl.searchParams.get("next") ?? "/studio";

  if (code) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.exchangeCodeForSession(code);
  }

  // Use the configured public site URL rather than an internal proxy URL
  // such as localhost:3000 when running behind the hosting reverse proxy.
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const publicOrigin = configuredSiteUrl
    ? new URL(configuredSiteUrl).origin
    : requestUrl.origin;

  const safePath = next.startsWith("/") && !next.startsWith("//") ? next : "/studio";
  return NextResponse.redirect(new URL(safePath, publicOrigin));
}
