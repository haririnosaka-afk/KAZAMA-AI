import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CASAKU_WEBHOOK_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !supabaseUrl || !serviceKey) return NextResponse.json({ ok: false }, { status: 503 });

  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get("x-casaku-signature") || "";
  if (!/^[a-fA-F0-9]{64}$/.test(signature)) return NextResponse.json({ ok: false }, { status: 401 });

  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const payload = JSON.parse(rawBody.toString("utf8")) as {
    transactionId?: string; amount?: number; status?: string;
  };
  if (payload.status !== "paid" || typeof payload.transactionId !== "string" || !Number.isSafeInteger(payload.amount)) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.rpc("settle_casaku_payment", {
    p_transaction_id: payload.transactionId,
    p_amount_idr: payload.amount,
    p_payload: payload
  });
  if (error) return NextResponse.json({ ok: false }, { status: 409 });
  return NextResponse.json({ ok: true });
}
