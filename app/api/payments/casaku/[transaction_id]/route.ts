import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ transaction_id: string }> }) {
  const authClient = await createSupabaseServerClient();
  const { data: auth, error: authError } = await authClient.auth.getUser();
  if (authError || !auth.user) return NextResponse.json({ ok: false, error: "Silakan masuk kembali." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ ok: false, error: "Status pembayaran belum tersedia." }, { status: 503 });

  const { transaction_id } = await context.params;
  if (!transaction_id || transaction_id.length > 200) return NextResponse.json({ ok: false, error: "Transaksi tidak valid." }, { status: 400 });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: order, error } = await db.from("casaku_payment_orders")
    .select("transaction_id,amount_idr,credit_amount_idr,status,expires_at,credited_at")
    .eq("transaction_id", transaction_id).eq("user_id", auth.user.id).maybeSingle();
  if (error || !order) return NextResponse.json({ ok: false, error: "Transaksi tidak ditemukan." }, { status: 404 });

  return NextResponse.json({
    ok: true,
    transaction_id: order.transaction_id,
    amount_idr: order.amount_idr,
    credit_amount_idr: order.credit_amount_idr,
    status: order.status,
    expires_at: order.expires_at,
    credited: order.status === "paid" && Boolean(order.credited_at)
  });
}
