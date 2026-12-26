import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan monitoring belum tersedia.");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function requireAdmin() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const db = adminDb();
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return db;
}

export async function GET() {
  try {
    const db = await requireAdmin();
    const [jobsResult, paymentsResult, ledgerResult, configResult] = await Promise.all([
      db.from("generation_jobs")
        .select("id,user_id,source,model,status,created_at,updated_at,duration_seconds,customer_price_idr,token_reference,error_message")
        .order("created_at", { ascending: false }).limit(100),
      db.from("casaku_payment_orders")
        .select("transaction_id,user_id,amount_idr,credit_amount_idr,source,status,created_at,expires_at,credited_at")
        .order("created_at", { ascending: false }).limit(100),
      db.from("rupiah_ledger")
        .select("id,user_id,reference_id,entry_type,amount_idr,note,created_at")
        .order("created_at", { ascending: false }).limit(150),
      db.from("telegram_bot_config")
        .select("activity_group_chat_id,activity_group_title,activity_group_thread_id,monitoring_group_chat_id,monitoring_group_title,monitoring_group_thread_id")
        .eq("id", 1).maybeSingle()
    ]);
    const queryError = jobsResult.error || paymentsResult.error || ledgerResult.error || configResult.error;
    if (queryError) throw queryError;

    const rows = [...(jobsResult.data || []), ...(paymentsResult.data || []), ...(ledgerResult.data || [])];
    const userIds = [...new Set(rows.map((row: any) => String(row.user_id || "")).filter(Boolean))];
    const [{ data: profiles, error: profilesError }, { data: native, error: nativeError }, { data: linked, error: linkedError }] = await Promise.all([
      userIds.length ? db.from("profiles").select("id,email,display_name").in("id", userIds) : Promise.resolve({ data: [], error: null }),
      userIds.length ? db.from("telegram_native_accounts").select("user_id,telegram_username").in("user_id", userIds) : Promise.resolve({ data: [], error: null }),
      userIds.length ? db.from("telegram_account_links").select("user_id,telegram_username").in("user_id", userIds) : Promise.resolve({ data: [], error: null })
    ]);
    if (profilesError || nativeError || linkedError) throw profilesError || nativeError || linkedError;

    const profileMap = new Map((profiles || []).map((item: any) => [String(item.id), item]));
    const telegramMap = new Map<string, string>();
    for (const item of [...(native || []), ...(linked || [])]) {
      const id = String(item.user_id || "");
      if (id && !telegramMap.has(id) && item.telegram_username) telegramMap.set(id, "@" + String(item.telegram_username).replace(/^@/, ""));
    }
    const accountLabel = (id: string) => telegramMap.get(id) || profileMap.get(id)?.display_name || profileMap.get(id)?.email || "Akun tidak diketahui";

    const safeJobs = (jobsResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.user_id || "")),
      error_message: item.error_message
        ? String(item.error_message).replace(/https?:\/\/\S+/g, "").replace(/(api[_-]?key|token|secret)(\s*[:=]\s*)\S+/ig, "$1$2[disembunyikan]").slice(0, 300)
        : null
    }));
    const safePayments = (paymentsResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.user_id || ""))
    }));
    const safeLedger = (ledgerResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.user_id || ""))
    }));
    const config: any = configResult.data || {};
    return NextResponse.json({
      ok: true,
      generated_at: new Date().toISOString(),
      summary: {
        generation_jobs: safeJobs.length,
        payments: safePayments.length,
        ledger_entries: safeLedger.length,
        pending_payments: safePayments.filter((item: any) => item.status === "pending").length,
        failed_jobs: safeJobs.filter((item: any) => ["failed", "blocked"].includes(String(item.status || "").toLowerCase())).length
      },
      groups: {
        activity: {
          title: config.activity_group_title || "Activity Center",
          configured: !!config.activity_group_chat_id && Number(config.activity_group_thread_id || 0) > 0,
          topic_configured: Number(config.activity_group_thread_id || 0) > 0
        },
        topup: {
          title: config.monitoring_group_title || "Log topup",
          configured: !!config.monitoring_group_chat_id && Number(config.monitoring_group_thread_id || 0) > 0,
          topic_configured: Number(config.monitoring_group_thread_id || 0) > 0
        },
        bot_token_configured: !!String(process.env.TELEGRAM_BOT_TOKEN || "").trim()
      },
      jobs: safeJobs,
      payments: safePayments,
      ledger: safeLedger
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    const message = status === 500 ? "Data monitoring belum dapat dimuat." : error instanceof Error ? error.message : "Permintaan monitoring gagal.";
    return NextResponse.json({ ok: false, error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
