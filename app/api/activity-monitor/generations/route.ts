import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { storeRemoteVideoInSyln } from "@/lib/video-result-storage";
import { deliverSmlTelegramVideo } from "@/lib/sml-video-delivery";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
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
function outputUrl(payload: any) {
  const candidates = [payload?.output_url, payload?.data?.output_url, payload?.result?.output_url, payload?.data?.result?.output_url];
  const value = candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item));
  return value ? String(value) : "";
}
function safePersistenceError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "UnknownError");
  if (/timeout|abort/i.test(message)) return "Timeout saat mengambil atau menyimpan berkas video.";
  if (/unsafe|invalid/i.test(message)) return "Alamat sumber video tidak lolos pemeriksaan keamanan.";
  if (/exceeds|limit|large/i.test(message)) return "Ukuran video melebihi batas penyimpanan.";
  if (/storage|upload|syln|s3/i.test(message)) return "Penyimpanan video sementara gagal diakses.";
  if (/video|content|empty/i.test(message)) return "Sumber video kosong atau formatnya tidak valid.";
  return "Penyimpanan video belum berhasil. Sistem akan mencoba kembali.";
}
function safeFailure(payload: any) {
  const raw = String(payload?.error_message || payload?.message || payload?.error || payload?.reason || "").toLowerCase();
  if (/copyright|intellectual property|hak cipta|trademark/.test(raw)) return "Video belum berhasil diproses oleh KAZAMA AI karena materi terindikasi terkait hak cipta.";
  if (/moderation|content.?policy|safety|nsfw|prohibited/.test(raw)) return "Video belum berhasil diproses oleh KAZAMA AI karena materi tidak lolos pemeriksaan konten.";
  return "Video belum berhasil diproses oleh KAZAMA AI. Silakan coba kembali nanti.";
}
async function poll(remoteId: string, key: string) {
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
    const key = String(process.env.SML_API_KEY || "").trim();
    if (!key) throw new Error("Service unavailable");
    const db = dbClient();
    const now = new Date().toISOString();

    // Include legacy task IDs and jobs whose provider output URL was already
    // captured. A persistence retry must not depend on another provider poll.
    const { data: jobs, error } = await db.from("generation_jobs")
      .select("id,user_id,provider_job_id,provider_task_id,status,result_url,model,generation_options,token_reference,reference_files,updated_at")
      .eq("provider", "kupe_sml")
      .in("status", ["submitted", "processing"])
      .or("provider_job_id.not.is.null,provider_task_id.not.is.null,generation_options->>provider_result_url.not.is.null")
      .order("updated_at", { ascending: true })
      .limit(8);
    if (error) throw new Error("Queue unavailable");

    let checked = 0;
    let completed = 0;
    let failed = 0;
    let deferred = 0;
    const candidates = [...(jobs || [])].sort((a: any, b: any) => {
      const aHasOutput = Boolean(a.generation_options?.provider_result_url || a.result_url);
      const bHasOutput = Boolean(b.generation_options?.provider_result_url || b.result_url);
      return Number(bHasOutput) - Number(aHasOutput) || String(a.updated_at || "").localeCompare(String(b.updated_at || ""));
    }).slice(0, 3);
    for (const job of candidates) {
      checked++;
      const options = job.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options) ? job.generation_options : {};
      const remoteId = String(job.provider_job_id || job.provider_task_id || "");
      let url = /^https:\/\//i.test(String(options.provider_result_url || job.result_url || "")) ? String(options.provider_result_url || job.result_url) : "";
      let remote: any = null;
      try {
        // First retry the exact completed output already recorded internally.
        // Only query the provider if no completed result URL has been captured.
        if (!url) {
          if (!remoteId) { deferred++; continue; }
          remote = await poll(remoteId, key);
          const status = String(remote?.status || remote?.data?.status || "processing").toLowerCase();
          url = outputUrl(remote);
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
            const nextOptions = { ...options, last_provider_status: status, progress: Math.min(99, Math.max(Number(options.progress || 1), 10)), progress_updated_at: now, progress_source: "provider" };
            await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
            deferred++;
            continue;
          }
        }

        let stored: any;
        try {
          stored = options.syln_result_path
            ? { path: options.syln_result_path, contentType: options.syln_result_content_type || "video/mp4", size: options.syln_result_size || 0 }
            : await storeRemoteVideoInSyln(String(job.id), url);
        } catch (storageError) {
          const nextOptions = { ...options, provider_result_url: url, result_persistence_pending: true, persistence_last_error: safePersistenceError(storageError), progress: 99, progress_source: "provider", provider_completed_at: options.provider_completed_at || now, persistence_retry_count: Number(options.persistence_retry_count || 0) + 1, persistence_last_attempt_at: now };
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
        const nextOptions = { ...options, persistence_last_error: safePersistenceError(jobError), persistence_last_attempt_at: now };
        await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status).then(() => undefined).catch(() => undefined);
        deferred++;
      }{ NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { storeRemoteVideoInSyln } from "@/lib/video-result-storage";
import { deliverSmlTelegramVideo } from "@/lib/sml-video-delivery";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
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
function outputUrl(payload: any) {
  const candidates = [payload?.output_url, payload?.data?.output_url, payload?.result?.output_url, payload?.data?.result?.output_url];
  const value = candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item));
  return value ? String(value) : "";
}
function safePersistenceError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "UnknownError");
  if (/timeout|abort/i.test(message)) return "Timeout saat mengambil atau menyimpan berkas video.";
  if (/unsafe|invalid/i.test(message)) return "Alamat sumber video tidak lolos pemeriksaan keamanan.";
  if (/exceeds|limit|large/i.test(message)) return "Ukuran video melebihi batas penyimpanan.";
  if (/storage|upload|syln|s3/i.test(message)) return "Penyimpanan video sementara gagal diakses.";
  if (/video|content|empty/i.test(message)) return "Sumber video kosong atau formatnya tidak valid.";
  return "Penyimpanan video belum berhasil. Sistem akan mencoba kembali.";
}\nfunction safeFailure(payload: any) {
  const raw = String(payload?.error_message || payload?.message || payload?.error || payload?.reason || "").toLowerCase();
  if (/copyright|intellectual property|hak cipta|trademark/.test(raw)) return "Video belum berhasil diproses oleh KAZAMA AI karena materi terindikasi terkait hak cipta.";
  if (/moderation|content.?policy|safety|nsfw|prohibited/.test(raw)) return "Video belum berhasil diproses oleh KAZAMA AI karena materi tidak lolos pemeriksaan konten.";
  return "Video belum berhasil diproses oleh KAZAMA AI. Silakan coba kembali nanti.";
}
async function poll(remoteId: string, key: string) {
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
    const key = String(process.env.SML_API_KEY || "").trim();
    if (!key) throw new Error("Service unavailable");
    const db = dbClient();
    const now = new Date().toISOString();

    // Include legacy task IDs and jobs whose provider output URL was already
    // captured. A persistence retry must not depend on another provider poll.
    const { data: jobs, error } = await db.from("generation_jobs")
      .select("id,user_id,provider_job_id,provider_task_id,status,result_url,model,generation_options,token_reference,reference_files,updated_at")
      .eq("provider", "kupe_sml")
      .in("status", ["submitted", "processing"])
      .or("provider_job_id.not.is.null,provider_task_id.not.is.null,generation_options->>provider_result_url.not.is.null")
      .order("updated_at", { ascending: true })
      .limit(8);
    if (error) throw new Error("Queue unavailable");

    let checked = 0;
    let completed = 0;
    let failed = 0;
    let deferred = 0;
    const candidates = [...(jobs || [])].sort((a: any, b: any) => {
      const aHasOutput = Boolean(a.generation_options?.provider_result_url || a.result_url);
      const bHasOutput = Boolean(b.generation_options?.provider_result_url || b.result_url);
      return Number(bHasOutput) - Number(aHasOutput) || String(a.updated_at || "").localeCompare(String(b.updated_at || ""));
    }).slice(0, 3);
    for (const job of candidates) {
      checked++;
      const options = job.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options) ? job.generation_options : {};
      const remoteId = String(job.provider_job_id || job.provider_task_id || "");
      let url = /^https:\/\//i.test(String(options.provider_result_url || job.result_url || "")) ? String(options.provider_result_url || job.result_url) : "";
      let remote: any = null;
      try {
        // First retry the exact completed output already recorded internally.
        // Only query the provider if no completed result URL has been captured.
        if (!url) {
          if (!remoteId) { deferred++; continue; }
          remote = await poll(remoteId, key);
          const status = String(remote?.status || remote?.data?.status || "processing").toLowerCase();
          url = outputUrl(remote);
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
            const nextOptions = { ...options, last_provider_status: status, progress: Math.min(99, Math.max(Number(options.progress || 1), 10)), progress_updated_at: now, progress_source: "provider" };
            await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status);
            deferred++;
            continue;
          }
        }

        let stored: any;
        try {
          stored = options.syln_result_path
            ? { path: options.syln_result_path, contentType: options.syln_result_content_type || "video/mp4", size: options.syln_result_size || 0 }
            : await storeRemoteVideoInSyln(String(job.id), url);
        } catch (storageError) {
          const nextOptions = { ...options, provider_result_url: url, result_persistence_pending: true, persistence_last_error: safePersistenceError(storageError), progress: 99, progress_source: "provider", provider_completed_at: options.provider_completed_at || now, persistence_retry_count: Number(options.persistence_retry_count || 0) + 1, persistence_last_attempt_at: now };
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
        const nextOptions = { ...options, persistence_last_error: safePersistenceError(jobError), persistence_last_attempt_at: now };
        await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("status", job.status).then(() => undefined).catch(() => undefined);
        deferred++;
      }
    }
    return NextResponse.json({ ok: true, checked, completed, failed, deferred, checked_at: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Pemantauan pekerjaan belum dapat dijalankan." }, { status: 503 });
  }
}
