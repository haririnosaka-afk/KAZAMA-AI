import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isKazamaAdmin } from "@/lib/admin-access";

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const path = request.nextUrl.pathname;
  const isAdminLogin = path === "/admin/login";
  const isAdminPath = path === "/admin" || (path.startsWith("/admin/") && !isAdminLogin);
  const isAdminApi = path === "/api/admin" || path.startsWith("/api/admin/");
  if (isAdminLogin) return NextResponse.redirect(new URL("/login?next=/admin", request.url));
  if (!isAdminPath && !isAdminApi) return response;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return isAdminApi
    ? NextResponse.json({ error: "Akses sementara tidak tersedia." }, { status: 503 })
    : NextResponse.redirect(new URL("/login?next=/admin&auth_error=1", request.url));

  try {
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
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return isAdminApi
      ? NextResponse.json({ error: "Silakan masuk terlebih dahulu." }, { status: 401 })
      : NextResponse.redirect(new URL("/login?next=/admin", request.url));

    // Check the explicit admin-email allowlist before querying profiles.
    // This keeps the designated admin login independent from profile RLS/function permissions.
    let isAdmin = isKazamaAdmin(user, null);
    if (!isAdmin) {
      const { data: profile, error: profileError } = await supabase.from("profiles")
        .select("is_admin").eq("id", user.id).maybeSingle();
      if (profileError) return isAdminApi
        ? NextResponse.json({ error: "Akses sementara tidak tersedia." }, { status: 503 })
        : NextResponse.redirect(new URL("/login?next=/admin&auth_error=1", request.url));
      isAdmin = isKazamaAdmin(user, profile);
    }
    if (!isAdmin) return isAdminApi
      ? NextResponse.json({ error: "Akses ditolak." }, { status: 403 })
      : NextResponse.redirect(new URL("/studio", request.url));
    return response;
  } catch {
    return isAdminApi
      ? NextResponse.json({ error: "Akses sementara tidak tersedia." }, { status: 503 })
      : NextResponse.redirect(new URL("/login?next=/admin&auth_error=1", request.url));
  }
}

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
