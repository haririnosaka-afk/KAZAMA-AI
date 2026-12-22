import { NextResponse } from "next/server";
import { isIP } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getKazamaModel } from "@/lib/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = {
  model?: string;
  prompt?: string;
  image_urls?: string[];
  video_urls?: string[];
  image_url?: string;
  video_url?: string;
  aspect_ratio?: string;
  fps?: 30 | 60;
  mode?: "t2v" | "i2v" | "r2v";
};

function safeMediaUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace("[", "").replace("]", "").toLowerCase();
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !!hostname && !isIP(hostname) && hostname !== "localhost" &&
      !hostname.endsWith(".local") && !hostname.endsWith(".localhost");
  } catch { return false; }
}

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return fail("Silakan masuk kembali untuk melanjutkan.", 401);

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const providerKey = process.env.POSBOT_API_KEY;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!key || !providerKey || !supabaseUrl) return fail("Layanan pembuatan belum siap. Silakan coba lagi nanti.", 503);

  const body = await request.json().catch(() => null) as Body | null;
  if (!body || typeof body.model !== "string") return fail("Data permintaan belum lengkap.", 400);
  const model = getKazamaModel(body.model);
  if (!model) return fail("Model yang dipilih tidak tersedia.", 400);
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const promptRequired = model.input === "r2v" && model.id !== "sd26_720p_30s" ? true : model.id === "sd26_720p_30s";
  const promptLimit = model.id === "wan3_ref_720p_30s" ? 10000 : model.id.startsWith("happywan_ref_") ? 8000 : model.id === "kling4_ref_720p_15s" || model.id === "kling_30_std" || model.id === "happywan_480p_25s" ? 2500 : 20000;
  if ((promptRequired && !prompt) || prompt.length > promptLimit) return fail("Prompt belum diisi atau melebihi batas model.", 400);

  const images = Array.isArray(body.image_urls) ? body.image_urls : body.image_url ? [body.image_url] : [];
  const videos = Array.isArray(body.video_urls) ? body.video_urls : body.video_url ? [body.video_url] : [];
  if (images.length > model.maxImages || videos.length > model.maxVideos || images.some(x => !safeMediaUrl(x)) || videos.some(x => !safeMediaUrl(x))) {
    return fail("Referensi media tidak sesuai batas atau alamatnya tidak valid.", 400);
  }
  if (model.input === "r2v" && model.id !== "sd26_720p_30s" && images.length === 0 && videos.length === 0) return fail("Tambahkan media referensi terlebih dahulu.", 400);
  if (model.id === "kling4_ref_720p_15s" && images.length === 0) return fail("Model ini memerlukan minimal satu foto referensi.", 400);
  if (model.id.startsWith("happywan_ref_") && images.length === 0) return fail("Tambahkan minimal satu foto referensi.", 400);
  if (model.id === "happywan_480p_25s" && images.length !== 1) return fail("Tambahkan satu foto referensi.", 400);
  if (model.input === "motion-control" && (images.length !== 1 || videos.length !== 1)) return fail("Tambahkan satu foto karakter dan satu video gerakan.", 400);
  if (model.input === "upscale" && videos.length !== 1) return fail("Tambahkan satu video yang ingin ditingkatkan kualitasnya.", 400);
  const requestedMode = body.mode || (images.length ? "i2v" : "t2v");
  if (model.id === "sd26_720p_30s" && !["t2v", "i2v", "r2v"].includes(requestedMode)) return fail("Mode pembuatan tidak valid.", 400);
  if (model.id === "sd26_720p_30s" && requestedMode === "t2v" && images.length) return fail("Mode teks tidak menggunakan foto referensi.", 400);
  if (model.id === "sd26_720p_30s" && requestedMode !== "t2v" && images.length === 0) return fail("Mode ini memerlukan foto referensi.", 400);
  const aspect = body.aspect_ratio === "16:9" ? "16:9" : body.aspect_ratio === "1:1" && model.id !== "happywan_480p_25s" ? "1:1" : "9:16";

  const admin = createClient(supabaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const idempotencyKey = request.headers.get("Idempotency-Key") || crypto.randomUUID();
  if (!/^[a-zA-Z0-9_-]{12,100}$/.test(idempotencyKey)) return fail("Permintaan tidak valid. Silakan coba kembali.", 400);
  const { data: existing } = await admin.from("generation_jobs").select("id,status,provider_task_id,result_url").eq("user_id", auth.user.id).eq("request_idempotency_key", idempotencyKey).maybeSingle();
  if (existing) return NextResponse.json({ ok: true, job_id: existing.id, status: existing.status, result_url: existing.result_url });

  const jobId = crypto.randomUUID();
  const referenceId = "kazama-" + jobId;
  const duration = model.durationSeconds;
  const resolution = model.internalResolution;
  const referenceFiles = [...images.map(url => ({ type: "image", url })), ...videos.map(url => ({ type: "video", url }))];
  const { error: chargeError } = await admin.rpc("charge_rupiah", {
    p_user_id: auth.user.id,
    p_reference_id: referenceId,
    p_amount_idr: model.priceIdr,
    p_description: "Pembuatan " + model.name
  });
  if (chargeError) return fail("Saldo tidak mencukupi atau transaksi belum dapat diproses.", 402);

  const { error: insertError } = await admin.from("generation_jobs").insert({
    id: jobId, user_id: auth.user.id, status: "queued", provider: "posbot",
    model: model.id, resolution, duration_seconds: duration, aspect_ratio: aspect,
    prompt, reference_files: referenceFiles, customer_price_idr: model.priceIdr,
    provider_cost_idr: model.providerCostIdr, source: "website",
    request_idempotency_key: idempotencyKey, token_reference: referenceId, model_mode: model.id === "sd26_720p_30s" ? requestedMode : null, generation_options: model.input === "upscale" ? { fps: body.fps === 30 ? 30 : 60, upscale: "auto" } : null
  });
  if (insertError) {
    await admin.rpc("refund_rupiah", { p_user_id: auth.user.id, p_reference_id: referenceId, p_reason: "Permintaan tidak dapat disimpan" });
    return fail("Permintaan belum dapat disimpan. Saldo akan dikembalikan otomatis.", 500);
  }

  const providerPayload: Record<string, unknown> = { model: model.id, prompt, notify_telegram: false };
  if (images.length) {
    providerPayload.image_urls = images;
    providerPayload.reference_image_urls = images;
    providerPayload.image_url = images[0];
  }
  if (videos.length) {
    providerPayload.video_urls = videos;
    providerPayload.video_url = videos[0];
  }
  if (model.input === "motion-control") { providerPayload.image_url = images[0]; providerPayload.video_url = videos[0]; }
  if (model.input === "upscale") { providerPayload.video_url = videos[0]; providerPayload.fps = body.fps === 30 ? 30 : 60; }
  if (model.id === "happywan_480p_25s") { providerPayload.image_url = images[0]; providerPayload.aspect_ratio = aspect; }
  if (model.id === "sd26_720p_30s") providerPayload.mode = requestedMode;
  if (model.id !== "happywan_ref_720p_30s" && model.id !== "happywan_ref_480p_30s" && model.id !== "happywan_ref_720p_45s" && model.id !== "happywan_ref_480p_45s") providerPayload.aspect_ratio = aspect;

  try {
    const response = await fetch("https://api.posbot.web.id/api/v1/generate", {
      method: "POST", headers: { Authorization: "Bearer " + providerKey, "Content-Type": "application/json" },
      body: JSON.stringify(providerPayload), signal: AbortSignal.timeout(30000)
    });
    const data = await response.json().catch(() => ({})) as { success?: boolean; job_code?: string; status?: string };
    if (!response.ok || data.success !== true || !data.job_code) throw new Error("submit_failed");
    await admin.from("generation_jobs").update({ status: "submitted", provider_task_id: data.job_code, provider_job_id: data.job_code, updated_at: new Date().toISOString() }).eq("id", jobId);
    return NextResponse.json({ ok: true, job_id: jobId, status: data.status || "submitted", price_idr: model.priceIdr, model_label: model.name });
  } catch {
    await admin.from("generation_jobs").update({ status: "failed", error_message: "Permintaan gagal dikirim.", updated_at: new Date().toISOString() }).eq("id", jobId);
    const { error: refundError } = await admin.rpc("refund_rupiah", { p_user_id: auth.user.id, p_reference_id: referenceId, p_reason: "Pembuatan gagal dikirim" });
    return NextResponse.json({
      ok: true,
      job_id: jobId,
      status: refundError ? "refund_pending" : "failed",
      message: refundError ? "Pembuatan gagal. Pengembalian saldo sedang diproses." : "Pembuatan gagal. Saldo telah dikembalikan."
    });
  }
}
