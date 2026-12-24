import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { isKazamaAdmin } from "@/lib/admin-access";

function safeDestination(value: string | null) {
  return ["/studio", "/studio/generator", "/studio/history", "/studio/balance", "/studio/account", "/admin"].includes(value || "") ? value! : "/studio";
}

function safeAuthError(error: unknown) {
  if (!error || typeof error !== "object") return { message: "Unknown authentication error" };
  const value = error as { name?: unknown; code?: unknown; status?: unknown; message?: unknown };
  return {
    name: typeof value.name === "string" ? value.name : undefined,
    code: typeof value.code === "string" ? value.code : undefined,
    status: typeof value.status === "number" ? value.status : undefined,
    message: typeof value.message === "string" ? value.message.slice(0, 300) : undefined,
  };
}

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const requestedDestination = safeDestination(requestUrl.searchParams.get("next"));

  if (!code) {
    console.error("[KAZAMA AUTH CALLBACK] Missing authorization code", {
      hasError: requestUrl.searchParams.has("error"),
      error: requestUrl.searchParams.get("error"),
      errorDescription: requestUrl.searchParams.get("error_description")?.slice(0, 200) ?? null,
    });
    return NextResponse.redirect(new URL("/login?auth_error=1", requestUrl.origin));
  }

  const jar = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return jar.getAll();
        },
        setAll(values: Array<{ name: string; value: string; options?: any }>) {
          values.forEach(({ name, value, options }) => jar.set(name, value, options));
        },
      },
    },
  );

  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) {
    console.error("[KAZAMA AUTH CALLBACK] Code exchange failed", safeAuthError(exchangeError));
    return NextResponse.redirect(new URL("/login?auth_error=1", requestUrl.origin));
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    console.error("[KAZAMA AUTH CALLBACK] Session verification failed", safeAuthError(userError));
    return NextResponse.redirect(new URL("/login?auth_error=1", requestUrl.origin));
  }

  const referralCode = requestUrl.searchParams.get("ref")?.trim().toUpperCase() || "";
  if (requestUrl.searchParams.get("mode") === "signup" && /^[A-F0-9]{10}$/.test(referralCode)) {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceKey) {
      const adminDb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, { auth: { persistSession: false } });
      const { data: referrer } = await adminDb.from("kazama_affiliate_accounts").select("user_id").eq("source", "website").eq("referral_code", referralCode).maybeSingle();
      if (referrer?.user_id && referrer.user_id !== user.id) {
        const { error: referralError } = await adminDb.from("kazama_affiliate_referrals").insert({ source: "website", referrer_user_id: referrer.user_id, referred_user_id: user.id, referral_code: referralCode });
        if (referralError && referralError.code !== "23505") console.error("[KAZAMA AFFILIATE] Referral attach failed", referralError.message);
      }
    }
  }

  let destination = requestedDestination;
  // The configured admin email is authoritative; avoid a profiles query that
  // may be blocked by database function permissions/RLS on the login path.
  if (isKazamaAdmin(user, null)) {
    destination = "/admin";
  } else {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) {
      console.error("[KAZAMA AUTH CALLBACK] Admin profile lookup failed", safeAuthError(profileError));
    }
    if (isKazamaAdmin(user, profile)) destination = "/admin";
    else if (destination === "/admin") destination = "/studio";
  }

  const publicOrigin = process.env.NEXT_PUBLIC_SITE_URL
    ? new URL(process.env.NEXT_PUBLIC_SITE_URL).origin
    : requestUrl.origin;
  return NextResponse.redirect(new URL(destination, publicOrigin));
}
