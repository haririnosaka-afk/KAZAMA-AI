import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { getCreatorModel, getCreatorPrice } from "@/lib/kupe/sml-catalog";
import { verifyUniverseUploadToken } from "@/lib/universeai-upload-token";
import { cleanupProviderInputFiles, migrateProviderInputUrl } from "@/lib/provider-input-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
const DONE = new Set(["done", "completed", "complete", "success", "succeeded", "finished"]);
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "rejected"]);

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan belum siap.");
  return createClient(url, key, { auth: { persistSession: false } });
}
async function currentUser(req?: NextRequest) {
  const secret = String(req?.headers.get("x-kazama-internal-secret") || "");
  const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const telegramId = Number(req?.headers.get("x-kazama-telegram-user-id") || 0);
  if (expected && secret === expected && Number.isSafeInteger(telegramId) && telegramId > 0) {
    const db = adminDb();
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
  const { data: profile } = await adminDb().from("profiles").select("is_admin").eq("id", data.user.id).maybeSingle();
  return { ...data.user, is_admin: profile?.is_admin === true || String(data.user.email || "").toLowerCase() === String(process.env.KAZAMA_ADMIN_EMAIL || "").toLowerCase(), _telegram: false };
}
function apiKey() {
  const key = String(process.env.SML_API_KEY || "").trim();
  if (!key) throw new Error("Fitur video belum siap digunakan. Silakan hubungi admin.");
  return key;
}
async function providerRequest(path: string, init: RequestInit = {}, timeoutMs = 25000) {
  const key = apiKey();
  const headers = new Headers(init.headers || {});
  headers.set("Accept", "application/json");
  headers.set("X-SML-Key", key);
  const response = await fetch(API_BASE + path, {
    ...init,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });
  const raw = await response.text();
  let payload: any = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok || payload?.ok === false) {
    const error = new Error(String(payload?.message || payload?.error || "Permintaan video belum berhasil."));
    (error as any).status = response.status;
    (error as any).reason = String(payload?.reason || payload?.error || "");
    throw error;
  }
  return payload;
}
function providerJobId(payload: any) {
  return String(payload?.job_id || payload?.data?.job_id || payload?.job?.job_id || "");
}
function outputUrl(payload: any) {
  const candidates = [payload?.output_url, payload?.data?.output_url, payload?.result?.output_url, payload?.data?.result?.output_url];
  const value = candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item));
  return value ? String(value) : "";
}
function cleanInputPaths(references: any) {
  const urls = [
    ...(Array.isArray(references?.images) ? references.images : []),
    ...(Array.isArray(references?.videos) ? references.videos : []),
    ...(Array.isArray(references?.audios) ? references.audios : [])
  ];
  return [...new Set(urls.flatMap((raw) => {
    try {
      const url = new URL(String(raw));
      const marker = "/storage/v1/object/sign/universeai-inputs/";
      const index = url.pathname.indexOf(marker);
      if (index < 0) return [];
      const path = decodeURIComponent(url.pathname.slice(index + marker.length));
      return path.includes("/kupe-sml/") && !path.split("/").includes("..") ? [path] : [];
    } catch { return []; }
  }))];
}
async function cleanupInputs(db: any, references: any) {
  await cleanupProviderInputFiles(db, references);
}
function estimateProgress(job: any) {
  const start = Date.parse(String(job.generation_options?.started_at || job.created_at || ""));
  const elapsed = Math.max(0, (Date.now() - (Number.isFinite(start) ? start : Date.now())) / 1000);
  const duration = Number(job.duration_seconds || 30);
  const expected = 120;
  return Math.min(99, Math.max(1, 1 + Math.floor(elapsed / expected * 98)));
}
function safeCustomerError(error: any) {
  const status = Number(error?.status || 0);
  const reason = String(error?.reason || "").toLowerCase();
  if (status === 402 || reason.includes("insufficient_balance")) return "Saldo Rupiah tidak mencukupi. Silakan isi saldo terlebih dahulu.";
  if (status === 403 || reason.includes("model_not_allowed")) return "Model ini sedang belum tersedia untuk akun. Silakan hubungi admin.";
  if (status === 429) return "Permintaan sedang ramai. Tunggu sebentar lalu coba kembali.";
  if (status === 400) return "Input belum sesuai ketentuan model. Periksa prompt dan file referensi.";
  return safeProviderFailureMessage({ message: error?.message, reason: error?.reason });
}
function fallbackProviderFailureMessage(raw:string) {
  const value=String(raw||"").toLowerCase();
  if(/copyright|intellectual property|hak cipta|trademark/.test(value))return "Video belum berhasil diproses oleh KAZAMA AI. Foto atau prompt terindikasi terkait hak cipta atau kepemilikan konten.";
  if(/maintenance|temporarily unavailable|service unavailable|under maintenance|503|overload/.test(value))return "Layanan video KAZAMA AI sedang mengalami gangguan sementara. Silakan coba kembali nanti.";
  if(/moderation|content.?policy|safety.?filter|blocked.?content|unsafe.?content|policy.?violation|nsfw|prohibited|inappropriate/.test(value))return "Video belum berhasil diproses oleh KAZAMA AI. Materi yang dikirim tidak lolos pemeriksaan konten.";
  return "Video belum berhasil diproses oleh KAZAMA AI. Terjadi kendala saat pemrosesan. Silakan coba kembali nanti.";
}
function safeProviderFailureMessage(payload:any) {
  const candidates=[payload?.error_message,payload?.message,payload?.error,payload?.reason,payload?.data?.error_message,payload?.data?.message,payload?.data?.error,payload?.data?.reason,payload?.result?.message,payload?.result?.error];
  const raw=String(candidates.find(value=>typeof value==="string"&&value.trim())||"").trim().slice(0,1000);
  if(!raw)return fallbackProviderFailureMessage("");
  return fallbackProviderFailureMessage(raw);
}
function isUncertainSubmissionError(error: any) {
  const status = Number(error?.status || 0);
  const reason = String(error?.reason || "").toLowerCase();
  return error?.name === "TimeoutError" || error?.name === "AbortError" || status >= 500
    || (status === 409 && reason.includes("duplicate_in_progress"));
}

function readSmlPrice(payload: any, type: string, resolution: string) {
  const prices = payload?.prices ?? payload?.data?.prices;
  const raw = prices?.[type]?.[resolution];
  const value = typeof raw === "number" ? raw : Number(String(raw ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function normalizeSmlType(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function collectSmlTypeValues(value: any, output: string[] = [], depth = 0): string[] {
  if (depth > 6 || value == null) return output;
  if (typeof value === "string") {
    if (value.trim()) output.push(value.trim());
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSmlTypeValues(item, output, depth + 1);
    return output;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (["type", "id", "name", "model", "model_type", "slug", "key"].includes(key.toLowerCase()) && typeof item === "string") {
        output.push(item.trim());
      } else if (typeof item === "object" && item !== null) {
        collectSmlTypeValues(item, output, depth + 1);
      }
    }
  }
  return output;
}

async function isModelEnabled(type: string) {
  try {
    const data = await providerRequest("/types", {}, 12000);
    const list = data?.types ?? data?.data?.types ?? data?.available_types ?? data?.data?.available_types
      ?? data?.models ?? data?.data?.models;
    if (Array.isArray(list)) {
      const values = collectSmlTypeValues(list);
      // If the endpoint returned an unfamiliar item shape, do not block a valid
      // model locally; /render remains the authoritative permission check.
      if (!values.length) {
        console.warn("[KAZAMA SML] model list shape is unfamiliar; deferring permission check to render", { modelType: type });
        return true;
      }
      const wanted = normalizeSmlType(type);
      const enabled = values.some((value) => normalizeSmlType(value) === wanted);
      console.info("[KAZAMA SML] model availability checked", { modelType: type, available: enabled, listedTypes: values.length });
      return enabled;
    }
    if (list && typeof list === "object") {
      const keys = Object.keys(list);
      if (!keys.length) return true;
      const wanted = normalizeSmlType(type);
      const enabled = keys.some((key) => normalizeSmlType(key) === wanted && list[key] !== false);
      console.info("[KAZAMA SML] model availability checked", { modelType: type, available: enabled, listedTypes: keys.length });
      return enabled;
    }
    console.warn("[KAZAMA SML] model list missing from /types response; deferring permission check to render", { modelType: type });
    return true;
  } catch (error: any) {
    console.warn("[KAZAMA SML] model availability check could not be completed; continuing to submission", { modelType: type, status: Number(error?.status || 0), message: String(error?.message || "unknown") });
    return true;
  }
}

export async function POST(req: NextRequest) {
  console.info("[KAZAMA SML] generate request received");
  let user: any;
  try { user = await currentUser(req); } catch (error: any) {
    console.warn("[KAZAMA SML] request authentication failed", { message: String(error?.message || "unknown") });
    return NextResponse.json({ ok: false, error: "Sesi akun tidak valid. Silakan masuk kembali ke KAZAMA AI." }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const model = getCreatorModel(String(body.model || ""));
  console.info("[KAZAMA SML] request authenticated", { model: model?.id || "unknown", source: user._telegram ? "telegram" : "website" });
  if (!model) return NextResponse.json({ ok: false, error: "Model tidak ditemukan." }, { status: 400 });
  const prompt = String(body.prompt || "").trim();
  const duration = Number(body.duration);
  const resolution = String(body.resolution || "");
  const aspect = String(body.aspect_ratio || model.defaultAspect || "9:16");
  let images = Array.isArray(body.images) ? body.images.map(String) : [];
  let videos = Array.isArray(body.videos) ? body.videos.map(String) : [];
  let audios = Array.isArray(body.audios) ? body.audios.map(String) : [];
  const catalogPrice = getCreatorPrice(model, resolution);
  if (!prompt || prompt.length > model.promptMax) return NextResponse.json({ ok: false, error: "Prompt wajib diisi dan harus sesuai batas karakter." }, { status: 400 });
  if (!model.durations.includes(duration) || !model.qualities.includes(resolution as "480p" | "720p" | "1080p") || !catalogPrice.cost || !catalogPrice.retail) {
    return NextResponse.json({ ok: false, error: "Pilihan durasi atau kualitas tidak tersedia." }, { status: 400 });
  }
  if (!model.aspectRatios.includes(aspect)) return NextResponse.json({ ok: false, error: "Rasio video tidak tersedia." }, { status: 400 });
  if (images.length > model.maxImages || videos.length > model.maxVideos || audios.length > model.maxAudios || images.length < Number(model.minImages || 0)) {
    return NextResponse.json({ ok: false, error: "Jumlah file referensi tidak sesuai ketentuan model." }, { status: 400 });
  }
  if (model.id === "wan30_premium" && images.length < 1) return NextResponse.json({ ok: false, error: "Model ini memerlukan minimal satu foto referensi." }, { status: 400 });
  for (const raw of [...images, ...videos, ...audios]) {
    try {
      const parsed = new URL(raw);
      const key = String(parsed.searchParams.get("key") || "");
      const access = String(parsed.searchParams.get("access") || "");
      const validSyln = parsed.protocol === "https:" && parsed.hostname === "kazamaai.my.id" &&
        parsed.pathname === "/api/media/input" && parsed.searchParams.get("kind") === "kupe-sml" &&
        key.startsWith("inputs/" + user.id + "/kupe-sml/") &&
        verifyUniverseUploadToken(access, user.id, key, "kupe-sml");
      const marker = "/storage/v1/object/sign/universeai-inputs/";
      const storageOrigin = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).origin;
      const path = parsed.pathname.includes(marker) ? decodeURIComponent(parsed.pathname.slice(parsed.pathname.indexOf(marker) + marker.length)) : "";
      const validLegacy = parsed.protocol === "https:" && parsed.origin === storageOrigin &&
        path.startsWith(user.id + "/kupe-sml/") && !path.split("/").includes("..");
      if (!validSyln && !validLegacy) throw new Error();
    } catch { return NextResponse.json({ ok: false, error: "File referensi tidak valid. Unggah ulang file yang dipilih." }, { status: 400 }); }
  }
  try {
    const allRefs = [...images, ...videos, ...audios];
    const migrated = await Promise.all(allRefs.map((value) => migrateProviderInputUrl(String(user.id), "kupe-sml", value)));
    images = migrated.slice(0, images.length);
    videos = migrated.slice(images.length, images.length + videos.length);
    audios = migrated.slice(images.length + videos.length);
  } catch {
    await cleanupInputs(adminDb(), { images, videos, audios });
    return NextResponse.json({ ok: false, error: "File referensi belum dapat disiapkan. Silakan unggah ulang." }, { status: 502 });
  }
  const db = adminDb();
  try { apiKey(); } catch (error: any) {
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Layanan video KAZAMA AI belum siap digunakan. Silakan coba kembali nanti." }, { status: 503 });
  }
  const visibilityKey = "sml:" + model.id;
  const settingsKey = visibilityKey + ":" + resolution;
  const [{ data: visibilitySetting, error: visibilityError }, { data: priceSetting, error: priceSettingError }] = await Promise.all([
    db.from("model_visibility_settings").select("is_enabled").eq("model_id", visibilityKey).maybeSingle(),
    db.from("model_price_settings").select("price_idr").eq("model_id", settingsKey).maybeSingle()
  ]);
  if (visibilityError || priceSettingError) {
    console.error("[KAZAMA SML] model settings lookup failed", { visibilityError: visibilityError?.message || null, priceSettingError: priceSettingError?.message || null });
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Pengaturan model belum dapat diverifikasi. Coba kembali." }, { status: 503 });
  }
  if (visibilitySetting?.is_enabled === false) {
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Model ini sedang tidak tersedia." }, { status: 404 });
  }
  const modelListed = await isModelEnabled(model.apiType);
  if (!modelListed) {
    // /types is informational and may use aliases or a different response shape.
    // Do not silently reject here; /render is the authoritative permission check.
    console.warn("[KAZAMA SML] model not matched in /types; deferring to render permission check", { model: model.id });
  }
  const configuredPrice = Number(priceSetting?.price_idr);
  const retailPrice = priceSetting && Number.isSafeInteger(configuredPrice) && configuredPrice >= 0 ? configuredPrice : catalogPrice.retail;
  let providerCost = catalogPrice.cost;
  if (model.id === "seedance26_flash_vip") {
    try {
      const pricePayload = await providerRequest("/prices", {}, 12000);
      providerCost = readSmlPrice(pricePayload, "seedance-2.6-flash", resolution);
      if (!providerCost) throw new Error("Harga model tidak tersedia pada daftar harga akun.");
    } catch (error: any) {
      console.error("[KAZAMA SML] Seedance 2.6 Flash price lookup failed", { status: Number(error?.status || 0) });
      await cleanupInputs(db, { images, videos, audios });
      return NextResponse.json({ ok: false, error: "Harga model belum dapat diverifikasi. Silakan coba kembali." }, { status: 503 });
    }
  }
  const price = { cost: providerCost, retail: retailPrice };
  const idem = String(req.headers.get("Idempotency-Key") || body.idempotency_key || crypto.randomUUID()).slice(0, 120);
  const { data: old } = await db.from("generation_jobs").select("id,provider_job_id,status,token_reference,customer_price_idr").eq("user_id", user.id).eq("provider", "kupe_sml").eq("request_idempotency_key", idem).maybeSingle();
  if (old) return NextResponse.json({ ok: true, job_id: old.id, status: old.status === "submission_unknown" ? "processing" : old.status, price_idr: old.customer_price_idr, duplicate: true }, { status: old.status === "submission_unknown" ? 202 : 200 });
  const expectedPrice = body.expected_price_idr === undefined ? null : Number(body.expected_price_idr);
  if (expectedPrice !== null && (!Number.isSafeInteger(expectedPrice) || expectedPrice !== retailPrice)) {
    return NextResponse.json({ ok: false, error: "Harga model berubah. Periksa harga terbaru lalu konfirmasi kembali sebelum membuat video." }, { status: 409 });
  }

  const { data: profile } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  const isAdmin = profile?.is_admin === true || String(user.email || "").toLowerCase() === String(process.env.KAZAMA_ADMIN_EMAIL || "").toLowerCase();
  const customerPrice = isAdmin ? 0 : price.retail;
  const reference = isAdmin ? null : "kupe-sml-" + user.id + "-" + idem;
  const providerPayload = { type: model.apiType, prompt, duration, resolution, aspect_ratio: aspect, ...(images.length ? { images } : {}), ...(videos.length ? { videos } : {}), ...(audios.length ? { audios } : {}) };
  const now = new Date().toISOString();
  console.info("[KAZAMA SML] saving generation job", { model: model.id, source: user._telegram ? "telegram" : "website" });
  const { data: job, error: insertError } = await db.from("generation_jobs").insert({
    user_id: user.id, source: user._telegram ? "telegram" : "website", provider: "kupe_sml", model: model.label, model_mode: "video",
    status: "submitted", prompt, duration_seconds: duration, aspect_ratio: aspect, resolution,
    reference_files: { images, videos, audios },
    generation_options: { model_id: model.id, provider_type: model.apiType, duration, resolution, aspect_ratio: aspect, request_payload: providerPayload, progress: 1, started_at: now, progress_source: "estimated" },
    request_idempotency_key: idem, customer_price_idr: customerPrice, provider_cost_idr: price.cost, token_reference: reference
  }).select("id").single();
  if (insertError || !job) {
    console.error("[KAZAMA SML] generation job insert failed", insertError?.message || "No job returned");
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Permintaan belum dapat disimpan. Silakan coba kembali." }, { status: 500 });
  }
  console.info("[KAZAMA SML] generation job saved", { jobId: job.id, model: model.id });

  let charged = false;
  try {
    if (!isAdmin) {
      const { error } = await db.rpc("charge_rupiah", { p_user_id: user.id, p_reference_id: reference, p_amount_idr: customerPrice, p_description: "Generate video KAZAMA AI" });
      if (error) {
        await db.from("generation_jobs").update({ status: "failed", error_message: "Saldo tidak cukup." }).eq("id", job.id);
        await cleanupInputs(db, { images, videos, audios });
        return NextResponse.json({ ok: false, error: "Saldo Rupiah tidak cukup. Silakan isi saldo terlebih dahulu." }, { status: 402 });
      }
      charged = true;
    }
    let result: any;
    console.info("[KAZAMA SML] submitting generation request", { model: model.id, jobId: job.id });
    try {
      result = await providerRequest("/render", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idem }, body: JSON.stringify(providerPayload) }, 45000);
    } catch (firstError: any) {
      const uncertain = isUncertainSubmissionError(firstError);
      if (uncertain) {
        try { result = await providerRequest("/render", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idem }, body: JSON.stringify(providerPayload) }, 45000); }
        catch (secondError: any) {
          const stillUncertain = isUncertainSubmissionError(secondError);
          if (stillUncertain) {
            await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
            return NextResponse.json({ ok: true, job_id: job.id, status: "processing", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
          }
          throw secondError;
        }
      } else throw firstError;
    }
    const remoteId = providerJobId(result);
    console.info("[KAZAMA SML] submission response received", { model: model.id, jobId: job.id, hasRemoteId: Boolean(remoteId) });
    if (!remoteId) {
      await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "processing", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
    }
    await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", updated_at: new Date().toISOString() }).eq("id", job.id);
    return NextResponse.json({ ok: true, job_id: job.id, status: "processing", price_idr: customerPrice }, { status: 201 });
  } catch (error: any) {
    const status = Number(error?.status || 0);
    console.error("[KAZAMA SML] generation submission failed", { model: model.id, status, reason: String(error?.reason || ""), message: String(error?.message || "unknown") });
    const uncertain = isUncertainSubmissionError(error);
    if (uncertain) {
      await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "processing", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
    }
    if (charged && reference) {
      const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: reference, p_reason: "Pengembalian biaya generate video" });
      if (refundError) console.error("[KAZAMA] Creator refund needs review", refundError.message);
    }
    await db.from("generation_jobs").update({ status: "failed", error_message: safeCustomerError(error), updated_at: new Date().toISOString() }).eq("id", job.id);
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: safeCustomerError(error) }, { status: status === 402 ? 402 : 502 });
  }
}

export async function GET(req: NextRequest) {
  let user: any;
  try { user = await currentUser(req); } catch (error: any) {
    return NextResponse.json({ ok: false, error: "Sesi akun tidak valid. Silakan masuk kembali ke KAZAMA AI." }, { status: 401 });
  }
  const id = String(req.nextUrl.searchParams.get("id") || "");
  if (!id) return NextResponse.json({ ok: false, error: "ID tugas tidak valid." }, { status: 400 });
  const db = adminDb();
  const { data: job, error } = await db.from("generation_jobs")
    .select("id,user_id,provider_job_id,provider_task_id,status,result_url,model,generation_options,reference_files,created_at,duration_seconds,token_reference,request_idempotency_key,error_message")
    .eq("id", id).eq("user_id", user.id).eq("provider", "kupe_sml").maybeSingle();
  if (error || !job) return NextResponse.json({ ok: false, error: "Tugas tidak ditemukan." }, { status: 404 });
  if (job.status === "succeeded" && job.result_url) return NextResponse.json({ ok: true, job: { id: job.id, status: "succeeded", progress: 100, url: "/api/creator/result?id=" + encodeURIComponent(job.id) } });
  if (job.status === "failed") return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 0, error: safeCustomerError({ message: job.error_message }) } });

  let remoteId = String(job.provider_job_id || job.provider_task_id || "");
  const options = job.generation_options || {};
  if (!remoteId && options.request_payload) {
    try {
      const replay = await providerRequest("/render", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": String(job.request_idempotency_key || "") }, body: JSON.stringify(options.request_payload) }, 30000);
      remoteId = providerJobId(replay);
      if (remoteId) await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", updated_at: new Date().toISOString() }).eq("id", job.id);
    } catch {
      return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress: estimateProgress(job), pending_confirmation: true } });
    }
  }
  if (!remoteId) return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress: estimateProgress(job), pending_confirmation: true } });

  try {
    const remote = await providerRequest("/status/" + encodeURIComponent(remoteId), {}, 25000);
    const status = String(remote?.status || remote?.data?.status || "processing").toLowerCase();
    const url = outputUrl(remote);
    if (DONE.has(status) && url) {
      const now = new Date().toISOString();
      const nextOptions = { ...options, provider_result_url: url, result_storage_path: null, progress: 100, progress_source: "provider", provider_completed_at: now };
      const { error: updateError } = await db.from("generation_jobs").update({ status: "succeeded", result_url: url, error_message: null, generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("user_id", user.id);
      if (updateError) throw updateError;
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "succeeded", progress: 100, url: "/api/creator/result?id=" + encodeURIComponent(job.id) } });
    }
    if (DONE.has(status) && !url) {
      const confirmations = Number(options.completed_without_output_checks || 0) + 1;
      if (confirmations < 3) {
        const nextOptions = { ...options, completed_without_output_checks: confirmations, last_provider_status: status, progress: 99, progress_source: "estimated" };
        await db.from("generation_jobs").update({ status: "processing", generation_options: nextOptions, updated_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", user.id);
        return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress: 99, pending_output: true } });
      }
      const reason = "Video belum berhasil disiapkan. Hasil belum tersedia. Biaya akan dikembalikan jika sudah terpotong.";
      const { data: transition, error: transitionError } = await db.from("generation_jobs")
        .update({ status: "failed", error_message: reason, updated_at: new Date().toISOString() })
        .eq("id", job.id).eq("user_id", user.id).not("status", "in", "(failed,succeeded,completed)")
        .select("token_reference").maybeSingle();
      if (transitionError) throw transitionError;
      if (transition?.token_reference) {
        const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video" });
        if (refundError) console.error("[KAZAMA] Creator refund needs review", refundError.message);
      }
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 0, error: reason } });
    }
    if (FAILED.has(status)) {
      const reason = safeProviderFailureMessage(remote);
      const { data: transition, error: transitionError } = await db.from("generation_jobs")
        .update({ status: "failed", error_message: reason, updated_at: new Date().toISOString() })
        .eq("id", job.id).eq("user_id", user.id).not("status", "in", "(failed,succeeded,completed)")
        .select("token_reference").maybeSingle();
      if (transitionError) throw transitionError;
      if (transition?.token_reference) {
        const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video" });
        if (refundError) console.error("[KAZAMA] Creator refund needs review", refundError.message);
      }
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 99, error: reason } });
    }
    const progress = Math.min(99, Math.max(Number(options.progress || 1), estimateProgress(job)));
    await db.from("generation_jobs").update({ status: "processing", generation_options: { ...options, progress, progress_updated_at: new Date().toISOString(), progress_source: "estimated", last_provider_status: status }, updated_at: new Date().toISOString() }).eq("id", job.id);
    return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress } });
  } catch {
    return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress: estimateProgress(job) } });
  }
}
