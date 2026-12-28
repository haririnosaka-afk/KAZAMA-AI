import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";
import { fetchWithRetry, normalizeProviderStatus } from "@/lib/universal-provider-engine";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BASE = "https://api.posbot.web.id/api/v1";

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

function extractResultUrl(value: any): string {
  const candidates = [
    value?.result_url, value?.video_url, value?.output_url, value?.download_url,
    value?.result?.url, value?.result?.video_url, value?.output?.url,
    value?.data?.result_url, value?.data?.video_url, value?.data?.output_url,
    value?.data?.result?.url, value?.data?.result?.video_url, value?.data?.output?.url,
    value?.job?.result_url, value?.job?.video_url, value?.job?.result?.url,
    value?.data?.job?.result_url, value?.data?.job?.result?.url
  ];
  return String(candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item)) || "");
}

async function providerJob(jobId: string) {
  const key = String(process.env.POSBOT_API_KEY || "").trim();
  if (!key) throw new Error("Provider not configured");
  for (const path of ["/status/" + encodeURIComponent(jobId)]) {
    const response = await fetchWithRetry(BASE + path, {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      cache: "no-store"
    }, { attempts: 3, timeoutMs: 20000, baseDelayMs: 1000 });
    if (response.status === 404 || response.status === 405) throw new Error("Task belum ditemukan.");
    if (!response.ok) throw new Error("Provider status unavailable");
    return response.json();
  }
  throw new Error("Status tugas belum tersedia.");
}

async function sendTelegramVideo(chatId: number, url: string, progressMessageId?: number, model?: string) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
  if (!token || !chatId) return false;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("Unsafe result URL");
  const media = await fetch(parsed.toString(), { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(180000) });
  if (!media.ok || !media.body) throw new Error("Video download failed");
  const type = String(media.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (!(type.startsWith("video/") || type === "application/octet-stream")) throw new Error("Invalid video file");
  const length = Number(media.headers.get("content-length") || 0);
  if (length > 50 * 1024 * 1024) throw new Error("Video too large");
  const bytes = await media.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 50 * 1024 * 1024) throw new Error("Video too large");
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", "VIDEO SELESAI · " + String(model || "KAZAMA AI"));
  form.append("supports_streaming", "true");
  form.append("video", new Blob([bytes], { type: type.startsWith("video/") ? type : "video/mp4" }), "kazama-video.mp4");
  const sent = await fetch("https://api.telegram.org/bot" + token + "/sendVideo", {
    method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(180000)
  });
  const sentData = await sent.json().catch(() => ({}));
  if (!sent.ok || !sentData.ok) throw new Error("Telegram delivery failed");
  if (progressMessageId) {
    await fetch("https://api.telegram.org/bot" + token + "/editMessageText", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, message_id: progressMessageId, text: "✅ " + String(model || "KAZAMA AI") + " · 100%\nVideo berhasil dikirim." }),
      cache: "no-store"
    }).catch(() => null);
  }
  return true;
}

export async function POST(req: NextRequest) {
  const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const supplied = String(req.nextUrl.searchParams.get("key") || "");
  if (!expected || supplied !== expected) return NextResponse.json({ ok: false }, { status: 401 });

  let body: any = {};
  try { body = await req.json(); } catch {}
  const jobId = String(body.job_id || body.job_code || body.task_id || body.id || body.data?.job_id || "");
  const kazamaJobId = String(req.nextUrl.searchParams.get("kazama_job_id") || "");
  if (!jobId && !kazamaJobId) return NextResponse.json({ ok: false, error: "Missing job reference" }, { status: 400 });

  try {
    const remote = jobId ? await providerJob(jobId).catch(() => body) : body;
    const rawStatus = remote.status || remote.data?.status || remote.job?.status || body.status || body.data?.status || "";
    const status = String(rawStatus).toLowerCase();
    if (normalizeProviderStatus(status) !== "succeeded") {
      return NextResponse.json({ ok: true, received: true, status: "processing" }, { status: 202 });
    }
    const url = extractResultUrl(remote) || extractResultUrl(body);
    if (!url) return NextResponse.json({ ok: true, received: true, status: "waiting_for_result_url" }, { status: 202 });

    const db = dbAdmin();
    const { data: job, error } = await db.from("generation_jobs")
      .select("id,user_id,source,model,status,generation_options,reference_files,provider_job_id")
      .eq("id", kazamaJobId || "__no_job__").eq("provider", "posbot").maybeSingle();
    let matchedJob = job;
    if (!matchedJob) {
      const fallback = await db.from("generation_jobs").select("id,user_id,source,model,status,generation_options,reference_files,provider_job_id").eq("provider_job_id", jobId).eq("provider", "posbot").maybeSingle();
      matchedJob = fallback.data;
    }
    if (matchedJob && jobId && !matchedJob.provider_job_id) await db.from("generation_jobs").update({provider_job_id:jobId,provider_task_id:jobId,status:"processing"}).eq("id",matchedJob.id);
    const jobRecord = matchedJob;
    if (!jobRecord) return NextResponse.json({ ok: false, error: "Task not found" }, { status: 404 });

    const now = new Date().toISOString();
    const options = jobRecord.generation_options && typeof jobRecord.generation_options === "object" ? { ...jobRecord.generation_options } : {};
    const storedOptions = { ...options, provider_result_url: url, result_storage_path: null, _kazama_web_ready_at: now, progress: 100, progress_source: "provider", last_provider_status: status, provider_completed_at: now, progress_updated_at: now };
    const { error: updateError } = await db.from("generation_jobs").update({
      status: "succeeded",
      result_url: url,
      error_message: null,
      generation_options: storedOptions,
      updated_at: now
    }).eq("id", jobRecord.id).eq("user_id", jobRecord.user_id);
    if (updateError) throw updateError;

    jobRecord.generation_options = storedOptions;
    const deliveredToTelegram = await deliverTelegramVideo(db, jobRecord, url);
    await cleanupProviderInputFiles(db, jobRecord.reference_files);
    return NextResponse.json({ ok: true, status: "succeeded", delivered_to_telegram: deliveredToTelegram });
  } catch (error) {
    console.error("[KAZAMA] Completion callback failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, error: "Callback processing failed" }, { status: 500 });
  }
}
