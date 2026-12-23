import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { fetchWithRetry, extractProviderResultUrl, normalizeProviderStatus } from "@/lib/universal-provider-engine";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";

const PROVIDER_BASE = "https://api.posbot.web.id/api/v1";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Storage unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function fetchProviderResult(taskId: string) {
  const key = String(process.env.POSBOT_API_KEY || "").trim();
  if (!key) throw new Error("Provider unavailable");
  for (const path of ["/jobs/" + encodeURIComponent(taskId), "/status/" + encodeURIComponent(taskId)]) {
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
    .select("id,user_id,provider_job_id,model,status,result_url,reference_files,generation_options,created_at")
    .eq("provider", "posbot").in("status", ["succeeded", "failed", "submission_unknown"])
    .order("updated_at", { ascending: true }).limit(200);
  if (error) return NextResponse.json({ ok: false }, { status: 500 });

  let checked = 0, retried = 0, recovered = 0, removedLegacy = 0;
  const now = Date.now();

  for (const job of jobs || []) {
    let options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};

    if (job.status === "submission_unknown") {
      const createdAt = Date.parse(String(job.created_at || ""));
      if (Number.isFinite(createdAt) && now - createdAt >= 24 * 60 * 60 * 1000 && !options._kazama_input_cleanup_expired_at) {
        await cleanupProviderInputFiles(db, job.reference_files);
        options = { ...options, _kazama_input_cleanup_expired_at: new Date().toISOString() };
        await db.from("generation_jobs").update({ generation_options: options, updated_at: new Date().toISOString() }).eq("id", job.id);
      }
      continue;
    }

    if (job.status === "failed" && !job.provider_job_id) {
      await cleanupProviderInputFiles(db, job.reference_files);
      continue;
    }

    if (job.status === "failed" && job.provider_job_id) {
      try {
        const remote = await fetchProviderResult(String(job.provider_job_id));
        checked++;
        const state = normalizeProviderStatus(remote?.status || remote?.data?.status || remote?.job?.status || remote?.data?.job?.status);
        const resultUrl = extractProviderResultUrl(remote);
        if (state === "succeeded" && resultUrl) {
          const savedAt = new Date().toISOString();
          options = { ...options, provider_result_url: resultUrl, result_storage_path: null, _kazama_web_ready_at: savedAt, progress: 100, progress_source: "provider", last_provider_status: "succeeded", provider_completed_at: savedAt };
          const { error: recoverError } = await db.from("generation_jobs").update({
            status: "succeeded", result_url: resultUrl, error_message: null, generation_options: options, updated_at: savedAt
          }).eq("id", job.id).eq("status", "failed");
          if (recoverError) throw recoverError;
          job.status = "succeeded";
          job.result_url = resultUrl;
          job.generation_options = options;
          await cleanupProviderInputFiles(db, job.reference_files);
          if (await deliverTelegramVideo(db, job, resultUrl)) retried++;
          recovered++;
          continue;
        }
      } catch (error) {
        console.error("[KAZAMA] Provider recovery check deferred", error);
      }
      continue;
    }

    if (job.status !== "succeeded" || !job.result_url) continue;
    await cleanupProviderInputFiles(db, job.reference_files);

    // New jobs use the provider's URL directly; no result video is stored in Supabase.
    const legacyPath = String(options.result_storage_path || "");
    if (!legacyPath) {
      if (!options._kazama_telegram_video_sent_at) {
        if (await deliverTelegramVideo(db, job, String(job.result_url))) retried++;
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

  return NextResponse.json({ ok: true, checked, recovered, retried, removed_legacy_results: removedLegacy });
}
