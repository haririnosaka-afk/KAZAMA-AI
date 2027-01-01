import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { fetchWithRetry, extractProviderResultUrl, normalizeProviderStatus } from "@/lib/universal-provider-engine";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";
import { createSmlVideoShareToken } from "@/lib/sml-video-share-token";
import { createVideoShareToken } from "@/lib/video-share-token";
import { verifySylnVideoObject } from "@/lib/video-result-storage";

const PROVIDER_BASE = "https://api.posbot.web.id/api/v1";
const SML_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
function extractSmlResultUrl(value: any): string {
  const candidates = [value?.output_url, value?.data?.output_url, value?.result?.output_url, value?.data?.result?.output_url];
  return String(candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item)) || "");
}
async function fetchSmlStatus(taskId: string) {
  const key = String(process.env.SML_API_KEY || "").trim();
  if (!key) throw new Error("Status credentials unavailable");
  const response = await fetchWithRetry(SML_BASE + "/status/" + encodeURIComponent(taskId), {
    headers: { Accept: "application/json", "X-SML-Key": key }, cache: "no-store"
  }, { attempts: 2, timeoutMs: 20000, baseDelayMs: 1000 });
  if (!response.ok) throw new Error("Status check unavailable");
  return response.json();
}
async function replaySmlSubmission(job: any) {
  const key = String(process.env.SML_API_KEY || "").trim();
  const options = job.generation_options || {};
  const payload = options.request_payload;
  const idempotency = String(job.request_idempotency_key || "").trim();
  if (!key || !payload || !idempotency) return null;
  const response = await fetchWithRetry(SML_BASE + "/render", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-SML-Key": key, "Idempotency-Key": idempotency },
    body: JSON.stringify(payload), cache: "no-store"
  }, { attempts: 2, timeoutMs: 25000, baseDelayMs: 1200 });
  if (!response.ok) throw new Error("Submission reconciliation unavailable");
  return response.json();
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Storage unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function ensureResultStoredInSyln(db: any, job: any, provider: "posbot" | "kupe_sml") {
  const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
  if (options.syln_result_path && await verifySylnVideoObject(String(options.syln_result_path))) return true;
  const access = provider === "posbot"
    ? createVideoShareToken(String(job.id), String(job.user_id))
    : createSmlVideoShareToken(String(job.id), String(job.user_id));
  const route = "/api/studio/result";
  const resultUrl = "https://kazamaai.my.id" + route + "?id=" + encodeURIComponent(String(job.id)) + "&access=" + encodeURIComponent(access);
  // The authenticated result proxy downloads and stores the complete video in
  // Syln before returning this tiny byte range. This keeps result persistence
  // independent of whether the customer opens the result page.
  const response = await fetch(resultUrl, {
    headers: { Range: "bytes=0-0" },
    cache: "no-store",
    signal: AbortSignal.timeout(240000)
  });
  if (response.status !== 206) {
    const sourceStatus = Number(response.headers.get("x-kazama-source-status") || 0);
    await response.body?.cancel().catch(() => undefined);
    const failure: any = new Error("Syln result persistence is not confirmed");
    if (sourceStatus) failure.status = sourceStatus;
    throw failure;
  }
  await response.body?.cancel().catch(() => undefined);
  const { data: latest, error } = await db.from("generation_jobs")
    .select("generation_options").eq("id", job.id).eq("user_id", job.user_id).eq("provider", provider).maybeSingle();
  if (error) throw error;
  const latestOptions = latest?.generation_options && typeof latest.generation_options === "object" ? latest.generation_options : {};
  if (!latestOptions.syln_result_path || !(await verifySylnVideoObject(String(latestOptions.syln_result_path)))) throw new Error("Syln result pointer is missing or unreadable");
  return true;
}

async function updateSmlTelegramProgress(job: any, message: string) {
  const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
  const chatId = Number(options._kazama_telegram_chat_id || 0);
  const messageId = Number(options._kazama_telegram_progress_message_id || 0);
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
  if (!token || !Number.isSafeInteger(chatId) || chatId <= 0 || !Number.isSafeInteger(messageId) || messageId <= 0) return false;
  const response = await fetch("https://api.telegram.org/bot" + token + "/editMessageText", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, message_id: messageId, text: message, disable_web_page_preview: true }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok && !/message is not modified/i.test(String(payload.description || ""))) {
    throw new Error("Telegram progress update failed");
  }
  return true;
}

async function deliverSmlTelegramResultLink(db: any, job: any) {
  await ensureResultStoredInSyln(db, job, "kupe_sml");
  if (String(job.source || "") !== "telegram") return false;
  const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
  if (options._kazama_telegram_result_link_sent_at) return true;

  const [{ data: linked }, { data: native }] = await Promise.all([
    db.from("telegram_account_links").select("telegram_user_id").eq("user_id", job.user_id).maybeSingle(),
    db.from("telegram_native_accounts").select("telegram_user_id").eq("user_id", job.user_id).maybeSingle()
  ]);
  const chatId = Number(options._kazama_telegram_chat_id || linked?.telegram_user_id || native?.telegram_user_id || 0);
  if (!Number.isSafeInteger(chatId) || chatId <= 0) return false;

  const access = createSmlVideoShareToken(String(job.id), String(job.user_id));
  const resultUrl = "https://kazamaai.my.id/api/creator/result?id=" + encodeURIComponent(String(job.id)) + "&access=" + encodeURIComponent(access);
  const { data: latest, error: latestError } = await db.from("generation_jobs")
    .select("generation_options").eq("id", job.id).eq("user_id", job.user_id).eq("provider", "kupe_sml").maybeSingle();
  if (latestError) throw latestError;
  const latestOptions = latest?.generation_options && typeof latest.generation_options === "object" ? latest.generation_options : {};
  if (latestOptions._kazama_telegram_result_link_sent_at) {
    await updateSmlTelegramProgress(job, "✅ " + String(job.model || "KAZAMA AI") + " · 100%\\nVideo selesai. Link hasil KAZAMA sudah dikirim.");
    return true;
  }

  const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
  if (!token) throw new Error("Telegram delivery is unavailable");
  const sent = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: "✅ Video kamu sudah selesai dibuat. Hasilnya sudah tersimpan dan bisa diputar atau diunduh melalui KAZAMA AI.",
      disable_web_page_preview: false,
      reply_markup: { inline_keyboard: [[{ text: "▶ PUTAR VIDEO", url: resultUrl }], [{ text: "⬇ UNDUH VIDEO", url: resultUrl + "&download=1" }]] }
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  const payload = await sent.json().catch(() => ({}));
  if (!sent.ok || !payload.ok) throw new Error("Telegram result link delivery failed");

  const nextOptions = { ...latestOptions, _kazama_telegram_result_link_sent_at: new Date().toISOString() };
  const { error: markerError } = await db.from("generation_jobs").update({ generation_options: nextOptions })
    .eq("id", job.id).eq("user_id", job.user_id).eq("provider", "kupe_sml");
  if (markerError) throw markerError;
  await updateSmlTelegramProgress(job, "✅ " + String(job.model || "KAZAMA AI") + " · 100%\\nVideo selesai. Link hasil KAZAMA sudah dikirim.");
  return true;
}

async function fetchProviderResult(taskId: string) {
  const key = String(process.env.POSBOT_API_KEY || "").trim();
  if (!key) throw new Error("Provider unavailable");
  for (const path of ["/status/" + encodeURIComponent(taskId)]) {
    const response = await fetchWithRetry(PROVIDER_BASE + path, {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      cache: "no-store"
    }, { attempts: 3, timeoutMs: 20000, baseDelayMs: 1000 });
    if (response.status === 404 || response.status === 405) continue;
    if (!response.ok) throw new Error("Provider status unavailable");
    return response.json();
  }
  throw new Error("Provider task unavailable");
}

export async function POST(req: NextRequest) {
  const expected = String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET || process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const supplied = String(req.headers.get("x-kazama-monitor-secret") || "");
  if (!expected || supplied !== expected) return NextResponse.json({ ok: false }, { status: 401 });

  const db = dbAdmin();
  const { data: jobs, error } = await db.from("generation_jobs")
    .select("id,user_id,provider_job_id,model,status,result_url,result_storage_path,reference_files,generation_options,created_at")
    .eq("provider", "posbot").in("status", ["succeeded", "failed", "submission_unknown"])
    .order("updated_at", { ascending: true }).limit(200);
  if (error) return NextResponse.json({ ok: false }, { status: 500 });

  let checked = 0, retried = 0, recovered = 0, removedLegacy = 0, sylnStorageAttempts = 0, telegramDeliveryAttempts = 0;
  const now = Date.now();

  for (const job of jobs || []) {
    let options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
    if (options.persistence_terminal === true && !job.result_storage_path && !options.result_storage_path) continue;

    if (job.status === "submission_unknown") {
      const createdAt = Date.parse(String(job.created_at || ""));
      if (Number.isFinite(createdAt) && now - createdAt >= 24 * 60 * 60 * 1000 && !options._kazama_input_cleanup_expired_at) {
        await cleanupProviderInputFiles(db, job.reference_files);
        options = { ...options, _kazama_input_cleanup_expired_at: new Date().toISOString() };
        await db.from("generation_jobs").update({ generation_options: options, updated_at: new Date().toISOString() }).eq("id", job.id);
      } else {
        await db.from("generation_jobs").update({ updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "submission_unknown");
      }
      continue;
    }

    if (job.status === "failed" && !job.provider_job_id) {
      await cleanupProviderInputFiles(db, job.reference_files);
      await db.from("generation_jobs").update({ updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "failed");
      continue;
    }

    // Failed jobs are terminal: a refund may already have been issued. Never revive them from a late provider response.
    if (job.status === "failed") {
      await cleanupProviderInputFiles(db, job.reference_files);
      continue;
    }

    if (job.status !== "succeeded" || (!job.result_url && !job.result_storage_path && !options.result_storage_path)) continue;
    let sylnReady = false;
    if (options.syln_result_path) {
      try { sylnReady = await verifySylnVideoObject(String(options.syln_result_path)); } catch { sylnReady = false; }
    }
    if (!sylnReady && sylnStorageAttempts < 1) {
      sylnStorageAttempts++;
      try {
        await ensureResultStoredInSyln(db, job, "posbot");
        const { data: latestResult } = await db.from("generation_jobs").select("generation_options")
          .eq("id", job.id).eq("user_id", job.user_id).eq("provider", "posbot").maybeSingle();
        if (latestResult?.generation_options && typeof latestResult.generation_options === "object") {
          job.generation_options = latestResult.generation_options;
          options = latestResult.generation_options;
        }
        sylnReady = true;
      } catch (storageError) {
        const retryCount = Number(options.persistence_retry_count || 0) + 1;
        const sourceStatus = Number((storageError as any)?.status || 0);
        const terminal = sourceStatus === 404 || sourceStatus === 410 || ([401, 403].includes(sourceStatus) && retryCount >= 3);
        const attemptedAt = new Date().toISOString();
        const retryDelayMs = Math.min(6 * 60 * 60 * 1000, 60_000 * Math.pow(2, Math.min(8, retryCount - 1)));
        const nextOptions = { ...options, persistence_retry_count: retryCount, persistence_last_attempt_at: attemptedAt, persistence_next_attempt_at: terminal ? null : new Date(Date.now() + retryDelayMs).toISOString(), result_persistence_pending: !terminal, persistence_last_error: terminal ? "Sumber video sudah tidak tersedia." : "Penyimpanan video belum berhasil.", ...(terminal ? { persistence_terminal: true, persistence_terminal_status: sourceStatus, persistence_terminal_at: attemptedAt, persistence_terminal_reason: "source_unavailable" } : {}) };
        await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: attemptedAt }).eq("id", job.id).eq("status", "succeeded");
        console.error("[KAZAMA] PosBot result persistence deferred", { jobId: job.id, errorName: storageError instanceof Error ? storageError.name : "UnknownError", sourceStatus, terminal });
      }
    }
    await cleanupProviderInputFiles(db, job.reference_files);
    if (!sylnReady) continue;

    // New jobs use the provider's URL directly; no result video is stored in Supabase.
    const legacyPath = String(job.result_storage_path || options.result_storage_path || "");
    if (!legacyPath) {
      if (options._kazama_telegram_video_sent_at || options._kazama_telegram_large_link_sent_at) {
        await db.from("generation_jobs").update({ updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "succeeded");
      } else if (telegramDeliveryAttempts < 5) {
        telegramDeliveryAttempts++;
        if (await deliverTelegramVideo(db, job, String(job.result_url))) retried++;
        await db.from("generation_jobs").update({ updated_at: new Date().toISOString() }).eq("id", job.id).eq("status", "succeeded");
      }
      continue;
    }

    // Preserve cleanup behavior for older jobs that already have a stored result video.
    if (options._kazama_video_storage_state === "permanent") continue;
    if (!options._kazama_telegram_video_sent_at) {
      if (await deliverTelegramVideo(db, job, String(job.result_url))) retried++;
    }
    const { data: latest } = await db.from("generation_jobs").select("generation_options").eq("id", job.id).maybeSingle();
    const latestOptions = latest?.generation_options && typeof latest.generation_options === "object" ? latest.generation_options : options;
    if (latestOptions._kazama_video_storage_state === "permanent") continue;
    const savedAt = Date.parse(String(latestOptions._kazama_video_temp_saved_at || ""));
    if (Number.isFinite(savedAt) && now - savedAt >= 10 * 60 * 1000 && !latestOptions._kazama_telegram_video_sent_at) {
      const { error: removeError } = await db.storage.from("universeai-results").remove([legacyPath]);
      if (!removeError) {
        await db.from("generation_jobs").update({
          result_url: null,
          error_message: "Video tidak berhasil dikirim dalam batas penyimpanan sementara. Silakan hubungi admin.",
          generation_options: { ...latestOptions, result_storage_path: null, _kazama_video_storage_state: "expired", _kazama_video_expired_at: new Date().toISOString() }
        }).eq("id", job.id);
        removedLegacy++;
      }
    }
  }


  // SML jobs are polled server-side by this existing scheduled cleanup task.
  // This keeps website-originated generations moving even after the browser closes.
  let smlChecked = 0, smlRecovered = 0, smlFailed = 0;
  const { data: smlJobs, error: smlQueryError } = await db.from("generation_jobs")
    .select("id,user_id,source,provider_job_id,provider_task_id,status,model,result_url,reference_files,generation_options,request_idempotency_key,token_reference,created_at")
    .eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing", "submission_unknown", "succeeded"])
    .order("updated_at", { ascending: true }).limit(3);
  if (smlQueryError) {
    console.error("[KAZAMA] Background video monitor could not load jobs");
  } else {
    let smlSylnStorageAttempts = 0;
    for (const job of smlJobs || []) {
      try {
        let remoteId = String(job.provider_job_id || job.provider_task_id || "");
        let options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
        if (job.status === "succeeded" && job.result_url) {
          if (!options.syln_result_path && smlSylnStorageAttempts >= 1) continue;
          if (!options.syln_result_path) smlSylnStorageAttempts++;
          try {
            await deliverSmlTelegramResultLink(db, job);
          } finally {
            await db.from("generation_jobs").update({ updated_at: new Date().toISOString() })
              .eq("id", job.id).eq("provider", "kupe_sml").eq("status", "succeeded");
          }
          continue;
        }
        if (!remoteId && job.status === "submission_unknown") {
          const replay = await replaySmlSubmission(job);
          remoteId = String(replay?.job_id || replay?.data?.job_id || replay?.job?.job_id || "");
          if (remoteId) {
            const { error: replaySaveError } = await db.from("generation_jobs")
              .update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", updated_at: new Date().toISOString() })
              .eq("id", job.id).eq("provider", "kupe_sml").eq("status", "submission_unknown");
            if (replaySaveError) throw replaySaveError;
          }
        }
        if (!remoteId) {
          await db.from("generation_jobs").update({ updated_at: new Date().toISOString() })
            .eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing", "submission_unknown"]);
          continue;
        }
        const remote = await fetchSmlStatus(remoteId);
        smlChecked++;
        const state = String(remote?.status || remote?.data?.status || remote?.job?.status || "").toLowerCase();
        const resultUrl = extractSmlResultUrl(remote);
        if (["done", "completed", "complete", "success", "succeeded", "finished"].includes(state) && resultUrl) {
          const nowIso = new Date().toISOString();
          const nextOptions = { ...options, provider_result_url: resultUrl, progress: 100, progress_source: "provider", provider_completed_at: nowIso, last_provider_status: state };
          const { error: saveError } = await db.from("generation_jobs").update({
            status: "succeeded", result_url: resultUrl, error_message: null, generation_options: nextOptions, updated_at: nowIso
          }).eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing", "submission_unknown"]);
          if (saveError) throw saveError;
          const completedJob = { ...job, status: "succeeded", result_url: resultUrl, generation_options: nextOptions };
          if (options.syln_result_path || smlSylnStorageAttempts < 1) {
            if (!options.syln_result_path) smlSylnStorageAttempts++;
            try {
              await deliverSmlTelegramResultLink(db, completedJob);
            } catch (deliveryError) {
              console.error("[KAZAMA] SML result persistence or Telegram delivery deferred", {
                jobId: job.id,
                errorName: deliveryError instanceof Error ? deliveryError.name : "UnknownError"
              });
            }
          }
          await cleanupProviderInputFiles(db, job.reference_files);
          smlRecovered++;
        } else if (["failed", "error", "cancelled", "canceled", "rejected"].includes(state)) {
          const nowIso = new Date().toISOString();
          const { data: transition, error: transitionError } = await db.from("generation_jobs").update({
            status: "failed",
            error_message: "Video belum berhasil diproses. Biaya akan dikembalikan jika sudah terpotong.",
            updated_at: nowIso
          }).eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing", "submission_unknown"])
            .select("token_reference").maybeSingle();
          if (transitionError) throw transitionError;
          if (transition?.token_reference) {
            const { error: refundError } = await db.rpc("refund_rupiah", {
              p_user_id: job.user_id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video"
            });
            if (refundError) console.error("[KAZAMA] Background refund needs review", { errorName: refundError.code || "DatabaseError" });
          }
          await cleanupProviderInputFiles(db, job.reference_files);
          try { await updateSmlTelegramProgress(job, "❌ " + String(job.model || "KAZAMA AI") + "\\nVideo belum berhasil diproses. Jika saldo terpotong, pengembalian akan diproses otomatis."); } catch {}
          smlFailed++;
        } else if (["done", "completed", "complete", "success", "succeeded", "finished"].includes(state) && !resultUrl) {
          const checks = Number(options.completed_without_output_checks || 0) + 1;
          if (checks >= 3) {
            const nowIso = new Date().toISOString();
            const { data: transition, error: transitionError } = await db.from("generation_jobs").update({
              status: "failed",
              error_message: "Video belum berhasil disiapkan. Hasil belum tersedia. Biaya akan dikembalikan jika sudah terpotong.",
              updated_at: nowIso
            }).eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing", "submission_unknown"])
              .select("token_reference").maybeSingle();
            if (transitionError) throw transitionError;
            if (transition?.token_reference) {
              const { error: refundError } = await db.rpc("refund_rupiah", {
                p_user_id: job.user_id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video"
              });
              if (refundError) console.error("[KAZAMA] Background refund needs review", { errorName: refundError.code || "DatabaseError" });
            }
            await cleanupProviderInputFiles(db, job.reference_files);
            try { await updateSmlTelegramProgress(job, "❌ " + String(job.model || "KAZAMA AI") + "\\nHasil video belum tersedia. Jika saldo terpotong, pengembalian akan diproses otomatis."); } catch {}
            smlFailed++;
          } else {
            await db.from("generation_jobs").update({
              generation_options: { ...options, completed_without_output_checks: checks, last_provider_status: state, progress: 99, progress_source: "background_monitor" },
              updated_at: new Date().toISOString()
            }).eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing"]);
          }
        } else {
          const progress = Math.min(99, Math.max(Number(options.progress || 1), 10));
          await db.from("generation_jobs").update({
            status: "processing",
            generation_options: { ...options, progress, progress_updated_at: new Date().toISOString(), progress_source: "background_monitor", last_provider_status: state || "processing" },
            updated_at: new Date().toISOString()
          }).eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing"]);
        }
      } catch (error) {
        await db.from("generation_jobs").update({ updated_at: new Date().toISOString() })
          .eq("id", job.id).eq("provider", "kupe_sml").in("status", ["submitted", "queued", "processing", "submission_unknown"]);
        console.error("[KAZAMA] Background job check deferred", { jobId: job.id, errorName: error instanceof Error ? error.name : "UnknownError" });
      }
    }
  }

  return NextResponse.json({ ok: true, checked, recovered, retried, removed_legacy_results: removedLegacy, sml_checked: smlChecked, sml_recovered: smlRecovered, sml_failed: smlFailed });
}
