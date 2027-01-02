import { NextRequest, NextResponse } from "next/server";
import { telegram } from "@/lib/telegram/core";
import { handleTelegramUpdate } from "@/lib/telegram/webhook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "syd1";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  if (url.searchParams.get("setup") === "1") {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret) return NextResponse.json({ ok: false, message: "Konfigurasi webhook belum tersedia." }, { status: 503 });
    try {
      const result = await telegram("setWebhook", {
        url: "https://kazamaai.my.id/api/telegram/webhook",
        secret_token: secret
      });
      return NextResponse.json({ ok: true, webhook: Boolean(result?.result), message: "Webhook KAZAMA berhasil dipasang." });
    } catch {
      console.error("[KAZAMA TELEGRAM] webhook setup failed");
      return NextResponse.json({ ok: false, message: "Webhook belum berhasil dipasang." }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true, service: "KAZAMA Telegram Video Generator" });
}

export async function POST(req: NextRequest) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  const supplied = req.headers.get("x-telegram-bot-api-secret-token");
  console.info("[KAZAMA TELEGRAM] webhook POST received", {
    secretConfigured: Boolean(expected),
    secretHeaderPresent: Boolean(supplied)
  });
  if (!expected || supplied !== expected) {
    console.error("[KAZAMA TELEGRAM] webhook rejected: secret missing or mismatched");
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return handleTelegramUpdate(req);
}
