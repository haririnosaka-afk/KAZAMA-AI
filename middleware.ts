import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const isAdminPath = request.nextUrl.pathname.startsWith("/admin");
  const isAdminApi = request.nextUrl.pathname.startsWith("/api/admin");

  if (!url || !anonKey) {
    if (isAdminPath || isAdminApi) {
      return isAdminApi
        ? NextResponse.json({ error: "Akses tidak tersedia." }, { status: 503 })
        : NextResponse.redirect(new URL("/login?next=/admin", request.url));
    }
    return response;
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(values: Array<{ name: string; value: string; options?: any }>) {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data: { user } } = await supabase.auth.getUser();
  if (isAdminPath || isAdminApi) {
    if (!user) {
      return isAdminApi
        ? NextResponse.json({ error: "Silakan masuk sebagai admin." }, { status: 401 })
        : NextResponse.redirect(new URL("/login?next=/admin", request.url));
    }
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();
    if (error || profile?.is_admin !== true) {
      return isAdminApi
        ? NextResponse.json({ error: "Akses ditolak." }, { status: 403 })
        : NextResponse.redirect(new URL("/", request.url));
    }
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
