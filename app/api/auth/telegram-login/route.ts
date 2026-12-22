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
    const email = "tg-" + id + "@telegram.kazamaai.my.id";
    const { data: userData, error: userError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (userError) throw userError;
    const user = userData.users.find((item) => item.email?.toLowerCase() === email);
    if (!user) {
      return NextResponse.json({ error: "Akun Telegram belum dibuat. Buka @KazamaAIBot dan tekan /start terlebih dahulu." }, { status: 404 });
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
    console.error("[KAZAMA AUTH] Telegram login failed", error);
    return NextResponse.json({ error: "Login Telegram belum berhasil. Silakan coba lagi." }, { status: 500 });
  }
}
