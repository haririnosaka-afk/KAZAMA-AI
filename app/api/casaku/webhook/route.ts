import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { notifySuccessfulCasakuTopup } from "@/lib/telegram-monitoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const secret = String(process.env.CASAKU_WEBHOOK_SECRET || "");
    const signature = String(request.headers.get("x-casaku-signature") || "");
    if (!secret || !/^[a-f0-9]{64}$/i.test(signature)) return NextResponse.json({ ok: false }, { status: 401 });
    const raw = await request.text();
    const expected = createHmac("sha256", secret).update(raw).digest("hex");
    const receivedBuffer = Buffer.from(signature, "hex");
    const expectedBuffer = Buffer.from(expected, "hex");
    if (receivedBuffer.length !== expectedBuffer.length || !timingSafeEqual(receivedBuffer, expectedBuffer)) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }
    const payload = JSON.parse(raw);
    if (String(payload?.status || "").toLowerCase() !== "paid") return NextResponse.json({ ok: true, ignored: true });
    const transactionId = String(payload?.transactionId || "").trim();
    const amount = Number(payload?.amount);
    if (!transactionId || !Number.isSafeInteger(amount) || amount <= 0) return NextResponse.json({ ok: false }, { status: 400 });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) return NextResponse.json({ ok: false }, { status: 503 });
    const db = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { error } = await db.rpc("settle_casaku_payment", {
      p_transaction_id: transactionId,
      p_amount_idr: amount,
      p_payload: payload
    });
    if (error) {
      console.error("[KAZAMA PAYMENT] Webhook settlement failed", error.message);
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    try {
      await notifySuccessfulCasakuTopup(transactionId);
    } catch {
      // Payment settlement is already complete; do not make the provider retry a paid event.
      console.warn("[KAZAMA MONITOR] successful top-up notification could not be sent");
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[KAZAMA PAYMENT] Webhook rejected", error instanceof Error ? error.message : "invalid payload");
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
