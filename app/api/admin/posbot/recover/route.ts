import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { storeRemoteVideoInSyln, verifySylnVideoObject } from "@/lib/video-result-storage";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { deliverSmlTelegramVideo } from "@/lib/sml-video-delivery";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const POSBOT_BASE = "https://api.posbot.web.id/api/v1";
const SML_BASE = "https://api.smlgen1.biz.id/sml-api/v1";

function dbAdmin() {
  const url = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

function remoteTaskId(value: any): string {
  const candidates = [
    value?.job_id, value?.task_id, value?.taskId,
    value?.data?.job_id, value?.data?.task_id, value?.data?.taskId,
    value?.job?.job_id, value?.job?.task_id, value?.task?.job_id, value?.task?.task_id
  ];
  return String(candidates.find((item) => typeof item === "string" && item.trim()) || "").trim();
}

function resultUrl(value: any): string {
  const candidates = [
    value?.result_url, value?.video_url, value?.output_url, value?.download_url, value?.file_url, value?.media_url, value?.url,
    value?.result?.url, value?.result?.video_url, value?.result?.result_url, value?.output?.url, value?.output?.video_url,
    value?.data?.result_url, value?.data?.video_url, value?.data?.output_url, value?.data?.download_url, value?.data?.url,
    value?.data?.result?.url, value?.data?.result?.video_url, value?.data?.output?.url,
    value?.job?.result_url, value?.job?.video_url, value?.job?.result?.url,
    value?.data?.job?.result_url, value?.data?.job?.video_url, value?.data?.job?.result?.url,
    value?.task?.result_url, value?.task?.result?.url
  ];
  return String(candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item)) || "");
}

export async function POST(req: NextRequest) {
  const auth = await supabaseServer();
  const { data: authData, error: authError } = await auth.auth.getUser();
  if (authError || !authData.user) return NextResponse.json({ ok: false, error: "Silakan masuk sebagai admin." }, { status: 401 });

  const db = dbAdmin();
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", authData.user.id).maybeSingle();
  if (profileError) return NextResponse.json({ ok: false, error: "Akses admin belum dapat diperiksa." }, { status: 503 });
  if (!isKazamaAdmin(authData.user, profile)) return NextResponse.json({ ok: false, error: "Akses ditolak." }, { status: 403 });

  let body: any = {};
  try { body = await req.json(); } catch {}
  const id = String(body.job_id || "").trim();
  const suppliedTaskId = String(body.provider_task_id || "").trim().slice(0, 256);
  if (!id) return NextResponse.json({ ok: false, error: "ID tugas wajib diisi." }, { status: 400 });

  const { data: job, error } = await db.from("generation_jobs")
    .select("id,user_id,source,model,status,provider,provider_job_id,provider_task_id,generation_options,reference_files")
    .eq("id", id).maybeSingle();
  if (error || !job || !["kupe_sml", "posbot"].includes(String(job.provider || ""))) {
    return NextResponse.json({ ok: false, error: "Tugas tidak ditemukan." }, { status: 404 });
  }

  if (String(job.status || "").toLowerCase() === "failed") {
    return NextResponse.json({ ok: false, error: "Tugas sudah berstatus gagal dan tidak dapat dihidupkan kembali melalui pemulihan ini." }, { status: 409 });
  }
  const storedTaskId = String(job.provider_job_id || job.provider_task_id || "").trim();
  if (storedTaskId && suppliedTaskId && storedTaskId !== suppliedTaskId) return NextResponse.json({ ok: false, error: "ID proses yang dimasukkan berbeda dari ID yang sudah tercatat." }, { status: 409 });
  const taskId = storedTaskId || suppliedTaskId;
  if (!taskId) return NextResponse.json({ ok: false, error: "ID proses belum tersedia. Masukkan ID yang sudah diverifikasi melalui panel provider." }, { status: 409 });

  try {
    let remote: any;
    if (job.provider === "kupe_sml") {
      const key = String(process.env.SML_API_KEY || "").trim();
      if (!key) return NextResponse.json({ ok: false, error: "Layanan belum siap." }, { status: 503 });
      const response = await fetch(SML_BASE + "/status/" + encodeURIComponent(taskId), {
        headers: { "X-SML-Key": key, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) return NextResponse.json({ ok: false, error: "Status tugas belum dapat diambil." }, { status: 502 });
      remote = await response.json();
      if (remote?.ok === false) return NextResponse.json({ ok: false, error: "Status tugas belum dapat diambil." }, { status: 502 });
    } else {
      const key = String(process.env.POSBOT_API_KEY || "").trim();
      if (!key) return NextResponse.json({ ok: false, error: "Layanan belum siap." }, { status: 503 });
      const response = await fetch(POSBOT_BASE + "/status/" + encodeURIComponent(taskId), {
        headers: { Authorization: "Bearer " + key, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) return NextResponse.json({ ok: false, error: "Status tugas belum dapat diambil." }, { status: 502 });
      remote = await response.json();
    }

    const status = String(remote?.status || remote?.data?.status || remote?.job?.status || remote?.data?.job?.status || remote?.task?.status || "").toLowerCase();
    const returnedTaskId = remoteTaskId(remote);
    if (returnedTaskId && returnedTaskId !== taskId) return NextResponse.json({ ok: false, error: "ID proses tidak cocok dengan respons provider." }, { status: 409 });
    const done = ["completed", "complete", "done", "success", "succeeded", "finished"].includes(status);
    const failed = ["failed", "error", "cancelled", "canceled", "rejected"].includes(status);
    const known = ["queued", "pending", "submitted", "accepted", "created", "waiting", "processing", "in_progress", "running", "completed", "complete", "done", "success", "succeeded", "finished", "failed", "error", "cancelled", "canceled", "rejected"].includes(status);
    if (!known) return NextResponse.json({ ok: false, error: "Status dari provider belum dapat diverifikasi." }, { status: 409 });

    const options = job.generation_options && typeof job.generation_options === "object" ? { ...job.generation_options } : {};
    if (!storedTaskId) {
      const verifiedAt = new Date().toISOString();
      const { data: linked, error: linkError } = await db.from("generation_jobs").update({
        provider_job_id: taskId,
        provider_task_id: taskId,
        generation_options: { ...options, manual_remote_id_verified_at: verifiedAt },
        updated_at: verifiedAt
      }).eq("id", job.id).eq("user_id", job.user_id).eq("status", job.status).select("id").maybeSingle();
      if (linkError) throw linkError;
      if (!linked?.id) return NextResponse.json({ ok: false, error: "Status tugas berubah selama verifikasi ID." }, { status: 409 });
      options.manual_remote_id_verified_at = verifiedAt;
    }
    if (failed) return NextResponse.json({ ok: true, status: "provider_failed" }, { status: 200 });
    if (!done) return NextResponse.json({ ok: true, status: "processing", provider_status: status }, { status: 202 });

    const url = resultUrl(remote);
    if (!url) return NextResponse.json({ ok: true, status: "waiting_for_result_url" }, { status: 202 });

    const existingPath = String(options.syln_result_path || "");
    const existingReadable = existingPath ? await verifySylnVideoObject(existingPath) : false;
    const saved = existingReadable
      ? { path: existingPath, contentType: String(options.syln_result_content_type || "video/mp4"), size: Number(options.syln_result_size || 0) }
      : await storeRemoteVideoInSyln(job.id, url);
    const now = new Date().toISOString();
    const nextOptions = {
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
    const internalResultUrl = job.provider === "kupe_sml"
      ? "https://kazamaai.my.id/api/creator/result?id=" + encodeURIComponent(job.id)
      : "https://kazamaai.my.id/api/video/result?id=" + encodeURIComponent(job.id);
    const { data: persisted, error: updateError } = await db.from("generation_jobs").update({
      status: "succeeded",
      provider_job_id: taskId,
      provider_task_id: taskId,
      result_url: internalResultUrl,
      error_message: null,
      generation_options: nextOptions,
      updated_at: now
    }).eq("id", job.id).eq("user_id", job.user_id).eq("status", job.status).select("id").maybeSingle();
    if (updateError) throw updateError;
    if (!persisted?.id) return NextResponse.json({ ok: false, error: "Status tugas berubah selama pemulihan. Periksa kembali riwayat tugas." }, { status: 409 });

    const deliveryJob = { ...job, generation_options: nextOptions, result_url: internalResultUrl };
    const delivered = job.provider === "kupe_sml"
      ? await deliverSmlTelegramVideo(db, deliveryJob)
      : await deliverTelegramVideo(db, deliveryJob, internalResultUrl);
    await cleanupProviderInputFiles(db, job.reference_files);
    return NextResponse.json({ ok: true, status: "succeeded", stored_in_syln: true, delivered_to_telegram: delivered });
  } catch (error) {
    console.error("[KAZAMA] Admin recovery failed", { jobId: job.id, errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, error: "Pemulihan belum berhasil. Tugas tetap aman untuk dicoba kembali." }, { status: 502 });
  }
}
