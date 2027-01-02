import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";

import { deliverSmlTelegramVideo } from "@/lib/sml-video-delivery";
import { recoverUnifiedVideoReceipt, getUnifiedVideoTask, downloadUnifiedVideo } from "@/lib/kupe/unified-video-transport";
import { readBoundedVideoResponse, readSylnVideo, storeRemoteVideoInSyln, storeSylnVideo, verifySylnVideoObject } from "@/lib/video-result-storage";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
const POSBOT_BASE = "https://api.posbot.web.id/api/v1";
const DONE = new Set(["done", "completed", "complete", "success", "succeeded", "finished"]);
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "rejected"]);

function authorized(request: NextRequest) {
  const expected = String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET || "");
  const supplied = String(request.headers.get("x-kazama-monitor-secret") || "");
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}
function dbClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}
function providerJobId(payload: any) { return String(payload?.job_id || payload?.data?.job_id || payload?.job?.job_id || ""); }
function hasExpiredSignedInput(payload: any, now = Date.now()) {
  const urls = [ ...(Array.isArray(payload?.images) ? payload.images : []), ...(Array.isArray(payload?.videos) ? payload.videos : []), ...(Array.isArray(payload?.audios) ? payload.audios : []) ];
  return urls.some((raw) => { try { const url = new URL(String(raw)); const date = url.searchParams.get("X-Amz-Date"); const expires = Number(url.searchParams.get("X-Amz-Expires") || 0); if (!date || !expires) return false; const issued = Date.parse(date.slice(0,4)+"-"+date.slice(4,6)+"-"+date.slice(6,8)+"T"+date.slice(9,11)+":"+date.slice(11,13)+":"+date.slice(13,15)+"Z"); return Number.isFinite(issued) && now >= issued + expires * 1000; } catch { return false; } });
}
function posbotOutputUrl(payload: any) {
  const candidates = [payload?.result_url, payload?.video_url, payload?.output_url, payload?.download_url, payload?.file_url, payload?.url, payload?.result?.url, payload?.result?.video_url, payload?.result?.result_url, payload?.output?.url, payload?.output?.video_url, payload?.data?.result_url, payload?.data?.video_url, payload?.data?.output_url, payload?.data?.download_url, payload?.data?.url, payload?.data?.result?.url, payload?.data?.result?.video_url, payload?.data?.output?.url, payload?.job?.result_url, payload?.job?.video_url, payload?.job?.output_url, payload?.job?.result?.url, payload?.data?.job?.result_url, payload?.data?.job?.video_url, payload?.data?.job?.result?.url, payload?.task?.result_url, payload?.task?.result?.url];
  return String(candidates.find((item) => typeof item === "string" && item.startsWith("https://")) || "");
}
async function refreshedPosbotUrl(taskId: string, key: string) {
  if (!taskId || !key) return "";
  try {
    const response = await fetch(POSBOT_BASE + "/status/" + encodeURIComponent(taskId), {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) return "";
    const payload = await response.json().catch(() => ({}));
    if (payload?.ok === false || payload?.success === false) return "";
    return posbotOutputUrl(payload);
  } catch {
    return "";
  }
}
function outputUrl(payload: any) {
  const candidates = [
    payload?.output_url, payload?.result_url, payload?.video_url, payload?.download_url, payload?.file_url, payload?.url,
    payload?.data?.output_url, payload?.data?.result_url, payload?.data?.video_url, payload?.data?.download_url, payload?.data?.url,
    payload?.result?.output_url, payload?.result?.result_url, payload?.result?.video_url, payload?.result?.url,
    payload?.data?.result?.output_url, payload?.data?.result?.result_url, payload?.data?.result?.video_url, payload?.data?.result?.url,
    payload?.task?.output_url, payload?.task?.result_url, payload?.task?.video_url, payload?.task?.result?.url,
    payload?.data?.task?.output_url, payload?.data?.task?.result_url, payload?.data?.task?.video_url, payload?.data?.task?.result?.url
  ];
  const value = candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item));
  return value ? String(value) : "";
}
function safePersistenceError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "UnknownError");
  // These labels are internal diagnostics only; never return them in customer-facing APIs.
  const http = /^PROVIDER_HTTP_(\d{3})$/.exec(message);
  if (http) {
    const status = Number(http[1]);
    if (status === 401 || status === 403) return "Sumber video menolak akses; tautan mungkin kedaluwarsa (HTTP " + status + ").";
    if (status === 404 || status === 410) return "Sumber video sudah tidak tersedia (HTTP " + status + ").";
    return "Sumber video gagal diambil (HTTP " + status + ").";
  }
  if (message.startsWith("PROVIDER_CONTENT_TYPE_")) return "Sumber hasil bukan berkas video; tipe konten tidak sesuai.";
  if (message === "PROVIDER_EMPTY_BODY") return "Sumber hasil mengembalikan berkas kosong.";
  if (/provider video download timeout/i.test(message)) return "Pengambilan video dari sumber hasil render mengalami timeout.";
  if (/syln upload timeout/i.test(message)) return "Upload video ke penyimpanan Syln mengalami timeout.";
  if (/timeout|abort/i.test(message)) return "Timeout saat mengambil atau menyimpan berkas video.";
  if (/unsafe|invalid/i.test(message)) return "Alamat sumber video tidak lolos pemeriksaan keamanan.";
  if (/exceeds|limit|large/i.test(message)) return "Ukuran video melebihi batas penyimpanan.";
  if (/storage|upload|syln|s3/i.test(message)) return "Penyimpanan video sementara gagal diakses.";
  if (/video|content|empty/i.test(message)) return "Sumber video kosong atau formatnya tidak valid.";
  return "Penyimpanan video belum berhasil. Sistem akan mencoba kembali.";
}
async function findCanonicalSylnResult(jobId: string) {
  const safeId = String(jobId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeId) return null;
  for (const ext of ["mp4", "webm", "mov"]) {
    const path = "results/" + safeId + "/result." + ext;
    const probe = await readSylnVideo(path, "bytes=0-0");
    const match = /^bytes 0-0\/(\d+)$/.exec(String(probe?.contentRange || ""));
    if (probe && probe.status === 206 && probe.body.byteLength === 1 && match && Number(match[1]) > 0) {
      return { path, contentType: String(probe.contentType || (ext === "webm" ? "video/webm" : ext === "mov" ? "video/quicktime" : "video/mp4")), size: Number(match[1]) };
    }
  }
  return null;
}

function persistenceRetry(options: any, attemptedAt = Date.now(), error?: unknown) {
  const retryCount = Number(options?.persistence_retry_count || 0) + 1;
  const message = error instanceof Error ? error.message : String(error || "");
  const match = /(?:PROVIDER_HTTP_|HTTP\s*)(\d{3})/i.exec(message);
  const sourceStatus = Number((error as any)?.status || match?.[1] || 0);
  const terminal = sourceStatus === 404 || sourceStatus === 410 || ([401, 403].includes(sourceStatus) && retryCount >= 3);
  const retryDelayMs = Math.min(6 * 60 * 60 * 1000, 60_000 * Math.pow(2, Math.min(8, retryCount - 1)));
  const attemptedIso = new Date(attemptedAt).toISOString();
  return { persistence_retry_count: retryCount, persistence_last_attempt_at: attemptedIso, persistence_next_attempt_at: terminal ? null : new Date(attemptedAt + retryDelayMs).toISOString(), result_persistence_pending: !terminal, ...(terminal ? { persistence_terminal: true, persistence_terminal_status: sourceStatus, persistence_terminal_at: attemptedIso, persistence_terminal_reason: "source_unavailable" } : {}) };
}
function safeFailure(payload: any) {
  const raw = String(payload?.error_message || payload?.message || payload?.error || payload?.reason || "").toLowerCase();
  if (/copyright|intellectual property|hak cipta|trademark/.test(raw)) return "Video belum berhasil diproses oleh KAZAMA AI karena materi terindikasi terkait hak cipta.";
  if (/moderation|content.?policy|safety|nsfw|prohibited/.test(raw)) return "Video belum berhasil diproses oleh KAZAMA AI karena materi tidak lolos pemeriksaan konten.";
  return "Video belum berhasil diproses oleh KAZAMA AI. Silakan coba kembali nanti.";
}
async function poll(remoteId: string, key: string) {
  if (!key) throw new Error("SML service unavailable");
  const response = await fetch(API_BASE + "/status/" + encodeURIComponent(remoteId), {
    headers: { Accept: "application/json", "X-SML-Key": key },
    cache: "no-store",
    signal: AbortSignal.timeout(20000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) throw new Error("Status unavailable");
  return payload;
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  try {
    // Keep provider lanes independent: POSBOT, unified transport, and stored-result
    // recovery must continue even when the legacy SML credential is unavailable.
    const key = String(process.env.SML_API_KEY || "").trim();
    const db = dbClient();
    const now = new Date().toISOString();

    // Include legacy task IDs and jobs whose provider output URL was already
    // captured. A persistence retry must not depend on another provider poll.
    const { data: jobs, error } = await db.from("generation_jobs")
      .select("id,user_id,provider_job_id,provider_task_id,request_idempotency_key,status,result_url,model,generation_options,token_reference,reference_files,updated_at,created_at")
      .eq("provider", "kupe_sml")
      .or("generation_options->>transport.is.null,generation_options->>transport.neq.unified")
      .in("status", ["submitted", "processing", "submission_unknown"])
      .or("provider_job_id.not.is.null,provider_task_id.not.is.null,generation_options->>provider_result_url.not.is.null,status.eq.submission_unknown")
      .order("updated_at", { ascending: true })
      .limit(100);
    if (error) throw new Error("Queue unavailable");

    let checked = 0;
    let completed = 0;
    let failed = 0;
    let deferred = 0;
    const candidates = [...(jobs || [])].sort((a: any, b: any) => {
      // Expired-input submissions can be safely closed by the guarded database
      // reconciliation function. Prioritize them so older active jobs cannot
      // starve behind unrelated persistence retries in the first queue page.
      const aExpiredUnknown = a.status === "submission_unknown" && hasExpiredSignedInput(a.generation_options?.request_payload);
      const bExpiredUnknown = b.status === "submission_unknown" && hasExpiredSignedInput(b.generation_options?.request_payload);
      const aHasOutput = Boolean(a.generation_options?.provider_result_url || a.result_url);
      const bHasOutput = Boolean(b.generation_options?.provider_result_url || b.result_url);
      return Number(bExpiredUnknown) - Number(aExpiredUnknown) ||
        Number(bHasOutput) - Number(aHasOutput) ||
        String(a.updated_at || "").localeCompare(String(b.updated_at || ""));
    }).filter((job: any) => {
      const nextAttempt = Date.parse(String(job.generation_options?.persistence_next_attempt_at || ""));
      return job.generation_options?.persistence_terminal !== true && (!Number.isFinite(nextAttempt) || nextAttempt <= Date.now());
    }).slice(0, 3);
    for (const job of candidates) {
      checked++;
      const options = job.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options) ? job.generation_options : {};
      const remoteId = String(job.provider_job_id || job.provider_task_id || "");
      let url = String(options.provider_result_url || "").startsWith("https://") ? String(options.provider_result_url) : "";
      let remote: any = null;
      try {
        // First retry the exact completed output already recorded internally.
        // Only query the provider if no completed result URL has been captured.
        if (!url) {
          let resolvedRemoteId = remoteId;
          if (!resolvedRemoteId && job.status === "submission_unknown") {
            const payload = options.request_payload;
            const idem = String(job.request_idempotency_key || "");
            const createdAt = Date.parse(String(job.created_at || ""));
            const ageMs = Number.isFinite(createdAt) ? Date.now() - createdAt : 0;
            if (ageMs >= 6 * 60 * 60 * 1000 && hasExpiredSignedInput(payload)) {
              const { data: refundedAmount, error: refundError } = await db.rpc("refund_stale_sml_submission", { p_job_id: job.id });
              if (refundError) throw refundError;
              const amount = Math.max(0, Number(refundedAmount || 0));
              if (amount > 0) {
                await db.from("notifications").insert({ user_id: job.user_id, title: "Pengembalian biaya video", message: "Video belum berhasil dikonfirmasi. Biaya Rp" + amount.toLocaleString("id-ID") + " telah dikembalikan ke saldo.", kind: "system" });
                const chatId = Number(options._kazama_telegram_chat_id || 0);
                const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
                if (token && Number.isSafeInteger(chatId) && chatId > 0) {
                  await fetch("https://api.telegram.org/bot" + token + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text: "Video belum berhasil diproses. Biaya Rp" + amount.toLocaleString("id-ID") + " telah dikembalikan ke saldo KAZAMA AI." }), cache: "no-store", signal: AbortSignal.timeout(10000) }).catch(() => undefined);
                }
                failed++;
              }
              continue;
            }
            // A client-supplied Idempotency-Key header is not proof that the
            // provider guarantees deduplication. Do not replay an ambiguous
            // render POST until the provider's idempotency contract is verified.
            // Keep the job intact for admin reconciliation instead.
            if (options.provider_idempotency_confirmed !== true) {
              if (options.submission_recovery_exhausted !== true) {
                const checkedAt = new Date().toISOString();
                await db.from("generation_jobs").update({
                  generation_options: {
                    ...options,
                    submission_recovery_exhausted: true,
                    submission_recovery_exhausted_at: checkedAt,
                    submission_recovery_block_reason: "provider_idempotency_contract_unverified"
                  },
                  updated_at: checkedAt
                }).eq("id", job.id).eq("status", "submission_unknown");
              }
              deferred++;
              continue;
            }
            const recoveryAttempts = Number(options.submission_recovery_attempts || 0);
            if (recoveryAttempts >= 3) {
              if (options.submission_recovery_exhausted !== true) {
                const checkedAt = new Date().toISOString();
                await db.from("generation_jobs").update({ generation_options: { ...options, submission_recovery_exhausted: true, submission_recovery_exhausted_at: checkedAt }, updated_at: checkedAt }).eq("id", job.id).eq("status", "submission_unknown");
              }
              deferred++;
              continue;
            }
            const lastAttempt = Date.parse(String(options.submission_recovery_last_attempt_at || ""));
            if (key && payload && idem && (!Number.isFinite(lastAttempt) || Date.now() - lastAttempt >= 5 * 60 * 1000)) {
              const attemptedAt = new Date().toISOString();
              await db.from("generation_jobs").update({ generation_options: { ...options, submission_recovery_last_attempt_at: attemptedAt, submission_recovery_attempts: Number(options.submission_recovery_attempts || 0) + 1 }, updated_at: attemptedAt }).eq("id", job.id).eq("status", "submission_unknown");
              const response = await fetch(API_BASE + "/render", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", "X-SML-Key": key, "Idempotency-Key": idem }, body: JSON.stringify(payload), cache: "no-store", signal: AbortSignal.timeout(30000) });
              const receipt = await response.json().catch(() => ({}));
              if (response.ok && receipt?.ok !== false) resolvedRemoteId = providerJobId(receipt);
            }
            if (!resolvedRemoteId) { deferred++; continue; }
            const { error: saveRemoteError } = await db.from("generation_jobs").update({ provider_job_id: resolvedRemoteId, provider_task_id: resolvedRemoteId, status: "processing", updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "submission_unknown");
            if (saveRemoteError) throw saveRemoteError;
          }
          if (!resolvedRemoteId) { deferred++; continue; }
          remote = await poll(resolvedRemoteId, key);
          const rawStatus = String(remote?.status || remote?.data?.status || "").toLowerCase();
          const status = rawStatus || "unknown";
          url = outputUrl(remote);
          if (["maintenance", "maintaining", "unavailable", "offline", "paused", "overloaded"].includes(status) ||
              (!DONE.has(status) && !FAILED.has(status) && !["queued", "pending", "submitted", "accepted", "processing", "running", "in_progress", "in-progress"].includes(status))) {
            const checkedAt = new Date().toISOString();
            await db.from("generation_jobs").update({ generation_options: { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: checkedAt, last_provider_status: status }, updated_at: checkedAt }).eq("id", job.id).eq("status", job.status);
            deferred++;
            continue;
          }
          if (FAILED.has(status)) {
            const { data: updated, error: updateError } = await db.from("generation_jobs")
              .update({ status: "failed", error_message: safeFailure(remote), updated_at: new Date().toISOString() })
              .eq("id", job.id).eq("status", job.status).select("user_id,token_reference").maybeSingle();
            if (updateError) throw updateError;
            if (updated?.token_reference) {
              const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: updated.user_id, p_reference_id: updated.token_reference, p_reason: "Pengembalian biaya generate video" });
              if (refundError) console.error("[KAZAMA] Automatic refund needs review", { jobId: job.id, errorCode: refundError.code || "DatabaseError" });
            }
            if (updated) failed++;
            continue;
          }
          if (!DONE.has(status) || !url) {
            const nextOptions = { ...options, provider_health_state: "healthy", provider_health_checked_at: now, persistence_next_attempt_at: null, last_provider_status: status, progress: Math.min(99, Math.max(Number(options.progress || 1), 10)), progress_updated_at: now, progress_source: "provider" };
            await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
            deferred++;
            continue;
          }
        }

        let stored: any;
        try {
          const existingPath = String(options.syln_result_path || "");
          const existingReadable = existingPath ? await verifySylnVideoObject(existingPath) : false;
          stored = existingReadable
            ? { path: existingPath, contentType: options.syln_result_content_type || "video/mp4", size: options.syln_result_size || 0 }
            : await storeRemoteVideoInSyln(String(job.id), url);
        } catch (storageError) {
          const nextOptions = { ...options, provider_result_url: url, persistence_last_error: safePersistenceError(storageError), ...persistenceRetry(options, Date.now(), storageError), progress: 99, progress_source: "provider", provider_completed_at: options.provider_completed_at || now };
          const { error: saveError } = await db.from("generation_jobs").update({ result_url: url, generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
          if (saveError) throw saveError;
          deferred++;
          continue;
        }

        const finishedAt = new Date().toISOString();
        const nextOptions = { ...options, provider_result_url: url, syln_result_path: stored.path, syln_result_content_type: stored.contentType, syln_result_size: stored.size, _kazama_syln_saved_at: finishedAt, _kazama_web_ready_at: finishedAt, result_persistence_pending: false, persistence_last_error: null, progress: 100, progress_source: "provider", provider_completed_at: finishedAt };
        const { data: updated, error: updateError } = await db.from("generation_jobs")
          .update({ status: "succeeded", result_url: url, error_message: null, generation_options: nextOptions, updated_at: finishedAt })
          .eq("id", job.id).eq("status", job.status).select("id").maybeSingle();
        if (updateError) throw updateError;
        if (updated?.id) {
          // Telegram has its own durable retry lane in the dispatcher. A
          // Telegram outage must never roll back a video already saved in Syln.
          await deliverSmlTelegramVideo(db, { ...job, status: "succeeded", result_url: url, generation_options: nextOptions }).catch(() => false);
          completed++;
        }
      } catch (jobError) {
        const nextOptions = { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: new Date().toISOString(), provider_health_error_count: Number(options.provider_health_error_count || 0) + 1, persistence_last_error: safePersistenceError(jobError), ...persistenceRetry(options, Date.now(), jobError) };
        try {
          await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
        } catch {
          // Best-effort diagnostic update; do not interrupt the recovery loop.
        }
        deferred++;
      }
    }
    // POSBOT submissions without a provider task ID cannot be polled. After a
    // short grace period, stop presenting them as active renders and move them
    // to an explicit reconciliation state. Do not refund or resubmit: a late
    // provider callback can still attach the task ID using kazama_job_id.
    const { data: orphanedPosbotJobs, error: orphanedPosbotError } = await db.from("generation_jobs")
      .select("id,user_id,status,generation_options,created_at")
      .eq("provider", "posbot")
      .in("status", ["queued", "pending", "submitted", "processing", "running"])
      .is("provider_job_id", null)
      .is("provider_task_id", null)
      .lt("created_at", new Date(Date.now() - 5 * 60 * 1000).toISOString())
      .order("created_at", { ascending: true })
      .limit(50);
    if (orphanedPosbotError) throw new Error("POSBOT reconciliation queue unavailable");
    for (const job of orphanedPosbotJobs || []) {
      const options = job.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options) ? job.generation_options : {};
      if (options.submission_reconciliation === "awaiting_provider_task_id") continue;
      const checkedAt = new Date().toISOString();
      const { error: reconcileError } = await db.from("generation_jobs")
        .update({
          status: "submission_unknown",
          error_message: null,
          generation_options: {
            ...options,
            submission_reconciliation: "awaiting_provider_task_id",
            submission_reconciliation_checked_at: checkedAt,
            provider_health_state: "needs_reconciliation"
          },
          updated_at: checkedAt
        })
        .eq("id", job.id)
        .eq("user_id", job.user_id)
        .eq("status", job.status)
        .is("provider_job_id", null)
        .is("provider_task_id", null);
      if (reconcileError) throw reconcileError;
      deferred++;
    }

    // Unified Creator jobs share the Creator family but must never be sent to the legacy SML endpoint.
    const { data: unifiedJobs, error: unifiedError } = await db.from("generation_jobs")
      .select("id,user_id,provider_job_id,provider_task_id,request_idempotency_key,status,result_url,model,generation_options,token_reference,reference_files,updated_at,created_at")
      .eq("provider", "kupe_sml")
      .eq("generation_options->>transport", "unified")
      .in("status", ["submitted", "queued", "processing", "submission_unknown"])
      .order("updated_at", { ascending: true }).limit(100);
    if (unifiedError) throw new Error("Unified queue unavailable");
    const dueUnifiedJobs = (unifiedJobs || []).filter((job: any) => {
      const nextAttempt = Date.parse(String(job.generation_options?.persistence_next_attempt_at || ""));
      return job.generation_options?.persistence_terminal !== true && (!Number.isFinite(nextAttempt) || nextAttempt <= Date.now());
    }).slice(0, 3);
    for (const job of dueUnifiedJobs) {
      checked++;
      const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
      try {
        let remoteId = String(job.provider_job_id || job.provider_task_id || "");
        let receipt: any = null;
        if (!remoteId) {
          const requestId = String(options.unified_request_id || "");
          if (!requestId) { deferred++; continue; }
          receipt = await recoverUnifiedVideoReceipt(requestId);
          remoteId = String(receipt?.remote_id || receipt?.task_id || receipt?.data?.remote_id || receipt?.data?.task_id || "");
          const receiptStatus = String(receipt?.receipt_status || receipt?.status || "").toLowerCase();
          if (!remoteId) {
            const billing = String(receipt?.billing_status || receipt?.data?.billing_status || "").toLowerCase();
            if (["rejected", "failed", "error"].includes(receiptStatus) && ["not_charged", "refunded"].includes(billing)) {
              const { data: transitioned, error: transitionError } = await db.from("generation_jobs").update({
                status: "failed", error_message: "Video belum berhasil diproses. Jika saldo terpotong, pengembalian diproses otomatis.",
                generation_options: { ...options, unified_receipt_status: receiptStatus, unified_billing_status: billing }, updated_at: new Date().toISOString()
              }).eq("id", job.id).eq("status", job.status).select("token_reference").maybeSingle();
              if (transitionError) throw transitionError;
              if (transitioned?.token_reference) await db.rpc("refund_rupiah", { p_user_id: job.user_id, p_reference_id: transitioned.token_reference, p_reason: "Pengembalian biaya generate video" });
              failed++;
            } else {
              const retryAt = new Date().toISOString();
              const retryCount = Number(options.persistence_retry_count || 0) + 1;
              const retryDelayMs = Math.min(6 * 60 * 60 * 1000, 60_000 * Math.pow(2, Math.min(8, retryCount - 1)));
              await db.from("generation_jobs").update({
                generation_options: { ...options, persistence_retry_count: retryCount, persistence_last_attempt_at: retryAt, persistence_next_attempt_at: new Date(Date.now() + retryDelayMs).toISOString() },
                updated_at: retryAt
              }).eq("id", job.id).eq("status", job.status);
              deferred++;
            }
            continue;
          }
          await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", generation_options: { ...options, persistence_next_attempt_at: null, unified_receipt_status: receiptStatus }, updated_at: new Date().toISOString() }).eq("id", job.id);
        }
        const response = await getUnifiedVideoTask(remoteId);
        const remote = response?.data?.task || response?.task || response?.data || response;
        const rawStatus = String(remote?.status || remote?.state || "").toLowerCase();
        const status = rawStatus || "unknown";
        if (["maintenance", "maintaining", "unavailable", "offline", "paused", "overloaded"].includes(status) ||
            (!["failed", "error", "cancelled", "canceled", "rejected", "completed", "complete", "done", "success", "succeeded", "finished", "queued", "pending", "submitted", "accepted", "processing", "running", "in_progress", "in-progress"].includes(status))) {
          const checkedAt = new Date().toISOString();
          await db.from("generation_jobs").update({ generation_options: { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: checkedAt, last_provider_status: status }, updated_at: checkedAt }).eq("id", job.id).eq("status", job.status);
          deferred++;
          continue;
        }
        if (["failed", "error", "cancelled", "canceled", "rejected"].includes(status)) {
          const { data: transitioned, error: transitionError } = await db.from("generation_jobs").update({
            status: "failed", error_message: "Video belum berhasil diproses. Jika saldo terpotong, pengembalian diproses otomatis.",
            generation_options: { ...options, unified_task_status: status }, updated_at: new Date().toISOString()
          }).eq("id", job.id).eq("status", job.status).select("token_reference").maybeSingle();
          if (transitionError) throw transitionError;
          if (transitioned?.token_reference) await db.rpc("refund_rupiah", { p_user_id: job.user_id, p_reference_id: transitioned.token_reference, p_reason: "Pengembalian biaya generate video" });
          await cleanupProviderInputFiles(db, job.reference_files);
          failed++;
          continue;
        }
        if (!["completed", "complete", "done", "success", "succeeded", "finished"].includes(status)) {
          await db.from("generation_jobs").update({ status: "processing", generation_options: { ...options, persistence_next_attempt_at: null, unified_task_status: status, progress: Math.min(99, Math.max(Number(options.progress || 1), Number(remote?.progress || 0) || 10)), progress_source: remote?.progress ? "provider" : "estimated", progress_updated_at: now }, updated_at: now }).eq("id", job.id);
          deferred++;
          continue;
        }
        const video = await downloadUnifiedVideo(remoteId);
        const bytes = await readBoundedVideoResponse(video, 300 * 1024 * 1024);
        const contentType = String(video.headers.get("content-type") || "video/mp4").split(";")[0];
        if (!contentType.toLowerCase().startsWith("video/") && contentType.toLowerCase() !== "application/octet-stream") throw new Error("VIDEO_CONTENT_TYPE_INVALID");
        const existingPath = String(options.syln_result_path || "");
        const existingReadable = existingPath ? await verifySylnVideoObject(existingPath) : false;
        const saved = existingReadable ? { path: existingPath, contentType: options.syln_result_content_type || contentType, size: options.syln_result_size || bytes.byteLength } : await storeSylnVideo(job.id, bytes, contentType);
        const finishedAt = new Date().toISOString();
        const nextOptions = { ...options, syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size, _kazama_syln_saved_at: finishedAt, _kazama_web_ready_at: finishedAt, result_persistence_pending: false, persistence_next_attempt_at: null, progress: 100, progress_source: "provider", provider_completed_at: finishedAt, unified_task_status: status };
        const resultUrl = "https://kazamaai.my.id/api/creator/result?id=" + encodeURIComponent(job.id);
        const { data: updated, error: updateError } = await db.from("generation_jobs").update({ status: "succeeded", result_url: resultUrl, error_message: null, generation_options: nextOptions, updated_at: finishedAt }).eq("id", job.id).eq("status", job.status).select("id").maybeSingle();
        if (updateError) throw updateError;
        if (updated?.id) {
          await deliverSmlTelegramVideo(db, { ...job, status: "succeeded", result_url: resultUrl, generation_options: nextOptions }).catch(() => false);
          await cleanupProviderInputFiles(db, job.reference_files);
          completed++;
        }
      } catch (unifiedJobError) {
        const retryAt = new Date().toISOString();
        const retryOptions = {
          ...options,
          provider_health_state: "temporarily_unavailable",
          provider_health_checked_at: retryAt,
          provider_health_error_count: Number(options.provider_health_error_count || 0) + 1,
          persistence_last_error: safePersistenceError(unifiedJobError),
          ...persistenceRetry(options, Date.now(), unifiedJobError)
        };
        const { error: retrySaveError } = await db.from("generation_jobs")
          .update({ generation_options: retryOptions, updated_at: retryAt })
          .eq("id", job.id).eq("status", job.status);
        console.error("[KAZAMA] Unified monitor deferred", {
          jobId: job.id,
          errorName: unifiedJobError instanceof Error ? unifiedJobError.name : "UnknownError",
          reason: safePersistenceError(unifiedJobError),
          retryMarkerSaved: !retrySaveError
        });
        deferred++;
      }
    }
    // POSBOT jobs are monitored in the same durable background lane. The
    // provider task ID must already exist; ambiguous submissions are never
    // blindly replayed because POSBOT idempotency semantics are not assumed.
    const { data: posbotJobs, error: posbotError } = await db.from("generation_jobs")
      .select("id,user_id,provider_job_id,provider_task_id,request_idempotency_key,token_reference,status,result_url,model,generation_options,reference_files,updated_at,created_at")
      .eq("provider", "posbot")
      .in("status", ["submitted", "queued", "processing"])
      .or("provider_job_id.not.is.null,provider_task_id.not.is.null,generation_options->>provider_result_url.not.is.null")
      .order("updated_at", { ascending: true }).limit(100);
    if (posbotError) throw new Error("POSBOT queue unavailable");
    const posbotKey = String(process.env.POSBOT_API_KEY || "").trim();
    const duePosbotJobs = (posbotJobs || []).filter((job: any) => {
      const nextAttempt = Date.parse(String(job.generation_options?.persistence_next_attempt_at || ""));
      return job.generation_options?.persistence_terminal !== true && (!Number.isFinite(nextAttempt) || nextAttempt <= Date.now());
    }).slice(0, 3);
    for (const job of duePosbotJobs) {
      checked++;
      const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
      const taskId = String(job.provider_job_id || job.provider_task_id || "");
      let url = String(options.provider_result_url || "").startsWith("https://") ? String(options.provider_result_url) : "";
      try {
        if (!url) {
          if (!taskId || !posbotKey) { deferred++; continue; }
          const response = await fetch(POSBOT_BASE + "/status/" + encodeURIComponent(taskId), {
            headers: { Authorization: "Bearer " + posbotKey, Accept: "application/json" },
            cache: "no-store", signal: AbortSignal.timeout(20000)
          });
          const remote = await response.json().catch(() => ({}));
          if (!response.ok || remote?.ok === false || remote?.success === false) {
            const retryOptions = { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: now, provider_health_error_count: Number(options.provider_health_error_count || 0) + 1, persistence_last_error: "Status layanan belum dapat diperiksa.", ...persistenceRetry(options) };
            await db.from("generation_jobs").update({ generation_options: retryOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
            deferred++; continue;
          }
          const rawStatus = String(remote?.status || remote?.data?.status || remote?.job?.status || remote?.data?.job?.status || remote?.task?.status || "").toLowerCase();
          const status = rawStatus || "unknown";
          url = posbotOutputUrl(remote);
          if (["maintenance", "maintaining", "unavailable", "offline", "paused", "overloaded"].includes(status) ||
              (!["completed", "complete", "done", "success", "succeeded", "finished", "failed", "error", "cancelled", "canceled", "rejected", "blocked", "queued", "pending", "submitted", "accepted", "processing", "running", "in_progress", "in-progress"].includes(status))) {
            const checkedAt = new Date().toISOString();
            await db.from("generation_jobs").update({ generation_options: { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: checkedAt, last_provider_status: status }, updated_at: checkedAt }).eq("id", job.id).eq("status", job.status);
            deferred++;
            continue;
          }
          if (["failed", "error", "cancelled", "canceled", "rejected", "blocked"].includes(status)) {
            const { data: transitioned, error: transitionError } = await db.from("generation_jobs")
              .update({ status: "failed", error_message: "Video belum berhasil diproses. Jika saldo terpotong, pengembalian diproses otomatis.", generation_options: { ...options, last_provider_status: status, progress: 99 }, updated_at: new Date().toISOString() })
              .eq("id", job.id).eq("status", job.status).select("user_id,token_reference,request_idempotency_key").maybeSingle();
            if (transitionError) throw transitionError;
            if (transitioned) {
              const reference = String(transitioned.token_reference || (transitioned.request_idempotency_key ? "posbot-" + transitioned.user_id + "-" + transitioned.request_idempotency_key : ""));
              if (reference) {
                const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: transitioned.user_id, p_reference_id: reference, p_reason: "Pengembalian biaya generate video" });
                if (refundError) console.error("[KAZAMA] POSBOT automatic refund needs review", { jobId: job.id, errorCode: refundError.code || "DatabaseError" });
                else await db.from("generation_jobs").update({ token_reference: reference, wallet_settled_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", transitioned.user_id);
              }
              await cleanupProviderInputFiles(db, job.reference_files);
              failed++;
            }
            continue;
          }
          if (!["completed", "complete", "done", "success", "succeeded", "finished"].includes(status) || !url) {
            await db.from("generation_jobs").update({ status: "processing", generation_options: { ...options, provider_health_state: "healthy", provider_health_checked_at: now, last_provider_status: status, progress: Math.min(99, Math.max(Number(options.progress || 10), Number(remote?.progress || remote?.progress_percent || 0) || 10)), progress_source: "provider", progress_updated_at: now }, updated_at: now }).eq("id", job.id).eq("status", job.status);
            deferred++;
            continue;
          }
        }
        let saved: any;
        try {
          const existingPath = String(options.syln_result_path || "");
          const existingReadable = existingPath ? await verifySylnVideoObject(existingPath) : false;
          saved = existingReadable
            ? { path: existingPath, contentType: options.syln_result_content_type || "video/mp4", size: options.syln_result_size || 0 }
            : await storeRemoteVideoInSyln(String(job.id), url);
        } catch (storageError) {
          const nextOptions = { ...options, provider_result_url: url, persistence_last_error: safePersistenceError(storageError), ...persistenceRetry(options, Date.now(), storageError), progress: 99, progress_source: "provider" };
          const { error: saveError } = await db.from("generation_jobs").update({ status: nextOptions.persistence_terminal === true ? "succeeded" : "processing", result_url: nextOptions.persistence_terminal === true ? url : null, generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
          if (saveError) throw saveError;
          deferred++;
          continue;
        }
        const finishedAt = new Date().toISOString();
        const nextOptions = { ...options, provider_result_url: url, syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size, _kazama_syln_saved_at: finishedAt, _kazama_web_ready_at: finishedAt, result_persistence_pending: false, persistence_last_error: null, progress: 100, progress_source: "provider", provider_completed_at: finishedAt };
        const resultUrl = "https://kazamaai.my.id/api/video/result?id=" + encodeURIComponent(job.id);
        const { data: updated, error: updateError } = await db.from("generation_jobs").update({ status: "succeeded", result_url: resultUrl, error_message: null, generation_options: nextOptions, updated_at: finishedAt }).eq("id", job.id).eq("status", job.status).select("id").maybeSingle();
        if (updateError) throw updateError;
        if (updated?.id) {
          await deliverTelegramVideo(db, { ...job, status: "succeeded", result_url: url, generation_options: nextOptions }, url).catch(() => false);
          await cleanupProviderInputFiles(db, job.reference_files);
          completed++;
        }
      } catch (posbotJobError) {
        const nextOptions = { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: new Date().toISOString(), provider_health_error_count: Number(options.provider_health_error_count || 0) + 1, persistence_last_error: safePersistenceError(posbotJobError), ...persistenceRetry(options, Date.now(), posbotJobError) };
        try { await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status); } catch { /* best-effort diagnostic update */ }
        console.error("[KAZAMA] POSBOT background monitor deferred", {
          jobId: job.id,
          errorName: posbotJobError instanceof Error ? posbotJobError.name : "UnknownError",
          reason: safePersistenceError(posbotJobError)
        });
        deferred++;
      }
    }

    // Recover completed legacy jobs whose provider output was captured but whose
    // canonical Syln object was never confirmed. Process one per scheduler cycle
    // to bound runtime and avoid re-polling or re-submitting paid generations.
    const { data: persistenceJobs, error: persistenceQueryError } = await db.from("generation_jobs")
      .select("id,user_id,provider,provider_job_id,provider_task_id,status,result_url,model,source,reference_files,generation_options")
      .in("provider", ["kupe_sml", "posbot"])
      .eq("status", "succeeded")
      .is("generation_options->>syln_result_path", null)
      .or("generation_options->>provider_result_url.not.is.null,result_url.not.is.null")
      .order("updated_at", { ascending: true })
      .limit(100);
    if (persistenceQueryError) throw new Error("Syln recovery queue unavailable");
    // Expired upstream links must not be hammered every minute. Keep retrying
    // with bounded exponential backoff while allowing newer recoverable jobs
    // to move through the queue.
    const recoveryNow = Date.now();
    const recoveryJob = (persistenceJobs || []).find((candidate: any) => {
      const options = candidate.generation_options || {};
      if (options.persistence_terminal === true) {
        // Older terminal jobs may have been marked "canonical_object_not_found"
        // before provider refresh was attempted. Revisit those once under the
        // refreshed-provider recovery path instead of waiting a full day.
        if (options.syln_canonical_probe_error === "canonical_object_not_found") return true;
        const lastProbe = Date.parse(String(options.syln_canonical_probe_at || ""));
        return !Number.isFinite(lastProbe) || lastProbe <= recoveryNow - 24 * 60 * 60 * 1000;
      }
      const nextAttempt = Date.parse(String(options.persistence_next_attempt_at || ""));
      return !Number.isFinite(nextAttempt) || nextAttempt <= recoveryNow;
    });
    recovery: {
    if (recoveryJob) {
      checked++;
      const recoveryOptions = recoveryJob.generation_options && typeof recoveryJob.generation_options === "object" && !Array.isArray(recoveryJob.generation_options)
        ? recoveryJob.generation_options : {};
      let sourceUrl = String(recoveryOptions.provider_result_url || recoveryJob.result_url || "");
      let refreshedProviderUrl = false;
      try {
        // First check the deterministic Syln key. This recovers objects that
        // were uploaded successfully before a database pointer write failed,
        // even when the original provider URL has since expired.
        let existingSyln: any = null;
        try {
          existingSyln = await findCanonicalSylnResult(String(recoveryJob.id));
        } catch {
          const probedAt = new Date().toISOString();
          await db.from("generation_jobs").update({
            generation_options: { ...recoveryOptions, syln_canonical_probe_at: probedAt, syln_canonical_probe_error: "syln_read_unavailable" },
            updated_at: probedAt
          }).eq("id", recoveryJob.id).eq("status", "succeeded").is("generation_options->>syln_result_path", null);
          deferred++;
          break recovery;
        }
        // If the canonical Syln object already exists, do not depend on the
        // provider URL at all. Otherwise refresh signed/temporary provider URLs.
        if (!existingSyln && recoveryJob.provider === "kupe_sml") {
          const remoteId = String(recoveryJob.provider_job_id || recoveryJob.provider_task_id || "");
          if (remoteId && key) {
            try {
              const refreshed = outputUrl(await poll(remoteId, key));
              if (refreshed && refreshed !== sourceUrl) { sourceUrl = refreshed; refreshedProviderUrl = true; }
            } catch {
              // Keep the last captured URL as a fallback when status refresh is unavailable.
            }
          }
        } else if (!existingSyln && recoveryJob.provider === "posbot") {
          const remoteId = String(recoveryJob.provider_job_id || recoveryJob.provider_task_id || "");
          const refreshed = await refreshedPosbotUrl(remoteId, String(process.env.POSBOT_API_KEY || "").trim());
          if (refreshed && refreshed !== sourceUrl) { sourceUrl = refreshed; refreshedProviderUrl = true; }
        } else if (!existingSyln && (recoveryJob.provider === "universeai" || recoveryJob.provider === "seedanceoflegends")) {
          const parsed = new URL(sourceUrl);
          const host = parsed.hostname.toLowerCase();
          const allowed = parsed.protocol === "https:" && !parsed.username && !parsed.password && (
            (recoveryJob.provider === "universeai" && (
              (host === "b2.universeai.id" && /^\/videos\/result_[a-f0-9-]+\.mp4$/i.test(parsed.pathname)) ||
              (host === "api.universeai.id" && /^\/v1\/tasks\/[a-f0-9-]+\/output$/i.test(parsed.pathname))
            )) ||
            (recoveryJob.provider === "seedanceoflegends" && host === "seedanceoflegends.com" && /^\/mxout\/[a-f0-9]{32}\.mp4$/i.test(parsed.pathname))
          );
          if (!allowed) throw new Error("LEGACY_RESULT_SOURCE_NOT_ALLOWED");
        }
        if (!existingSyln && recoveryOptions.persistence_terminal === true) {
          if (!refreshedProviderUrl) {
            const probedAt = new Date().toISOString();
            await db.from("generation_jobs").update({
              generation_options: { ...recoveryOptions, syln_canonical_probe_at: probedAt, syln_canonical_probe_error: "provider_refresh_unavailable" },
              updated_at: probedAt
            }).eq("id", recoveryJob.id).eq("status", "succeeded").is("generation_options->>syln_result_path", null);
            deferred++;
            break recovery;
          }
          // If a fresh provider URL also fails, retry its refresh only after
          // the 24-hour terminal probe interval rather than hammering it.
          recoveryOptions.syln_canonical_probe_at = new Date().toISOString();
          recoveryOptions.syln_canonical_probe_error = "refreshed_provider_url";
        }
        if (!existingSyln && !sourceUrl) throw new Error("PROVIDER_RESULT_URL_UNAVAILABLE");
        const saved = existingSyln || await storeRemoteVideoInSyln(String(recoveryJob.id), sourceUrl);
        const savedAt = new Date().toISOString();
        const nextOptions = {
          ...recoveryOptions,
          ...(sourceUrl ? { provider_result_url: sourceUrl } : {}),
          syln_result_path: saved.path,
          syln_result_content_type: saved.contentType,
          syln_result_size: saved.size,
          _kazama_syln_saved_at: savedAt,
          _kazama_web_ready_at: savedAt,
          result_persistence_pending: false,
          persistence_last_error: null,
          persistence_next_attempt_at: null
        };
        const resultUrl = recoveryJob.provider === "kupe_sml"
          ? "https://kazamaai.my.id/api/creator/result?id=" + encodeURIComponent(recoveryJob.id)
          : "https://kazamaai.my.id/api/video/result?id=" + encodeURIComponent(recoveryJob.id);
        const { data: persisted, error: persistError } = await db.from("generation_jobs")
          .update({ generation_options: nextOptions, result_url: resultUrl, updated_at: savedAt })
          .eq("id", recoveryJob.id)
          .eq("status", "succeeded")
          .is("generation_options->>syln_result_path", null)
          .select("id")
          .maybeSingle();
        if (persistError) throw persistError;
        if (persisted?.id) {
          if (recoveryJob.provider === "kupe_sml") {
            await deliverSmlTelegramVideo(db, { ...recoveryJob, result_url: resultUrl, generation_options: nextOptions }).catch(() => false);
          } else {
            await deliverTelegramVideo(db, { ...recoveryJob, result_url: resultUrl, generation_options: nextOptions }, resultUrl).catch(() => false);
          }
          await cleanupProviderInputFiles(db, recoveryJob.reference_files);
          completed++;
        }
      } catch (recoveryError) {
        const attemptedAt = Date.now();
        const retryOptions = {
          ...recoveryOptions,
          persistence_last_error: safePersistenceError(recoveryError),
          ...persistenceRetry(recoveryOptions, attemptedAt, recoveryError)
        };
        await db.from("generation_jobs")
          .update({ generation_options: retryOptions, updated_at: new Date().toISOString() })
          .eq("id", recoveryJob.id)
          .eq("status", "succeeded")
          .is("generation_options->>syln_result_path", null)
          .then(({ error: retryUpdateError }: any) => {
            if (retryUpdateError) console.error("[KAZAMA] Syln recovery retry marker deferred", { jobId: recoveryJob.id });
          });
        console.error("[KAZAMA] Syln result recovery deferred", {
          jobId: recoveryJob.id,
          errorName: recoveryError instanceof Error ? recoveryError.name : "UnknownError",
          reason: safePersistenceError(recoveryError)
        });
        deferred++;
      }
    }
    }

    return NextResponse.json({ ok: true, checked, completed, failed, deferred, checked_at: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Pemantauan pekerjaan belum dapat dijalankan." }, { status: 503 });
  }
}
