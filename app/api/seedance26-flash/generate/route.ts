import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import {
  SEEDANCE26_FLASH_MODEL,
  seedance26FlashCustomerError,
  submitSeedance26Flash,
  getSeedance26FlashStatus,
  getSeedance26FlashPrice,
  type Seedance26FlashPayload
} from "@/lib/kupe/seedance26-flash";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const PROVIDER = "kupe_seedance26_flash";
const DONE = new Set(["done", "completed", "complete", "success", "succeeded", "finished"]);
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "rejected"]);

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan belum siap.");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function currentUser(req: NextRequest) {
  const secret = String(req.headers.get("x-kazama-internal-secret") || "");
  const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const telegramId = Number(req.headers.get("x-kazama-telegram-user-id") || 0);
  if (expected && secret === expected && Number.isSafeInteger(telegramId) && telegramId > 0) {
    const db = dbAdmin();
    const [{ data: linked }, { data: native }] = await Promise.all([
      db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
      db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
    ]);
    const userId = String(linked?.user_id || native?.user_id || "");
    if (!userId) throw new Error("Akun Telegram belum terhubung.");
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error || !data.user) throw new Error("Akun Telegram tidak ditemukan.");
    const { data: profile } = await db.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
    return { ...data.user, is_admin: profile?.is_admin === true, _telegram: true };
  }
  const auth = await supabaseServer();
  const { data, error } = await auth.auth.getUser();
  if (error || !data.user) throw new Error("Silakan masuk terlebih dahulu.");
  const { data: profile } = await dbAdmin().from("profiles").select("is_admin").eq("id", data.user.id).maybeSingle();
  return {
    ...data.user,
    is_admin: profile?.is_admin === true || String(data.user.email || "").toLowerCase() === String(process.env.KAZAMA_ADMIN_EMAIL || "").toLowerCase(),
    _telegram: false
  };
}

function inputPayload(body: any): Seedance26FlashPayload {
  const prompt = String(body.prompt || "").trim();
  const duration = Number(body.duration);
  const resolution = String(body.resolution || SEEDANCE26_FLASH_MODEL.defaultResolution);
  const aspect = String(body.aspect_ratio || SEEDANCE26_FLASH_MODEL.defaultAspectRatio);
  const images = Array.isArray(body.images) ? body.images.map(String) : [];
  const videos = Array.isArray(body.videos) ? body.videos.map(String) : [];
  const audios = Array.isArray(body.audios) ? body.audios.map(String) : [];
  if (!prompt || prompt.length > SEEDANCE26_FLASH_MODEL.promptMax) throw new Error("Prompt wajib diisi dan maksimal 14.000 karakter.");
  if (!SEEDANCE26_FLASH_MODEL.durations.includes(duration)) throw new Error("Durasi harus antara 5 sampai 30 detik.");
  if (!SEEDANCE26_FLASH_MODEL.resolutions.includes(resolution as any)) throw new Error("Resolusi tidak tersedia.");
  if (!SEEDANCE26_FLASH_MODEL.aspectRatios.includes(aspect as any)) throw new Error("Rasio video tidak tersedia.");
  if (images.length > 10 || videos.length > 5 || audios.length > 5) throw new Error("Jumlah file referensi melebihi batas model.");
  return { prompt, duration, resolution: resolution as any, aspect_ratio: aspect, ...(images.length ? { images } : {}), ...(videos.length ? { videos } : {}), ...(audios.length ? { audios } : {}) };
}

function validOwnedMedia(raw: string, userId: string) {
  try {
    const url = new URL(raw);
    const expectedHost = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).hostname;
    return url.protocol === "https:" && url.hostname === expectedHost &&
      url.pathname.includes("/storage/v1/object/sign/universeai-inputs/" + userId + "/kupe-sml/");
  } catch { return false; }
}

function safeOutputUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") ||
        /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) return "";
    return url.toString();
  } catch { return ""; }
}

function progressFor(job: any) {
  const start = Date.parse(String(job.generation_options?.started_at || job.created_at || ""));
  const elapsed = Math.max(0, (Date.now() - (Number.isFinite(start) ? start : Date.now())) / 1000);
  return Math.min(99, Math.max(1, 1 + Math.floor(elapsed / 120 * 98)));
}

async function cleanupInputs(db: any, references: any) {
  const urls = [
    ...(Array.isArray(references?.images) ? references.images : []),
    ...(Array.isArray(references?.videos) ? references.videos : []),
    ...(Array.isArray(references?.audios) ? references.audios : [])
  ];
  const paths = [...new Set(urls.flatMap((raw: string) => {
    try {
      const url = new URL(String(raw));
      const marker = "/storage/v1/object/sign/universeai-inputs/";
      const index = url.pathname.indexOf(marker);
      if (index < 0) return [];
      const path = decodeURIComponent(url.pathname.slice(index + marker.length));
      return path.startsWith(String(references?.owner_id || "") + "/kupe-sml/") ? [path] : [];
    } catch { return []; }
  }))];
  if (paths.length) await db.storage.from("universeai-inputs").remove(paths);
}

export async function POST(req: NextRequest) {
  let user: any;
  try { user = await currentUser(req); }
  catch (error: any) { return NextResponse.json({ ok: false, error: error.message || "Sesi akun tidak valid." }, { status: 401 }); }

  const body = await req.json().catch(() => ({}));
  let payload: Seedance26FlashPayload;
  try { payload = inputPayload(body); }
  catch (error: any) { return NextResponse.json({ ok: false, error: error.message || "Input belum sesuai." }, { status: 400 }); }

  const media = [...(payload.images || []), ...(payload.videos || []), ...(payload.audios || [])];
  if (media.some(url => !validOwnedMedia(url, user.id))) {
    return NextResponse.json({ ok: false, error: "File referensi tidak valid. Unggah ulang file yang dipilih." }, { status: 400 });
  }

  const db = dbAdmin();
  const resolution = payload.resolution;
  let cost = 0;
  try { cost = await getSeedance26FlashPrice(resolution); }
  catch { return NextResponse.json({ ok: false, error: "Harga model belum dapat diverifikasi. Silakan coba kembali." }, { status: 503 }); }
  const [{ data: visibilitySetting, error: visibilityError }, { data: priceSetting, error: priceSettingError }] = await Promise.all([
    db.from("model_visibility_settings").select("is_enabled").eq("model_id", "sml:seedance26_flash").maybeSingle(),
    db.from("model_price_settings").select("price_idr").eq("model_id", "sml:seedance26_flash:" + resolution).maybeSingle()
  ]);
  if (visibilityError || priceSettingError) return NextResponse.json({ ok: false, error: "Pengaturan model belum dapat diverifikasi." }, { status: 503 });
  if (visibilitySetting?.is_enabled === false) return NextResponse.json({ ok: false, error: "Model ini sedang tidak tersedia." }, { status: 404 });
  const configuredRetail = Number(priceSetting?.price_idr);
  const retail = priceSetting && Number.isSafeInteger(configuredRetail) && configuredRetail >= 0 ? configuredRetail : Number(SEEDANCE26_FLASH_MODEL.retailPriceIdr);
  const idem = String(req.headers.get("Idempotency-Key") || body.idempotency_key || crypto.randomUUID()).slice(0, 120);
  const { data: old, error: oldError } = await db.from("generation_jobs")
    .select("id,status,customer_price_idr").eq("user_id", user.id).eq("provider", PROVIDER)
    .eq("request_idempotency_key", idem).maybeSingle();
  if (oldError) return NextResponse.json({ ok: false, error: "Status permintaan belum dapat diperiksa." }, { status: 503 });
  if (old) return NextResponse.json({ ok: true, job_id: old.id, status: old.status, price_idr: old.customer_price_idr, duplicate: true }, { status: 200 });

  const isAdmin = user.is_admin === true;
  const customerPrice = isAdmin ? 0 : retail;
  const reference = isAdmin ? null : "kupe-seedance26-" + user.id + "-" + idem;
  const now = new Date().toISOString();
  const { data: job, error: insertError } = await db.from("generation_jobs").insert({
    user_id: user.id, source: user._telegram ? "telegram" : "website", provider: PROVIDER,
    model: SEEDANCE26_FLASH_MODEL.label, model_mode: "video", status: "submitted",
    prompt: payload.prompt, duration_seconds: payload.duration, aspect_ratio: payload.aspect_ratio,
    resolution: payload.resolution, reference_files: { images: payload.images || [], videos: payload.videos || [], audios: payload.audios || [], owner_id: user.id },
    generation_options: { model_id: SEEDANCE26_FLASH_MODEL.id, provider_type: SEEDANCE26_FLASH_MODEL.apiType, ...payload, request_payload: payload, progress: 1, started_at: now, progress_source: "estimated" },
    request_idempotency_key: idem, customer_price_idr: customerPrice, provider_cost_idr: cost, token_reference: reference
  }).select("id").single();
  if (insertError || !job) return NextResponse.json({ ok: false, error: "Permintaan belum dapat disimpan." }, { status: 500 });

  let charged = false;
  try {
    if (!isAdmin) {
      const { error } = await db.rpc("charge_rupiah", { p_user_id: user.id, p_reference_id: reference, p_amount_idr: customerPrice, p_description: "Generate video KAZAMA AI" });
      if (error) {
        await db.from("generation_jobs").update({ status: "failed", error_message: "Saldo tidak cukup." }).eq("id", job.id);
        return NextResponse.json({ ok: false, error: "Saldo Rupiah tidak cukup. Silakan isi saldo terlebih dahulu." }, { status: 402 });
      }
      charged = true;
    }
    const submitted = await submitSeedance26Flash(payload, idem);
    await db.from("generation_jobs").update({
      provider_job_id: submitted.jobId, provider_task_id: submitted.jobId, status: "processing",
      updated_at: new Date().toISOString()
    }).eq("id", job.id);
    return NextResponse.json({ ok: true, job_id: job.id, status: "processing", price_idr: customerPrice }, { status: 201 });
  } catch (error: any) {
    const status = Number((error as any)?.status || 0);
    const uncertain = error?.name === "TimeoutError" || error?.name === "AbortError" || status >= 500;
    if (uncertain) {
      await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "processing", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
    }
    if (charged && reference) {
      const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: reference, p_reason: "Pengembalian biaya generate video" });
      if (refundError) console.error("[KAZAMA] Seedance 2.6 Flash refund needs review", refundError.message);
    }
    await db.from("generation_jobs").update({ status: "failed", error_message: seedance26FlashCustomerError(error), updated_at: new Date().toISOString() }).eq("id", job.id);
    return NextResponse.json({ ok: false, error: seedance26FlashCustomerError(error) }, { status: status === 402 ? 402 : 502 });
  }
}

export async function GET(req: NextRequest) {
  let user: any;
  try { user = await currentUser(req); }
  catch (error: any) { return NextResponse.json({ ok: false, error: error.message || "Sesi akun tidak valid." }, { status: 401 }); }
  const id = String(req.nextUrl.searchParams.get("id") || "");
  if (!id) return NextResponse.json({ ok: false, error: "ID tugas tidak valid." }, { status: 400 });
  const db = dbAdmin();
  const { data: job, error } = await db.from("generation_jobs")
    .select("id,user_id,provider_job_id,provider_task_id,status,result_url,generation_options,reference_files,created_at,token_reference,request_idempotency_key,error_message")
    .eq("id", id).eq("user_id", user.id).eq("provider", PROVIDER).maybeSingle();
  if (error || !job) return NextResponse.json({ ok: false, error: "Tugas tidak ditemukan." }, { status: 404 });
  if (job.status === "succeeded" && job.result_url) return NextResponse.json({ ok: true, job: { id, status: "succeeded", progress: 100, url: "/api/seedance26-flash/result?id=" + encodeURIComponent(id) } });
  if (job.status === "failed") return NextResponse.json({ ok: true, job: { id, status: "failed", progress: 99, error: job.error_message || "Video belum berhasil diproses." } });

  let remoteId = String(job.provider_job_id || job.provider_task_id || "");
  if (!remoteId && job.generation_options?.request_payload) {
    // The idempotency key is retained so an uncertain submission can be safely reconciled.
    try {
      const replay = await submitSeedance26Flash(job.generation_options.request_payload, String(job.request_idempotency_key || ""));
      remoteId = replay.jobId;
      await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing" }).eq("id", id);
    } catch {
      return NextResponse.json({ ok: true, job: { id, status: "processing", progress: progressFor(job), pending_confirmation: true } });
    }
  }
  if (!remoteId) return NextResponse.json({ ok: true, job: { id, status: "processing", progress: progressFor(job), pending_confirmation: true } });

  try {
    const remote = await getSeedance26FlashStatus(remoteId);
    if (DONE.has(String(remote.status).toLowerCase()) && remote.outputUrl) {
      const output = safeOutputUrl(remote.outputUrl);
      if (!output) throw new Error("Invalid result URL");
      const now = new Date().toISOString();
      const { error: updateError } = await db.from("generation_jobs").update({
        status: "succeeded", result_url: output, error_message: null,
        generation_options: { ...job.generation_options, provider_result_url: output, progress: 100, progress_source: "provider", provider_completed_at: now },
        updated_at: now
      }).eq("id", id).eq("user_id", user.id);
      if (updateError) throw updateError;
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id, status: "succeeded", progress: 100, url: "/api/seedance26-flash/result?id=" + encodeURIComponent(id) } });
    }
    if (FAILED.has(String(remote.status).toLowerCase())) {
      const reason = "Video belum berhasil diproses. Silakan periksa input dan coba kembali.";
      const { data: transition, error: transitionError } = await db.from("generation_jobs").update({
        status: "failed", error_message: reason, updated_at: new Date().toISOString()
      }).eq("id", id).eq("user_id", user.id).not("status", "in", "(failed,succeeded,completed)").select("token_reference").maybeSingle();
      if (transitionError) throw transitionError;
      if (transition?.token_reference) {
        const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video" });
        if (refundError) console.error("[KAZAMA] Seedance 2.6 Flash refund needs review", refundError.message);
      }
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id, status: "failed", progress: 99, error: reason } });
    }
    const progress = Math.min(99, Math.max(Number(job.generation_options?.progress || 1), progressFor(job)));
    await db.from("generation_jobs").update({
      status: "processing",
      generation_options: { ...job.generation_options, progress, progress_updated_at: new Date().toISOString(), progress_source: "estimated", last_provider_status: remote.status },
      updated_at: new Date().toISOString()
    }).eq("id", id);
    return NextResponse.json({ ok: true, job: { id, status: "processing", progress } });
  } catch {
    return NextResponse.json({ ok: true, job: { id, status: "processing", progress: progressFor(job) } });
  }
}
