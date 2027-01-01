import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";
import { storeRemoteVideoInSyln, verifySylnVideoObject } from "@/lib/video-result-storage";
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
  const response = await fetchWithRetry(BASE + "/status/" + encodeURIComponent(jobId), {
    headers: { Authorization: "Bearer " + key, Accept: "application/json" },
    cache: "no-store"
  }, { attempts: 3, timeoutMs: 20000, baseDelayMs: 1000 });
  if (response.status === 404 || response.status === 405) throw new Error("Task belum ditemukan.");
  if (!response.ok) throw new Error("Provider status unavailable");
  return response.json();
}

export async function POST(req: NextRequest) {
  const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const supplied = String(req.nextUrl.searchParams.get("key") || "");
  if (!expected || supplied !== expected) return NextResponse.json({ ok: false }, { status: 401 });

  let body: any = {};
  try { body = await req.json(); } catch {}
  let jobId = String(body.job_id || body.job_code || body.task_id || body.task_code || body.id || body.data?.job_id || body.data?.job_code || body.data?.task_id || body.data?.task_code || body.data?.id || body.job?.id || body.task?.id || body.data?.job?.id || body.data?.task?.id || "");
  const kazamaJobId = String(req.nextUrl.searchParams.get("kazama_job_id") || "");
  if (!jobId && !kazamaJobId) return NextResponse.json({ ok: false, error: "Missing job reference" }, { status: 400 });

  try {
    const db = dbAdmin();
    let matchedJob: any = null;
    if (kazamaJobId) {
      const { data } = await db.from("generation_jobs")
        .select("id,user_id,source,model,status,generation_options,reference_files,provider_job_id,token_reference,request_idempotency_key")
        .eq("id", kazamaJobId).eq("provider", "posbot").maybeSingle();
      matchedJob = data;
    }
    if (!matchedJob && jobId) {
      const { data } = await db.from("generation_jobs")
        .select("id,user_id,source,model,status,generation_options,reference_files,provider_job_id,token_reference,request_idempotency_key")
        .eq("provider_job_id", jobId).eq("provider", "posbot").maybeSingle();
      matchedJob = data;
    }
    if (!matchedJob) return NextResponse.json({ ok: false, error: "Task not found" }, { status: 404 });
    jobId = jobId || String(matchedJob.provider_job_id || "");
    if (!jobId) return NextResponse.json({ ok: true, received: true, status: "waiting_for_task_id" }, { status: 202 });

    // Persist the provider task ID as soon as the callback identifies it.
    // The browser/Telegram status endpoint relies on this field to resume polling
    // after an ambiguous submit response or a server restart.
    const knownTaskId = String(matchedJob.provider_job_id || "").trim();
    if (!knownTaskId) {
      const { error: linkError } = await db.from("generation_jobs")
        .update({ provider_job_id: jobId, updated_at: new Date().toISOString() })
        .eq("id", matchedJob.id).eq("user_id", matchedJob.user_id)
        .is("provider_job_id", null);
      if (linkError) throw linkError;
      matchedJob.provider_job_id = jobId;
    } else if (knownTaskId !== jobId) {
      console.warn("[KAZAMA] Callback task ID mismatch", { jobId: matchedJob.id });
      return NextResponse.json({ ok: false, error: "Task reference mismatch" }, { status: 409 });
    }

    const remote = await providerJob(jobId).catch(() => body);
    const rawStatus = remote.status || remote.data?.status || remote.job?.status || body.status || body.data?.status || "";
    const status = String(rawStatus).toLowerCase();
    const normalizedStatus = normalizeProviderStatus(status);
    if (["failed", "cancelled", "canceled", "rejected", "error", "blocked"].includes(normalizedStatus)) {
      const reason = "Video belum berhasil dibuat. Jika saldo terpotong, pengembalian diproses otomatis.";
      const now = new Date().toISOString();
      const { data: transition, error: transitionError } = await db.from("generation_jobs")
        .update({ status: "failed", error_message: reason, updated_at: now,
          generation_options: { ...(matchedJob.generation_options || {}), last_provider_status: normalizedStatus, progress: 99, progress_updated_at: now } })
        .eq("id", matchedJob.id).eq("user_id", matchedJob.user_id)
        .not("status", "in", "(failed,completed,succeeded)").select("id").maybeSingle();
      if (transitionError) throw transitionError;
      if (transition?.id) {
        const reference = String(matchedJob.token_reference || (matchedJob.request_idempotency_key
          ? "posbot-" + matchedJob.user_id + "-" + matchedJob.request_idempotency_key : ""));
        if (reference) {
          const { error: refundError } = await db.rpc("refund_rupiah", {
            p_user_id: matchedJob.user_id, p_reference_id: reference,
            p_reason: "Pengembalian biaya generate video"
          });
          if (refundError) console.error("[KAZAMA] Callback refund needs review", { errorName: refundError.code || "DatabaseError" });
          else await db.from("generation_jobs").update({ token_reference: reference, wallet_settled_at: now }).eq("id", matchedJob.id).eq("user_id", matchedJob.user_id);
        }
        await cleanupProviderInputFiles(db, matchedJob.reference_files);
      }
      return NextResponse.json({ ok: true, received: true, status: "failed" });
    }
    if (normalizedStatus !== "succeeded") {
      return NextResponse.json({ ok: true, received: true, status: "processing" }, { status: 202 });
    }
    const url = extractResultUrl(remote) || extractResultUrl(body);
    if (!url) return NextResponse.json({ ok: true, received: true, status: "waiting_for_result_url" }, { status: 202 });

    if (["failed", "completed", "succeeded"].includes(String(matchedJob.status || "").toLowerCase())) {
      return NextResponse.json({ ok: true, received: true, status: "terminal_job_ignored" }, { status: 202 });
    }
    const refundReference = String(matchedJob.token_reference || (matchedJob.request_idempotency_key ? "posbot-" + matchedJob.user_id + "-" + matchedJob.request_idempotency_key : ""));
    if (refundReference) {
      const { data: refundEntry, error: refundCheckError } = await db.from("rupiah_ledger").select("id")
        .eq("user_id", matchedJob.user_id).eq("reference_id", refundReference).eq("entry_type", "refund").maybeSingle();
      if (refundCheckError) throw refundCheckError;
      if (refundEntry) return NextResponse.json({ ok: true, received: true, status: "refund_already_issued" }, { status: 202 });
    }
    const now = new Date().toISOString();
    const options = matchedJob.generation_options && typeof matchedJob.generation_options === "object" ? { ...matchedJob.generation_options } : {};
    let saved: { path: string; contentType: string; size: number };
    try {
      const existingPath = String(options.syln_result_path || "");
      const existingReadable = existingPath ? await verifySylnVideoObject(existingPath) : false;
      saved = existingReadable
        ? { path: existingPath, contentType: String(options.syln_result_content_type || "video/mp4"), size: Number(options.syln_result_size || 0) }
        : await storeRemoteVideoInSyln(matchedJob.id, url);
    } catch (storageError) {
      const pendingOptions = {
        ...options,
        provider_result_url: url,
        provider_completed_at: options.provider_completed_at || now,
        result_persistence_pending: true,
        progress: 99,
        progress_source: "provider",
        last_provider_status: status,
        progress_updated_at: now
      };
      const { data: pendingUpdate, error } = await db.from("generation_jobs").update({
        status: "processing",
        result_url: null,
        error_message: null,
        generation_options: pendingOptions,
        updated_at: now
      }).eq("id", matchedJob.id).eq("user_id", matchedJob.user_id).not("status", "in", "(failed,completed,succeeded)").select("id").maybeSingle();
      if (error) throw error;
      if (!pendingUpdate?.id) return NextResponse.json({ ok: true, received: true, status: "terminal_job_ignored" }, { status: 202 });
      console.error("[KAZAMA] Callback result persistence pending", {
        jobId: matchedJob.id,
        errorName: storageError instanceof Error ? storageError.name : "UnknownError"
      });
      return NextResponse.json({ ok: true, received: true, status: "storage_pending" }, { status: 202 });
    }

    const storedOptions = {
      ...options,
      provider_result_url: url,
      syln_result_path: saved.path,
      syln_result_content_type: saved.contentType,
      syln_result_size: saved.size,
      _kazama_syln_saved_at: now,
      _kazama_web_ready_at: now,
      result_persistence_pending: false,
      progress: 100,
      progress_source: "provider",
      last_provider_status: status,
      provider_completed_at: now,
      progress_updated_at: now
    };
    const { data: updated, error: updateError } = await db.from("generation_jobs").update({
      status: "succeeded",
      result_url: url,
      error_message: null,
      generation_options: storedOptions,
      updated_at: now
    }).eq("id", matchedJob.id).eq("user_id", matchedJob.user_id).not("status", "in", "(failed,completed,succeeded)").select("id").maybeSingle();
    if (updateError) throw updateError;
    if (!updated?.id) return NextResponse.json({ ok: true, received: true, status: "terminal_job_ignored" }, { status: 202 });

    matchedJob.generation_options = storedOptions;
    const deliveredToTelegram = await deliverTelegramVideo(db, matchedJob, url);
    await cleanupProviderInputFiles(db, matchedJob.reference_files);
    return NextResponse.json({ ok: true, status: "succeeded", stored_in_syln: true, delivered_to_telegram: deliveredToTelegram });
  } catch (error) {
    console.error("[KAZAMA] Completion callback failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, error: "Callback processing failed" }, { status: 500 });
  }
}
