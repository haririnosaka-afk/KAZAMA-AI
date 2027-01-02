import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { monitoringDb, resolveKazamaModelName } from "@/lib/kazama-monitoring";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function requireAdmin() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const db = monitoringDb();
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return db;
}

function fail(error: unknown) {
  const status = Number((error as any)?.status) || 500;
  return NextResponse.json({ ok: false, error: status === 500 ? "Data monitoring belum dapat dimuat." : error instanceof Error ? error.message : "Permintaan monitoring gagal." }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  try {
    const db = await requireAdmin();
    const [
      jobsResult, paymentsResult, manualTopupsResult, ledgerResult,
      withdrawalsResult, commissionsResult, configResult, outboxResult, namesResult, unknownJobsResult, staleJobsResult
    ] = await Promise.all([
      db.from("generation_jobs")
        .select("id,user_id,source,provider,provider_job_id,provider_task_id,model,status,created_at,updated_at,duration_seconds,customer_price_idr,error_message,generation_options,prompt,reference_files,result_url,result_storage_path,token_reference")
        .in("provider", ["posbot", "kupe_sml", "manxia", "openpix"])
        .order("created_at", { ascending: false }).limit(200),
      db.from("casaku_payment_orders")
        .select("transaction_id,user_id,amount_idr,credit_amount_idr,source,status,created_at,expires_at,credited_at")
        .order("created_at", { ascending: false }).limit(100),
      db.from("topup_requests")
        .select("id,user_id,amount_idr,payment_method,status,created_at,reviewed_at")
        .order("created_at", { ascending: false }).limit(100),
      db.from("rupiah_ledger")
        .select("id,user_id,reference_id,entry_type,amount_idr,created_at")
        .order("created_at", { ascending: false }).limit(150),
      db.from("kazama_affiliate_withdrawals")
        .select("id,user_id,amount_idr,payout_method,status,source,requested_at,reviewed_at,paid_at")
        .order("requested_at", { ascending: false }).limit(100),
      db.from("kazama_affiliate_commissions")
        .select("id,affiliate_user_id,amount_idr,source,created_at")
        .order("created_at", { ascending: false }).limit(100),
      db.from("telegram_bot_config")
        .select("activity_group_chat_id,activity_group_title,activity_group_thread_id,monitoring_group_chat_id,monitoring_group_title,monitoring_group_thread_id")
        .eq("id", 1).maybeSingle(),
      db.from("kazama_monitoring_outbox")
        .select("id,event_type,target_topic,source_id,delivery_status,attempt_count,created_at,sent_at,last_error")
        .order("created_at", { ascending: false }).limit(100),
      db.from("model_display_name_settings").select("model_id,display_name"),
      db.from("generation_jobs").select("id,user_id,source,provider,provider_job_id,provider_task_id,model,status,created_at,updated_at,duration_seconds,customer_price_idr,error_message,generation_options,prompt,reference_files,result_url,result_storage_path,token_reference", { count: "exact" }).eq("status", "submission_unknown").in("provider", ["posbot", "kupe_sml", "manxia", "openpix"]).order("created_at", { ascending: false }).limit(100),
      db.from("generation_jobs").select("id,user_id,source,provider,provider_job_id,provider_task_id,model,status,created_at,updated_at,duration_seconds,customer_price_idr,error_message,generation_options,prompt,reference_files,result_url,result_storage_path,token_reference", { count: "exact" }).in("status", ["queued", "pending", "submitted", "submission_unknown", "processing", "running"]).lt("updated_at", new Date(Date.now() - 30 * 60 * 1000).toISOString()).in("provider", ["posbot", "kupe_sml", "manxia", "openpix"]).order("updated_at", { ascending: true }).limit(200)
    ]);
    const queryError = jobsResult.error || paymentsResult.error || manualTopupsResult.error || ledgerResult.error ||
      withdrawalsResult.error || commissionsResult.error || configResult.error || outboxResult.error || namesResult.error || unknownJobsResult.error || staleJobsResult.error;
    if (queryError) throw queryError;

    const jobRows = [...new Map([...(jobsResult.data || []), ...(unknownJobsResult.data || []), ...(staleJobsResult.data || [])].map((item: any) => [String(item.id), item])).values()];
    const jobReferences = [...new Set(jobRows.map((item: any) => String(item.token_reference || "")).filter(Boolean))];
    const refundRowsResult = jobReferences.length
      ? await db.from("rupiah_ledger").select("user_id,reference_id").eq("entry_type", "refund").in("reference_id", jobReferences)
      : { data: [], error: null };
    if (refundRowsResult.error) throw refundRowsResult.error;
    const refundKeys = new Set((refundRowsResult.data || []).map((item: any) => String(item.user_id) + ":" + String(item.reference_id)));
    const rows = [
      ...jobRows, ...(paymentsResult.data || []), ...(manualTopupsResult.data || []),
      ...(ledgerResult.data || []), ...(withdrawalsResult.data || []), ...(commissionsResult.data || [])
    ];
    const userIds = [...new Set(rows.flatMap((row: any) =>
      [row.user_id, row.affiliate_user_id].filter(Boolean).map(String)
    ))];
    const [{ data: profiles, error: profilesError }, { data: native, error: nativeError }, { data: linked, error: linkedError }] = await Promise.all([
      userIds.length ? db.from("profiles").select("id,display_name").in("id", userIds) : Promise.resolve({ data: [], error: null }),
      userIds.length ? db.from("telegram_native_accounts").select("user_id,telegram_username").in("user_id", userIds) : Promise.resolve({ data: [], error: null }),
      userIds.length ? db.from("telegram_account_links").select("user_id,telegram_username").in("user_id", userIds) : Promise.resolve({ data: [], error: null })
    ]);
    if (profilesError || nativeError || linkedError) throw profilesError || nativeError || linkedError;

    const profileMap = new Map((profiles || []).map((item: any) => [String(item.id), String(item.display_name || "")]));
    const telegramMap = new Map<string, string>();
    for (const item of [...(native || []), ...(linked || [])]) {
      const id = String(item.user_id || "");
      if (id && !telegramMap.has(id) && item.telegram_username) telegramMap.set(id, "@" + String(item.telegram_username).replace(/^@/, ""));
    }
    const accountLabel = (id: string) => telegramMap.get(id) || profileMap.get(id) || "Pengguna KAZAMA AI";
    const modelNames = Object.fromEntries((namesResult.data || []).map((item: any) => [String(item.model_id), String(item.display_name)]));
    const safeJobs = jobRows.map((item: any) => {
      const { provider, provider_job_id, provider_task_id, model, error_message, generation_options, reference_files, result_url, result_storage_path, token_reference, ...safe } = item;
      const refs = reference_files && typeof reference_files === "object" ? reference_files : {};
      const reference_items = [
        ...(Array.isArray(refs.images) ? refs.images.map((url: string, index: number) => ({ kind: "image", index, url })) : []),
        ...(Array.isArray(refs.videos) ? refs.videos.map((url: string, index: number) => ({ kind: "video", index, url })) : []),
        ...(Array.isArray(refs.audios) ? refs.audios.map((url: string, index: number) => ({ kind: "audio", index, url })) : [])
      ];
      const resultUnavailable = generation_options?.persistence_terminal === true && !generation_options?.syln_result_path && !result_storage_path;
      const canRetryResultStorage = resultUnavailable && Boolean(provider_job_id || provider_task_id) && ["posbot", "kupe_sml"].includes(String(provider || ""));
      return {
        ...safe,
        reference_items: reference_items.map(({ kind, index }) => ({ kind, index })),
        has_result: Boolean(generation_options?.syln_result_path || result_url || result_storage_path),
        monitoring_status: String(item.status || "").toLowerCase() === "submission_unknown" ? "needs_reconciliation" : ["pending", "queued", "submitted", "processing", "running"].includes(String(item.status || "").toLowerCase()) ? "in_progress" : String(item.status || "").toLowerCase(),
        monitoring_status_label: String(item.status || "").toLowerCase() === "submission_unknown" ? "Perlu rekonsiliasi" : ["pending", "queued"].includes(String(item.status || "").toLowerCase()) ? "Menunggu" : ["submitted", "processing", "running"].includes(String(item.status || "").toLowerCase()) ? "Sedang diproses" : String(item.status || "").toLowerCase() === "succeeded" ? "Berhasil" : ["failed", "blocked"].includes(String(item.status || "").toLowerCase()) ? "Gagal" : "Perlu pemeriksaan",
        progress_percent: String(item.status || "").toLowerCase() === "submission_unknown" ? null : Number.isFinite(Number(generation_options?.progress)) ? Math.max(0, Math.min(100, Number(generation_options.progress))) : null,
        submission_recovery_attempts: Number(generation_options?.submission_recovery_attempts || 0),
        submission_recovery_exhausted: generation_options?.submission_recovery_exhausted === true,
        submission_recovery_block_reason: String(generation_options?.submission_recovery_block_reason || ""),
        provider_health_state: String(generation_options?.provider_health_state || ""),
        can_confirm_provider_absence: provider === "kupe_sml" && String(item.status || "").toLowerCase() === "submission_unknown" && !provider_job_id && !provider_task_id && !result_url,
        review_required: ["queued", "submitted", "submission_unknown", "processing", "running", "pending"].includes(String(item.status || "").toLowerCase()) && Number.isFinite(Date.parse(String(item.updated_at || item.created_at || ""))) && Date.now() - Date.parse(String(item.updated_at || item.created_at || "")) >= 30 * 60 * 1000,
        recovery_reason: ["queued", "submitted", "submission_unknown", "processing", "running", "pending"].includes(String(item.status || "").toLowerCase()) && Number.isFinite(Date.parse(String(item.updated_at || item.created_at || ""))) && Date.now() - Date.parse(String(item.updated_at || item.created_at || "")) >= 30 * 60 * 1000 && !String(provider_job_id || provider_task_id || "").trim() ? "Pekerjaan belum memiliki ID tugas yang dapat dipakai untuk pemeriksaan status; perlu rekonsiliasi manual tanpa mengirim ulang generate." : null,
        recovery_provider: !String(provider_job_id || provider_task_id || "").trim() && ["queued", "submitted", "submission_unknown", "processing", "running", "pending"].includes(String(item.status || "").toLowerCase()) ? (provider === "kupe_sml" ? "SML" : provider === "posbot" ? "POSBOT" : ["manxia", "openpix"].includes(String(provider || "")) ? "MANXIA / OpenPix" : null) : null,
        result_unavailable: resultUnavailable,
        can_retry_result_storage: canRetryResultStorage,
        result_recovery_provider: canRetryResultStorage ? (provider === "kupe_sml" ? "SML" : "POSBOT") : null,
        refund_conflict: item.status === "succeeded" && Boolean(token_reference && refundKeys.has(String(item.user_id) + ":" + String(token_reference))),
        model_display_name: resolveKazamaModelName(model, generation_options?.model_id || model, modelNames),
        account_label: accountLabel(String(item.user_id || "")),
        error_message: error_message ? "Generate gagal. Periksa detail aktivitas melalui Admin KAZAMA AI." : null
      };
    });
    const safePayments = (paymentsResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.user_id || ""))
    }));
    const safeManualTopups = (manualTopupsResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.user_id || ""))
    }));
    const safeLedger = (ledgerResult.data || []).map((item: any) => ({
      id: item.id,
      user_id: item.user_id,
      reference_id: item.reference_id,
      entry_type: item.entry_type,
      amount_idr: item.amount_idr,
      created_at: item.created_at,
      account_label: accountLabel(String(item.user_id || "")),
      note: item.entry_type === "refund" ? "Pengembalian saldo" : item.entry_type === "admin_adjustment" ? "Penyesuaian saldo oleh admin" : "Mutasi saldo"
    }));
    const safeWithdrawals = (withdrawalsResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.user_id || ""))
    }));
    const safeCommissions = (commissionsResult.data || []).map((item: any) => ({
      ...item,
      account_label: accountLabel(String(item.affiliate_user_id || ""))
    }));
    const safeOutbox = (outboxResult.data || []).map((item: any) => ({
      id: item.id,
      event_type: item.event_type,
      target_topic: item.target_topic,
      source_id: item.source_id,
      delivery_status: item.delivery_status,
      attempt_count: item.attempt_count,
      created_at: item.created_at,
      sent_at: item.sent_at,
      last_error: item.last_error ? "Pengiriman laporan belum berhasil." : null
    }));
    const config: any = configResult.data || {};
    return NextResponse.json({
      ok: true,
      generated_at: new Date().toISOString(),
      summary: {
        generation_jobs: safeJobs.length,
        payments: safePayments.length,
        manual_topups: safeManualTopups.length,
        ledger_entries: safeLedger.length,
        affiliate_withdrawals: safeWithdrawals.length,
        affiliate_commissions: safeCommissions.length,
        pending_payments: safePayments.filter((item: any) => item.status === "pending").length,
        failed_jobs: safeJobs.filter((item: any) => ["failed", "blocked"].includes(String(item.status || "").toLowerCase())).length,
        legacy_review_jobs: safeJobs.filter((item: any) => item.review_required).length,
        stale_nonterminal_jobs: Number(staleJobsResult.count || 0),
        jobs_missing_provider_task_id: safeJobs.filter((item: any) => Boolean(item.recovery_reason)).length,
        refund_conflicts: safeJobs.filter((item: any) => item.refund_conflict).length,
        submission_unknown_jobs: Number(unknownJobsResult.count || 0),
        reports_pending: safeOutbox.filter((item: any) => ["pending", "sending"].includes(item.delivery_status)).length,
        reports_failed: safeOutbox.filter((item: any) => item.delivery_status === "failed").length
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
      manual_topups: safeManualTopups,
      ledger: safeLedger,
      affiliate_withdrawals: safeWithdrawals,
      affiliate_commissions: safeCommissions,
      reports: safeOutbox
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
