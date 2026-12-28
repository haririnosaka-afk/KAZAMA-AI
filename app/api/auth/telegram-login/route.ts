import { NextRequest, NextResponse } from "next/server";
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!token || !url || !serviceKey) {
      return NextResponse.json({ error: "Login Telegram belum dikonfigurasi sepenuhnya." }, { status: 503 });
    }
    const payload = await request.json();
    const id = String(payload?.id || "");
    const authDate = Number(payload?.auth_date || 0);
    const receivedHash = String(payload?.hash || "");
    if (!/^\d{1,20}$/.test(id) || !Number.isInteger(authDate) || !receivedHash) {
      return NextResponse.json({ error: "Data login Telegram tidak valid." }, { status: 400 });
    }
    if (Math.abs(Math.floor(Date.now() / 1000) - authDate) > 300) {
      return NextResponse.json({ error: "Konfirmasi login Telegram kedaluwarsa. Silakan coba lagi." }, { status: 401 });
    }
    const check = Object.entries(payload)
      .filter(([key, value]) => key !== "hash" && value !== undefined && value !== null)
      .map(([key, value]) => key + "=" + String(value))
      .sort()
      .join("\n");
    const secret = createHash("sha256").update(token).digest();
    const expected = createHmac("sha256", secret).update(check).digest("hex");
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(receivedHash, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "Konfirmasi identitas Telegram tidak cocok." }, { status: 401 });
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const syntheticEmail = "tg-" + id + "@telegram.kazamaai.my.id";
    const [linked, native] = await Promise.all([
      admin.from("telegram_account_links").select("user_id").eq("telegram_user_id", id).maybeSingle(),
      admin.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", id).maybeSingle()
    ]);
    if (linked.error || native.error) throw linked.error || native.error;

    let accountId = String(linked.data?.user_id || native.data?.user_id || "");
    let email = "";
    if (accountId) {
      const { data: account, error: accountError } = await admin.auth.admin.getUserById(accountId);
      if (accountError || !account.user?.email) throw accountError || new Error("Telegram account lookup failed.");
      email = String(account.user.email).toLowerCase();
    } else {
      // Older native accounts may not have a mapping row yet; resolve them by
      // their synthetic Telegram email, using profiles first and paginated Auth
      // lookup only as a compatibility fallback.
      const { data: profile, error: profileError } = await admin.from("profiles")
        .select("id").eq("email", syntheticEmail).maybeSingle();
      if (profileError) throw profileError;
      accountId = String(profile?.id || "");
      if (!accountId) {
        for (let page = 1; page <= 1000; page++) {
          const { data: usersPage, error: usersError } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
          if (usersError) throw usersError;
          const match = usersPage.users.find((item) => item.email?.toLowerCase() === syntheticEmail);
          if (match) { accountId = match.id; break; }
          if (usersPage.users.length < 1000) break;
        }
      }
      if (!accountId) {
        return NextResponse.json({ error: "Akun Telegram belum dibuat. Buka @KazamaAIBot dan tekan /start terlebih dahulu." }, { status: 404 });
      }
      const { data: account, error: accountError } = await admin.auth.admin.getUserById(accountId);
      if (accountError || !account.user?.email || account.user.email.toLowerCase() !== syntheticEmail) {
        throw accountError || new Error("Telegram account lookup failed.");
      }
      email = syntheticEmail;
    }
    const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (error || !data?.properties?.hashed_token) throw error || new Error("Login belum dapat dibuat.");
    const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
    const destination = new URL("/auth/telegram/verify", origin);
    destination.searchParams.set("token_hash", data.properties.hashed_token);
    destination.searchParams.set("type", "magiclink");
    destination.searchParams.set("next", "/studio");
    return NextResponse.json({ url: destination.toString() });
  } catch (error) {
    console.error("[KAZAMA AUTH] Telegram login failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Login Telegram belum berhasil. Silakan coba lagi." }, { status: 500 });
  }
}
