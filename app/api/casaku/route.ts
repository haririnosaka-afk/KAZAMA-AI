import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { notifySuccessfulCasakuTopup } from "@/lib/telegram-monitoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PACKAGES = [
  { name: "STARTER", credit: 10000, amount: 10570 },
  { name: "PRO", credit: 25000, amount: 25760 },
  { name: "PLUS", credit: 50000, amount: 50370 },
  { name: "CREATOR", credit: 100000, amount: 100250 },
  { name: "STUDIO", credit: 200000, amount: 200200 },
  { name: "BUSINESS", credit: 500000, amount: 500150 },
  { name: "ULTIMATE", credit: 1000000, amount: 1000100 },
];

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan pembayaran belum tersedia.");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function resolveUser(request: NextRequest) {
  const internalSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const suppliedSecret = String(request.headers.get("x-kazama-internal-secret") || "");
  const telegramId = Number(request.headers.get("x-kazama-telegram-user-id") || 0);
  if (internalSecret && suppliedSecret === internalSecret && Number.isSafeInteger(telegramId) && telegramId > 0) {
    const db = adminDb();
    const [linked, native] = await Promise.all([
      db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
      db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
    ]);
    if (linked.error || native.error) throw new Error("Akun Telegram belum dapat diperiksa.");
    const userId = String(linked.data?.user_id || native.data?.user_id || "");
    if (!userId) throw new Error("Akun Telegram belum siap. Ketik /start terlebih dahulu.");
    return { userId, source: "telegram" as const, db };
  }
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw new Error("Silakan masuk ke akun KAZAMA AI terlebih dahulu.");
  return { userId: user.id, source: "website" as const, db: adminDb() };
}

function packageIds() {
  const raw = String(process.env.CASAKU_PACKAGE_IDS || "");
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  } catch {}
  return raw.split(",").map((value) => value.trim()).filter(Boolean);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || "create");
    const { userId, source, db } = await resolveUser(request);
    const licenseKey = String(process.env.CASAKU_LICENSE_KEY || "");
    const qrId = String(process.env.CASAKU_QRIS_ID || "");
    const packages = packageIds();
    if (!licenseKey || !qrId || !packages.length) {
      return NextResponse.json({ ok: false, error: "Pembayaran QRIS sedang belum tersedia. Silakan hubungi admin." }, { status: 503 });
    }

    if (action === "create") {
      const index = Number(body?.packageIndex);
      const selected = Number.isInteger(index) ? PACKAGES[index] : null;
      if (!selected) return NextResponse.json({ ok: false, error: "Paket saldo tidak valid." }, { status: 400 });

      const apiResponse = await fetch("https://api.casaku.id/api/generate/v2/qris", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-license-key": licenseKey },
        body: JSON.stringify({
          paymentMethod: "qris",
          qr_id: qrId,
          amount: selected.amount,
          useUniqueCode: false,
          packageIds: packages,
          expiredInMinutes: 15,
          qrType: "dynamic",
          useQris: true,
          prefix: "KAZAMA"
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(20000)
      });
      const apiJson = await apiResponse.json().catch(() => ({}));
      const apiData = apiJson?.data || apiJson;
      if (!apiResponse.ok || Number(apiJson?.status || apiResponse.status) >= 400 || apiJson?.success === false || apiJson?.ok === false) {
        console.error("[KAZAMA PAYMENT] QRIS create rejected", { status: apiResponse.status, message: apiJson?.message || apiJson?.error });
        return NextResponse.json({ ok: false, error: "QRIS belum dapat dibuat. Coba kembali atau hubungi admin." }, { status: 502 });
      }
      const transactionId = String(apiData?.transactionId || apiData?.transaction_id || "");
      const qrString = String(apiData?.qr_string || apiData?.qrString || "");
      const returnedAmount = Number(apiData?.totalAmount ?? apiData?.amount ?? selected.amount);
      const expiresAt = String(apiData?.expiresAt || apiData?.expiredAt || new Date(Date.now() + 15 * 60_000).toISOString());
      if (!transactionId || !qrString || returnedAmount !== selected.amount) {
        console.error("[KAZAMA PAYMENT] Invalid QRIS response", { hasTransaction: !!transactionId, hasQr: !!qrString, returnedAmount });
        return NextResponse.json({ ok: false, error: "QRIS belum dapat dibuat dengan nominal yang sesuai. Silakan coba kembali." }, { status: 502 });
      }

      const { error: insertError } = await db.from("casaku_payment_orders").insert({
        user_id: userId,
        transaction_id: transactionId,
        amount_idr: selected.amount,
        credits: selected.credit / 10,
        credit_amount_idr: selected.credit,
        status: "pending",
        qr_string: qrString,
        expires_at: expiresAt,
        source
      });
      if (insertError) {
        console.error("[KAZAMA PAYMENT] Order save failed", insertError.message);
        return NextResponse.json({ ok: false, error: "Transaksi belum dapat disimpan. Jangan lakukan pembayaran dahulu; coba kembali." }, { status: 503 });
      }
      return NextResponse.json({
        ok: true,
        order: {
          package: selected.name,
          creditAmount: selected.credit,
          amount: selected.amount,
          transactionId,
          displayTransactionId: transactionId,
          qrString,
          expiresAt
        }
      }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "status") {
      const transactionId = String(body?.transactionId || "").trim();
      if (!transactionId || transactionId.length > 160) return NextResponse.json({ ok: false, error: "Nomor transaksi tidak valid." }, { status: 400 });
      const { data: order, error: orderError } = await db.from("casaku_payment_orders")
        .select("transaction_id,user_id,amount_idr,status,expires_at,credited_at,credit_amount_idr,credits")
        .eq("transaction_id", transactionId).eq("user_id", userId).maybeSingle();
      if (orderError || !order) return NextResponse.json({ ok: false, error: "Transaksi tidak ditemukan pada akun ini." }, { status: 404 });
      if (order.status === "paid" && order.credited_at) {
        try {
          await notifySuccessfulCasakuTopup(transactionId);
        } catch {
          console.warn("[KAZAMA MONITOR] successful top-up notification could not be sent");
        }
        return NextResponse.json({ ok: true, status: "paid", credited: true });
      }

      const statusResponse = await fetch("https://api.casaku.id/api/generate/check-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-license-key": licenseKey },
        body: JSON.stringify({ transactionId }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000)
      });
      const statusJson = await statusResponse.json().catch(() => ({}));
      const statusData = statusJson?.data || statusJson;
      if (!statusResponse.ok) return NextResponse.json({ ok: false, error: "Status pembayaran belum dapat diperiksa. Coba lagi." }, { status: 502 });
      const status = String(statusData?.status || statusJson?.status || "pending").toLowerCase();
      if (status === "paid") {
        const paidAmount = Number(statusData?.amount ?? statusData?.totalAmount ?? order.amount_idr);
        if (paidAmount !== Number(order.amount_idr)) return NextResponse.json({ ok: false, error: "Nominal pembayaran tidak cocok. Hubungi admin." }, { status: 409 });
        const { error: settleError } = await db.rpc("settle_casaku_payment", {
          p_transaction_id: transactionId,
          p_amount_idr: paidAmount,
          p_payload: statusJson
        });
        if (settleError) {
          console.error("[KAZAMA PAYMENT] Settlement failed", settleError.message);
          return NextResponse.json({ ok: false, error: "Pembayaran terdeteksi, saldo sedang disinkronkan. Periksa kembali sebentar lagi." }, { status: 503 });
        }
        try {
          await notifySuccessfulCasakuTopup(transactionId);
        } catch {
          // The wallet is already credited; never fail the customer status response because monitoring is unavailable.
          console.warn("[KAZAMA MONITOR] successful top-up notification could not be sent");
        }
        return NextResponse.json({ ok: true, status: "paid", credited: true });
      }
      if (status === "cancel" || status === "expired") {
        await db.from("casaku_payment_orders").update({ status }).eq("transaction_id", transactionId).eq("user_id", userId).eq("status", "pending");
      }
      return NextResponse.json({ ok: true, status, credited: false }, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({ ok: false, error: "Permintaan pembayaran tidak dikenali." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = /Silakan masuk|Akun Telegram belum siap/.test(message) ? 401 : 500;
    console.error("[KAZAMA PAYMENT] Request failed", message);
    return NextResponse.json({ ok: false, error: status === 401 ? message : "Pembayaran belum dapat diproses. Silakan coba kembali." }, { status });
  }
}
