import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

export async function POST(request: Request) {
  const authClient = await createSupabaseServerClient();
  const { data: auth, error: authError } = await authClient.auth.getUser();
  if (authError || !auth.user) return jsonError("Silakan masuk kembali.", 401);

  const licenseKey = process.env.CASAKU_LICENSE_KEY;
  const qrId = process.env.CASAKU_QRIS_ID;
  const packageIds = (process.env.CASAKU_PACKAGE_IDS || "").split(",").map(v => v.trim()).filter(Boolean);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!licenseKey || !qrId || !packageIds.length || !supabaseUrl || !serviceKey) {
    return jsonError("Pembayaran belum dikonfigurasi. Silakan hubungi admin.", 503);
  }

  const body = await request.json().catch(() => null) as { amount?: unknown } | null;
  const amount = Number(body?.amount);
  if (!Number.isSafeInteger(amount) || amount < 10000 || amount > 1000000 || amount % 1000 !== 0) {
    return jsonError("Nominal isi saldo minimal Rp10.000 dan maksimal Rp1.000.000.", 400);
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const response = await fetch("https://api.casaku.id/api/generate/v2/qris", {
    method: "POST",
    headers: { "x-license-key": licenseKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      paymentMethod: "qris",
      qr_id: qrId,
      amount,
      useUniqueCode: true,
      packageIds,
      expiredInMinutes: 15,
      qrType: "dynamic",
      useQris: true,
      prefix: "KAZAMA"
    }),
    signal: AbortSignal.timeout(20000)
  });
  const result = await response.json().catch(() => null) as {
    data?: { transactionId?: string; totalAmount?: number; qr_string?: string; expiredAt?: string; expiresAt?: string };
    message?: string;
  } | null;
  const transactionId = result?.data?.transactionId;
  const totalAmount = Number(result?.data?.totalAmount);
  const qrString = result?.data?.qr_string;
  if (!response.ok || !transactionId || !Number.isSafeInteger(totalAmount) || totalAmount < amount || typeof qrString !== "string" || !qrString) {
    return jsonError("QRIS belum dapat dibuat. Silakan coba beberapa saat lagi.", 502);
  }

  const expiresAt = result?.data?.expiresAt || result?.data?.expiredAt || new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const { error: insertError } = await db.from("casaku_payment_orders").insert({
    user_id: auth.user.id,
    transaction_id: transactionId,
    amount_idr: totalAmount,
    credits: amount / 10,
    credit_amount_idr: amount,
    status: "pending",
    qr_string: qrString,
    expires_at: expiresAt,
    source: "website"
  });
  if (insertError) {
    await fetch("https://api.casaku.id/api/generate/cancel-status", {
      method: "POST",
      headers: { "x-license-key": licenseKey, "Content-Type": "application/json" },
      body: JSON.stringify({ transactionId }),
      signal: AbortSignal.timeout(10000)
    }).catch(() => null);
    return jsonError("Transaksi belum dapat disimpan. Silakan coba kembali.", 500);
  }

  return NextResponse.json({ ok: true, transaction_id: transactionId, amount_idr: totalAmount, credit_amount_idr: amount, qr_string: qrString, expires_at: expiresAt });
}
