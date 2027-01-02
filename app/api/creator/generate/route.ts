import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { getCreatorModel, getCreatorPrice } from "@/lib/kupe/sml-catalog";
import { isOperationalStockError, OPERATIONAL_STOCK_UNAVAILABLE_MESSAGE } from "@/lib/operational-stock-status";
import { verifyUniverseUploadToken } from "@/lib/universeai-upload-token";
import { cleanupProviderInputFiles, migrateProviderInputUrl } from "@/lib/provider-input-storage";
import { readBoundedVideoResponse, storeRemoteVideoInSyln, storeSylnVideo } from "@/lib/video-result-storage";
import { submitUnifiedVideo, recoverUnifiedVideoReceipt, getUnifiedVideoTask, getUnifiedVideoCapabilities, getUnifiedVideoAllowedModels, downloadUnifiedVideo } from "@/lib/kupe/unified-video-transport";
import { deliverSmlTelegramVideo } from "@/lib/sml-video-delivery";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
const DONE = new Set(["done", "completed", "complete", "success", "succeeded", "finished"]);
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "rejected"]);
const SML_STATUS_POLL_INTERVAL_MS = 30_000;
const SML_RENDER_TIMEOUT_MS = 90_000;
const PROVIDER_ISSUE_TEXT = "Layanan video sedang mengalami gangguan. Pekerjaan tetap tersimpan dan akan diperiksa kembali otomatis.";
function providerCheckIssue(error: any) {
  const status = Number(error?.status || 0);
  const detail = String(error?.message || error?.reason || "").toLowerCase();
  return status === 408 || status === 425 || status === 429 || status >= 500 ||
    error?.name === "TimeoutError" || error?.name === "AbortError" ||
    /maintenance|maintainance|temporarily unavailable|service unavailable|overload|offline|gateway|fetch failed|network error/.test(detail);
}
function knownActiveProviderStatus(status: string) {
  return ["queued", "pending", "submitted", "accepted", "processing", "running", "in_progress", "in-progress"].includes(status);
}
function providerJobOverdue(createdAt: string) {
  const started = Date.parse(String(createdAt || ""));
  return Number.isFinite(started) && Date.now() - started > 2 * 60 * 60 * 1000;
}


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
    (error as any).reason = /maintenance|maintainance|temporarily unavailable|service unavailable|under maintenance/i.test(String(payload?.message || payload?.error || payload?.reason || "")) ? "PROVIDER_MAINTENANCE" : String(payload?.reason || payload?.error || "");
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
  // Estimated progress deliberately stops below completion; only a verified provider result may reach 100%.
  return Math.min(90, Math.max(1, 1 + Math.floor(elapsed / expected * 89)));
}
function safeCustomerError(error: any) {
  const status = Number(error?.status || 0);
  const reason = String(error?.reason || "").toLowerCase();
  if (isOperationalStockError(error) || status === 402 || reason.includes("insufficient_balance")) return OPERATIONAL_STOCK_UNAVAILABLE_MESSAGE;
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
  if (/maintenance|maintainance|temporarily_unavailable|service_unavailable|provider_offline/.test(reason)) return false;
  return error?.name === "TimeoutError" || error?.name === "AbortError" || status >= 500
    || (status === 409 && reason.includes("duplicate_in_progress"));
}

function readSmlPrice(payload: any, type: string, resolution: string) {
  const prices = payload?.prices ?? payload?.data?.prices;
  const raw = prices?.[type]?.[resolution];
  const value = typeof raw === "number" ? raw : Number(String(raw ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export async function POST(req: NextRequest) {
  console.info("[KAZAMA] generate request received");
  let user: any;
  try { user = await currentUser(req); } catch (error: any) {
    console.warn("[KAZAMA] Request authentication failed");
    return NextResponse.json({ ok: false, error: "Sesi akun tidak valid. Silakan masuk kembali ke KAZAMA AI." }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const model = getCreatorModel(String(body.model || ""));
  console.info("[KAZAMA] request authenticated", { model: model?.id || "unknown", source: user._telegram ? "telegram" : "website" });
  if (!model) return NextResponse.json({ ok: false, error: "Model tidak ditemukan." }, { status: 400 });
   const prompt = String(body.prompt || "").trim();
  const duration = Number(body.duration);
  const resolution = String(body.resolution || "");
  const aspect = String(body.aspect_ratio || model.defaultAspect || "9:16");
  let images: string[] = Array.isArray(body.images) ? body.images.map(String) : [];
  let videos: string[] = Array.isArray(body.videos) ? body.videos.map(String) : [];
  let audios: string[] = Array.isArray(body.audios) ? body.audios.map(String) : [];
  const videoReferenceDurations = Array.isArray(body.video_reference_durations) ? body.video_reference_durations.map(Number) : [];
  const audioReferenceDurations = Array.isArray(body.audio_reference_durations) ? body.audio_reference_durations.map(Number) : [];
  const catalogPrice = getCreatorPrice(model, resolution);
  if (!prompt || prompt.length > model.promptMax) return NextResponse.json({ ok: false, error: "Prompt wajib diisi dan harus sesuai batas karakter." }, { status: 400 });
  if (!model.durations.includes(duration) || !model.qualities.includes(resolution as "480p" | "720p" | "1080p") || (model.transport !== "unified" && (!catalogPrice.cost || !catalogPrice.retail))) {
    return NextResponse.json({ ok: false, error: "Pilihan durasi atau kualitas tidak tersedia." }, { status: 400 });
  }
  if (!model.aspectRatios.includes(aspect)) return NextResponse.json({ ok: false, error: "Rasio video tidak tersedia." }, { status: 400 });
  if (images.length > model.maxImages || videos.length > model.maxVideos || audios.length > model.maxAudios || images.length < Number(model.minImages || 0)) {
    return NextResponse.json({ ok: false, error: "Jumlah file referensi tidak sesuai ketentuan model." }, { status: 400 });
  }
  if (model.id === "wan30_premium" && images.length < 1) return NextResponse.json({ ok: false, error: "Model ini memerlukan minimal satu foto referensi." }, { status: 400 });
  if (model.maxVideoReferenceSecondsPerFile && videos.length && (videoReferenceDurations.length !== videos.length || videoReferenceDurations.some((value: number) => !Number.isFinite(value) || value <= 0 || value > Number(model.maxVideoReferenceSecondsPerFile)))) {
    return NextResponse.json({ ok: false, error: "Setiap video referensi harus sesuai batas durasi per file model." }, { status: 400 });
  }
  if (model.maxAudioReferenceSecondsPerFile && audios.length && (audioReferenceDurations.length !== audios.length || audioReferenceDurations.some((value: number) => !Number.isFinite(value) || value <= 0 || value > Number(model.maxAudioReferenceSecondsPerFile)))) {
    return NextResponse.json({ ok: false, error: "Setiap audio referensi harus sesuai batas durasi per file model." }, { status: 400 });
  }
  if (model.id === "seedance-2.6-flash-line-l" && audios.length > 0 && images.length === 0) {
    return NextResponse.json({ ok: false, error: "Audio referensi model ini harus disertai minimal satu foto." }, { status: 400 });
  }
  if (model.id === "muse-video-2.0-hd-v" && (
    images.length + videos.length + audios.length > 20 ||
    (videos.length > 0 && (videoReferenceDurations.length !== videos.length || videoReferenceDurations.some((value: number) => !Number.isFinite(value) || value < 4) || videoReferenceDurations.reduce((sum: number, value: number) => sum + value, 0) > 30))
  )) return NextResponse.json({ ok: false, error: "Referensi Muse harus berjumlah maksimal 20 file dan total durasi video referensi tidak boleh melebihi 30 detik." }, { status: 400 });
  for (const raw of [...images, ...videos, ...audios]) {
    try {
      const parsed = new URL(raw);
      const key = String(parsed.searchParams.get("key") || "");
      const access = String(parsed.searchParams.get("access") || "");
      const allowedNamespaces = user._telegram ? ["kupe-sml", "posbot"] : ["kupe-sml"];
      const namespace = String(parsed.searchParams.get("kind") || "");
      const validSyln = parsed.protocol === "https:" && parsed.hostname === "kazamaai.my.id" &&
        parsed.pathname === "/api/media/input" && allowedNamespaces.includes(namespace) &&
        key.startsWith("inputs/" + user.id + "/" + namespace + "/") &&
        verifyUniverseUploadToken(access, user.id, key, namespace);
      const marker = "/storage/v1/object/sign/universeai-inputs/";
      const storageOrigin = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).origin;
      const path = parsed.pathname.includes(marker) ? decodeURIComponent(parsed.pathname.slice(parsed.pathname.indexOf(marker) + marker.length)) : "";
      const validLegacy = parsed.protocol === "https:" && parsed.origin === storageOrigin &&
        allowedNamespaces.some((item) => path.startsWith(user.id + "/" + item + "/")) && !path.split("/").includes("..");
      if (!validSyln && !validLegacy) throw new Error();
    } catch { return NextResponse.json({ ok: false, error: "File referensi tidak valid. Unggah ulang file yang dipilih." }, { status: 400 }); }
  }
  try {
    const allRefs = [...images, ...videos, ...audios];
    const migrated = await Promise.all(allRefs.map((value) => {
      const parsed = new URL(String(value));
      const namespace = parsed.searchParams.get("kind") === "posbot" || parsed.pathname.includes("/posbot/") ? "posbot" : "kupe-sml";
      if (namespace === "posbot" && !user._telegram) throw new Error("Invalid reference namespace");
      return migrateProviderInputUrl(String(user.id), namespace, String(value));
    }));
    images = migrated.slice(0, images.length);
    videos = migrated.slice(images.length, images.length + videos.length);
    audios = migrated.slice(images.length + videos.length);
  } catch {
    await cleanupInputs(adminDb(), { images, videos, audios });
    return NextResponse.json({ ok: false, error: "File referensi belum dapat disiapkan. Silakan unggah ulang." }, { status: 502 });
  }
  const db = adminDb();
  if (model.transport !== "unified") {
    try { apiKey(); } catch (error: any) {
      await cleanupInputs(db, { images, videos, audios });
      return NextResponse.json({ ok: false, error: "Layanan video KAZAMA AI belum siap digunakan. Silakan coba kembali nanti." }, { status: 503 });
    }
  }
  const visibilityKey = "sml:" + model.id;
  const settingsKey = visibilityKey + ":" + resolution;
  const [{ data: visibilitySetting, error: visibilityError }, { data: priceSettingRaw, error: priceSettingError }, { data: nameSetting, error: nameError }] = await Promise.all([
    db.from("model_visibility_settings").select("is_enabled").eq("model_id", visibilityKey).maybeSingle(),
    db.from("model_price_settings").select(model.transport === "unified" ? "price_idr,provider_cost_idr" : "price_idr").eq("model_id", settingsKey).maybeSingle(),
    db.from("model_display_name_settings").select("display_name").eq("model_id", visibilityKey).maybeSingle()
  ]);
  const priceSetting: any = priceSettingRaw;
  if (visibilityError || priceSettingError || nameError) {
    console.error("[KAZAMA] model settings lookup failed", { visibilityError: Boolean(visibilityError), priceSettingError: Boolean(priceSettingError), nameSettingError: Boolean(nameError) });
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Pengaturan model belum dapat diverifikasi. Coba kembali." }, { status: 503 });
  }
  if (visibilitySetting?.is_enabled === false || (model.transport === "unified" && !visibilitySetting)) {
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Model ini sedang tidak tersedia." }, { status: 404 });
  }
  const configuredPrice = Number(priceSetting?.price_idr);
  const retailPrice = priceSetting && Number.isSafeInteger(configuredPrice) && configuredPrice >= 0 ? configuredPrice : catalogPrice.retail;
  let providerCost = 0;
  if (model.transport === "unified") {
    const configuredCost = Number(priceSetting?.provider_cost_idr);
    if (!Number.isSafeInteger(configuredCost) || configuredCost <= 0 || !Number.isSafeInteger(retailPrice) || retailPrice <= 0) {
      await cleanupInputs(db, { images, videos, audios });
      return NextResponse.json({ ok: false, error: "Harga jual dan biaya provider model ini harus diverifikasi dan diatur Admin terlebih dahulu." }, { status: 503 });
    }
    providerCost = configuredCost;
  } else {
    try {
      const pricePayload = await providerRequest("/prices", {}, 12000);
      const providerState = String(pricePayload?.status || pricePayload?.state || pricePayload?.availability || pricePayload?.data?.status || "").toLowerCase();
      if (pricePayload?.available === false || pricePayload?.enabled === false || pricePayload?.ready === false ||
          /^(offline|maintenance|maintaining|unavailable|disabled|inactive|down|paused)$/.test(providerState)) {
        throw new Error("PROVIDER_MAINTENANCE");
      }
      providerCost = readSmlPrice(pricePayload, model.apiType, resolution);
      if (!providerCost) throw new Error("Harga model tidak tersedia pada daftar harga akun.");
    } catch (error: any) {
      const status = Number(error?.status || 0);
      const detail = String(error?.message || error?.reason || "");
      const maintenance = status >= 500 || /PROVIDER_MAINTENANCE|maintenance|maintainance|temporarily unavailable|service unavailable|overload|provider.*offline/i.test(detail);
      console.error("[KAZAMA] Model cost verification failed", { status, modelId: model.id, maintenance });
      await cleanupInputs(db, { images, videos, audios });
      return NextResponse.json({ ok: false, error: maintenance
        ? "Layanan video KAZAMA AI sedang dalam pemeliharaan atau mengalami gangguan. Generate sementara tidak tersedia; silakan coba kembali nanti."
        : "Harga model belum dapat diverifikasi. Silakan coba kembali." }, { status: 503 });
    }
  }
  const price = { cost: providerCost, retail: retailPrice };
  const modelDisplayName = String(nameSetting?.display_name || model.label);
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
  const providerPayload: any = model.transport === "unified"
    ? { model: model.apiType, prompt, duration, resolution, aspect_ratio: aspect,
        media: [
          ...images.map((url, index) => ({ role: ["seedance-2.6-line-t-fixed", "seedance-2.6-flash-line-t-fixed", "kling-v4.5-preview-line-t"].includes(model.id) ? (index === 0 ? "first_frame" : "last_frame") : model.id === "kling-v4.5-preview" ? "first_frame" : "reference_image", url })),
          ...videos.map(url => ({ role: "reference_video", url })),
          ...audios.map(url => ({ role: "reference_audio", url }))
        ] }
    : { type: model.apiType, prompt, duration, resolution, aspect_ratio: aspect, ...(images.length ? { images } : {}), ...(videos.length ? { videos, video_reference_durations: videoReferenceDurations } : {}), ...(audios.length ? { audios } : {}) };
  let unifiedCapability: any = null;
  if (model.transport === "unified") {
    try {
      const [{ data: capabilities }, { data: allowed }] = await Promise.all([getUnifiedVideoCapabilities(), getUnifiedVideoAllowedModels()]);
      const capabilityRows = Array.isArray(capabilities) ? capabilities : Array.isArray(capabilities?.data) ? capabilities.data : Array.isArray(capabilities?.models) ? capabilities.models : Array.isArray(capabilities?.data?.models) ? capabilities.data.models : Array.isArray(capabilities?.result?.models) ? capabilities.result.models : [];
      const allowedRows = Array.isArray(allowed) ? allowed : Array.isArray(allowed?.data) ? allowed.data : Array.isArray(allowed?.models) ? allowed.models : Array.isArray(allowed?.data?.models) ? allowed.data.models : Array.isArray(allowed?.result?.models) ? allowed.result.models : [];
      unifiedCapability = capabilityRows.find((item: any) => String(item?.id || item?.model || item?.model_id) === model.apiType);
      const permitted = allowedRows.some((item: any) => String(typeof item === "string" ? item : item?.id || item?.model || item?.model_id) === model.apiType);
      if (!unifiedCapability || !permitted || !Array.isArray(unifiedCapability.durations) || !unifiedCapability.durations.map(Number).includes(duration) ||
          !Array.isArray(unifiedCapability.resolutions) || !unifiedCapability.resolutions.map(String).includes(resolution)) {
        throw new Error("Model atau spesifikasi tidak tersedia untuk akun.");
      }
      const providerState = String(unifiedCapability.status || unifiedCapability.state || unifiedCapability.availability || "").toLowerCase();
      const explicitlyUnavailable = unifiedCapability.available === false || unifiedCapability.enabled === false ||
        unifiedCapability.ready === false || unifiedCapability.active === false ||
        /^(offline|maintenance|maintaining|unavailable|disabled|inactive|down|paused)$/.test(providerState);
      if (explicitlyUnavailable) throw new Error("PROVIDER_MAINTENANCE");
      const needsValue = unifiedCapability.needs;
      const required = Array.isArray(needsValue) ? needsValue.map(String) : typeof needsValue === "string" ? [needsValue] : needsValue && typeof needsValue === "object" ? Object.keys(needsValue).filter((key: string) => needsValue[key]) : [];
      if (required.includes("first_frame") && !images.length) throw new Error("Model ini memerlukan foto frame awal.");
      const supportedAspects = Array.isArray(unifiedCapability.aspect_ratios) ? unifiedCapability.aspect_ratios.map(String) : [];
      if (supportedAspects.length && !supportedAspects.includes(aspect)) throw new Error("Rasio video tidak didukung model.");
      if (images.length > model.maxImages || videos.length > model.maxVideos || audios.length > model.maxAudios ||
          images.length < Number(model.minImages || 0) || images.length + videos.length + audios.length > 50) {
        throw new Error("Jumlah media referensi melebihi batas model.");
      }
      const mediaRules: any = unifiedCapability.media;
      const counts: Record<string, number> = {};
      for (const media of providerPayload.media || []) counts[media.role] = (counts[media.role] || 0) + 1;
      const rules = Array.isArray(mediaRules)
        ? mediaRules.map((item: any) => [String(item.role || item.id || item.name || ""), item])
        : mediaRules && typeof mediaRules === "object" ? Object.entries(mediaRules) : [];
      for (const [role, rule] of rules as Array<[string, any]>) {
        if (!role) continue;
        const count = counts[role] || 0;
        const max = Number(rule?.max ?? rule?.maximum ?? rule?.max_count);
        const min = Number(rule?.min ?? rule?.minimum ?? rule?.min_count);
        if (Number.isFinite(max) && max >= 0 && count > max) throw new Error("Jumlah referensi melebihi batas model.");
        if (Number.isFinite(min) && min > 0 && count < min) throw new Error("Referensi wajib model belum lengkap.");
      }
    } catch (error: any) {
      console.error("[KAZAMA] Unified model preflight failed", { modelId: model.id, status: Number(error?.status || 0), reason: String(error?.reason || error?.message || "").slice(0, 80) });
      await cleanupInputs(db, { images, videos, audios });
      const maintenance = String(error?.message || "") === "PROVIDER_MAINTENANCE" ||
        Number(error?.status || 0) >= 500 ||
        /PROVIDER_MAINTENANCE|maintenance|maintainance|temporarily unavailable|service unavailable|overload|provider.*offline/i.test(String(error?.message || ""));
      return NextResponse.json({ ok: false, error: maintenance
        ? "Layanan video KAZAMA AI sedang dalam pemeliharaan atau mengalami gangguan. Generate sementara tidak tersedia; silakan coba kembali nanti."
        : "Model atau spesifikasi belum tersedia untuk akun ini. Silakan hubungi admin." }, { status: 503 });
    }
  }
  const now = new Date().toISOString();
  const unifiedRequestId = model.transport === "unified" ? "kazama-" + crypto.randomUUID() : "";
  console.info("[KAZAMA] saving generation job", { model: model.id, source: user._telegram ? "telegram" : "website" });
  const { data: job, error: insertError } = await db.from("generation_jobs").insert({
    user_id: user.id, source: user._telegram ? "telegram" : "website", provider: "kupe_sml", model: modelDisplayName, model_mode: "video",
    status: "submitted", prompt, duration_seconds: duration, aspect_ratio: aspect, resolution,
    reference_files: { images, videos, audios },
    generation_options: { model_id: model.id, provider_type: model.apiType, transport: model.transport || "legacy", ...(model.transport !== "unified" ? { provider_idempotency_confirmed: true } : {}), ...(unifiedRequestId ? { unified_request_id: unifiedRequestId } : {}), duration, resolution, aspect_ratio: aspect, request_payload: providerPayload, progress: 1, started_at: now, progress_source: "estimated" },
    request_idempotency_key: idem, customer_price_idr: customerPrice, provider_cost_idr: price.cost, token_reference: reference
  }).select("id").single();
  if (insertError || !job) {
    console.error("[KAZAMA] generation job insert failed", { errorCode: insertError?.code || "DatabaseError" });
    await cleanupInputs(db, { images, videos, audios });
    return NextResponse.json({ ok: false, error: "Permintaan belum dapat disimpan. Silakan coba kembali." }, { status: 500 });
  }
  console.info("[KAZAMA] generation job saved", { jobId: job.id, model: model.id });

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
    console.info("[KAZAMA] submitting generation request", { model: model.id, jobId: job.id });
    if (model.transport === "unified") {
      const requestId = unifiedRequestId;
      const requestOptions = { ...((await db.from("generation_jobs").select("generation_options").eq("id", job.id).single()).data?.generation_options || {}), unified_request_id: requestId };
      try {
        result = await submitUnifiedVideo(requestId, providerPayload);
      } catch (submitError: any) {
        try { result = await recoverUnifiedVideoReceipt(requestId); }
        catch (recoveryError: any) {
          await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
          return NextResponse.json({ ok: true, job_id: job.id, status: "submission_unknown", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
        }
      }
      const receiptStatus = String(result?.receipt_status || result?.status || "").toLowerCase();
      const remoteId = String(result?.remote_id || result?.task_id || result?.data?.remote_id || result?.data?.task_id || "");
      if (!remoteId) {
        const billing = String(result?.billing_status || result?.data?.billing_status || "").toLowerCase();
        const rejected = ["rejected", "failed", "error"].includes(receiptStatus);
        if (rejected && ["not_charged", "refunded"].includes(billing)) throw Object.assign(new Error("Permintaan ditolak sebelum diproses."), { status: 400, reason: "request_rejected" });
        await db.from("generation_jobs").update({ status: "submission_unknown", generation_options: { ...requestOptions, unified_receipt_status: receiptStatus, unified_next_action: String(result?.next_action || "") }, error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
        return NextResponse.json({ ok: true, job_id: job.id, status: "submission_unknown", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
      }
      await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: ["accepted", "queued"].includes(receiptStatus) ? "queued" : "processing", generation_options: { ...requestOptions, unified_receipt_status: receiptStatus }, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "processing", price_idr: customerPrice }, { status: 201 });
    }
    try {
      result = await providerRequest("/render", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idem }, body: JSON.stringify(providerPayload) }, SML_RENDER_TIMEOUT_MS);
    } catch (firstError: any) {
      const uncertain = isUncertainSubmissionError(firstError);
      if (uncertain) {
        // SML guarantees the same job_id for the same Idempotency-Key; replay only this exact request key.
        await new Promise((resolve) => setTimeout(resolve, 2000));
        try { result = await providerRequest("/render", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idem }, body: JSON.stringify(providerPayload) }, SML_RENDER_TIMEOUT_MS); }
        catch (secondError: any) {
          const stillUncertain = isUncertainSubmissionError(secondError);
          if (stillUncertain) {
            await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
            return NextResponse.json({ ok: true, job_id: job.id, status: "submission_unknown", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
          }
          throw secondError;
        }
      } else throw firstError;
    }
    const remoteId = providerJobId(result);
    console.info("[KAZAMA] submission response received", { model: model.id, jobId: job.id, hasRemoteId: Boolean(remoteId) });
    if (!remoteId) {
      await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "submission_unknown", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
    }
    await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", updated_at: new Date().toISOString() }).eq("id", job.id);
    return NextResponse.json({ ok: true, job_id: job.id, status: "processing", price_idr: customerPrice }, { status: 201 });
  } catch (error: any) {
    const status = Number(error?.status || 0);
    console.error("[KAZAMA] Generation submission failed", { modelId: model.id, status, reason: String(error?.reason || "").slice(0, 80), errorName: error instanceof Error ? error.name : "UnknownError" });
    const uncertain = isUncertainSubmissionError(error);
    if (uncertain) {
      await db.from("generation_jobs").update({ status: "submission_unknown", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "submission_unknown", pending_confirmation: true, price_idr: customerPrice }, { status: 202 });
    }
    if (charged && reference) {
      const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: reference, p_reason: "Pengembalian biaya generate video" });
      if (refundError) console.error("[KAZAMA] Creator refund needs review", { errorCode: refundError.code || "DatabaseError" });
    }
    await db.from("generation_jobs").update({ status: "failed", error_message: safeCustomerError(error), updated_at: new Date().toISOString() }).eq("id", job.id);
    await cleanupInputs(db, { images, videos, audios });
    const stockUnavailable = isOperationalStockError(error) || status === 402;
    return NextResponse.json({ ok: false, error: safeCustomerError(error) }, { status: stockUnavailable ? 409 : 502 });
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
  if (job.status === "succeeded" && job.result_url) {
    await deliverSmlTelegramVideo(db, job);
    const { data: latest } = await db.from("generation_jobs").select("generation_options").eq("id", job.id).eq("user_id", user.id).maybeSingle();
    const latestOptions = latest?.generation_options && typeof latest.generation_options === "object" ? latest.generation_options : {};
    const telegramSent = Boolean(latestOptions._kazama_telegram_video_sent_at || latestOptions._kazama_telegram_result_link_sent_at);
    return NextResponse.json({ ok: true, job: { id: job.id, status: "succeeded", progress: 100, url: "/api/creator/result?id=" + encodeURIComponent(job.id), telegram_video_sent: telegramSent, telegram_video_delivery_pending: Boolean(latestOptions._kazama_telegram_delivery_claimed_at && !telegramSent) } });
  }
  if (job.status === "failed") return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 0, error: safeCustomerError({ message: job.error_message }) } });

  let remoteId = String(job.provider_job_id || job.provider_task_id || "");
  const options = job.generation_options || {};
  if (options.transport !== "unified") {
    const lastCheck = Date.parse(String(options.sml_last_status_check_at || ""));
    if (Number.isFinite(lastCheck) && Date.now() - lastCheck < SML_STATUS_POLL_INTERVAL_MS) {
      const issue = options.provider_health_state === "temporarily_unavailable";
      return NextResponse.json({ ok: true, job: { id: job.id, status: job.status, progress: Number(options.progress || 0), pending_confirmation: !remoteId, service_issue: issue, ...(issue ? { status_message: PROVIDER_ISSUE_TEXT } : {}) } });
    }
    const checkedAt = new Date().toISOString();
    Object.assign(options, { sml_last_status_check_at: checkedAt });
    await db.from("generation_jobs").update({ generation_options: { ...options, sml_last_status_check_at: checkedAt } }).eq("id", job.id).eq("user_id", user.id);
  }
  if (options.transport === "unified") {
    try {
      const requestId = String(options.unified_request_id || "");
      if (!remoteId && requestId) {
        const receipt = await recoverUnifiedVideoReceipt(requestId);
        remoteId = String(receipt?.remote_id || receipt?.task_id || receipt?.data?.remote_id || receipt?.data?.task_id || "");
        const receiptStatus = String(receipt?.receipt_status || receipt?.status || "").toLowerCase();
        if (remoteId) await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", generation_options: { ...options, unified_receipt_status: receiptStatus }, updated_at: new Date().toISOString() }).eq("id", job.id);
        else {
          const billing = String(receipt?.billing_status || receipt?.data?.billing_status || "").toLowerCase();
          if (["rejected", "failed", "error"].includes(receiptStatus) && ["not_charged", "refunded"].includes(billing)) {
            const reason = "Video tidak dapat diproses. Jika saldo terpotong, pengembalian akan diproses otomatis.";
            const { data: transition, error: transitionError } = await db.from("generation_jobs").update({ status: "failed", error_message: reason, generation_options: { ...options, unified_receipt_status: receiptStatus, unified_billing_status: billing }, updated_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", user.id).not("status", "in", "(failed,succeeded,completed)").select("token_reference").maybeSingle();
            if (transitionError) throw transitionError;
            if (transition?.token_reference) {
              const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video" });
              if (refundError) console.error("[KAZAMA] Creator receipt refund needs review", { errorCode: refundError.code || "DatabaseError" });
            }
            await cleanupInputs(db, job.reference_files);
            return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 0, error: reason } });
          }
          return NextResponse.json({ ok: true, job: { id: job.id, status: job.status === "submission_unknown" ? "submission_unknown" : "processing", progress: job.status === "submission_unknown" ? Number(options.progress || 0) : estimateProgress(job), pending_confirmation: true } });
        }
      }
      if (!remoteId) {
    const ageMs = Date.now() - Date.parse(String(job.created_at || ""));
    const issue = Number.isFinite(ageMs) && ageMs > 5 * 60 * 1000;
    return NextResponse.json({ ok: true, job: { id: job.id, status: job.status === "submission_unknown" ? "submission_unknown" : "processing", progress: Number(options.progress || 0), pending_confirmation: true, service_issue: issue, ...(issue ? { status_message: PROVIDER_ISSUE_TEXT } : {}) } });
  }
      const taskResponse = await getUnifiedVideoTask(remoteId);
      const remote = taskResponse?.data?.task || taskResponse?.task || (taskResponse?.data && typeof taskResponse.data === "object" ? taskResponse.data : taskResponse);
      const rawStatus = String(remote?.status || remote?.state || remote?.data?.status || "").toLowerCase();
      const status = rawStatus || "unknown";
      if (knownActiveProviderStatus(status) && providerJobOverdue(String(job.created_at || ""))) {
        const checkedAt = new Date().toISOString();
        const nextOptions = { ...options, provider_health_state: "stalled", provider_health_checked_at: checkedAt, unified_task_status: status };
        await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: checkedAt }).eq("id", job.id).eq("user_id", user.id).eq("status", job.status);
        return NextResponse.json({ ok: true, job: { id: job.id, status: job.status, progress: Number(options.progress || 0), service_issue: true, status_message: "Pekerjaan melewati waktu pemrosesan normal. KAZAMA sedang memverifikasi status akhirnya; jangan mengirim generate ulang." } });
      }
      if (["completed", "complete", "done", "success", "succeeded", "finished"].includes(status)) {
        const videoResponse = await downloadUnifiedVideo(remoteId);
        const bytes = await readBoundedVideoResponse(videoResponse, 300 * 1024 * 1024);
        const contentType = String(videoResponse.headers.get("content-type") || "video/mp4").split(";")[0];
        if (!/^video\//i.test(contentType) && contentType.toLowerCase() !== "application/octet-stream") throw new Error("VIDEO_CONTENT_TYPE_INVALID");
        const stored = await storeSylnVideo(job.id, bytes, contentType);
        const now = new Date().toISOString();
        const resultUrl = "https://kazamaai.my.id/api/creator/result?id=" + encodeURIComponent(job.id);
        const nextOptions = { ...options, provider_result_url: resultUrl, syln_result_path: stored.path, syln_result_content_type: stored.contentType, syln_result_size: stored.size, _kazama_syln_saved_at: now, _kazama_web_ready_at: now, result_persistence_pending: false, progress: 100, progress_source: "provider", provider_completed_at: now, unified_task_status: status };
        const { error: updateError } = await db.from("generation_jobs").update({ status: "succeeded", result_url: resultUrl, error_message: null, generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("user_id", user.id);
        if (updateError) throw updateError;
        const completedJob = { ...job, status: "succeeded", result_url: resultUrl, generation_options: nextOptions };
        await deliverSmlTelegramVideo(db, completedJob);
        await cleanupInputs(db, job.reference_files);
        return NextResponse.json({ ok: true, job: { id: job.id, status: "succeeded", progress: 100, url: "/api/creator/result?id=" + encodeURIComponent(job.id) } });
      }
      if (["failed", "error", "cancelled", "canceled", "rejected"].includes(status)) {
        const reason = "Video belum berhasil diproses. Jika saldo terpotong, pengembalian akan diproses otomatis.";
        const { data: transition, error: transitionError } = await db.from("generation_jobs").update({ status: "failed", error_message: reason, updated_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", user.id).not("status", "in", "(failed,succeeded,completed)").select("token_reference").maybeSingle();
        if (transitionError) throw transitionError;
        if (transition?.token_reference) {
          const { error: refundError } = await db.rpc("refund_rupiah", { p_user_id: user.id, p_reference_id: transition.token_reference, p_reason: "Pengembalian biaya generate video" });
          if (refundError) console.error("[KAZAMA] Creator refund needs review", { errorCode: refundError.code || "DatabaseError" });
        }
        await cleanupInputs(db, job.reference_files);
        return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 0, error: reason } });
      }
      const progress = Math.min(99, Math.max(Number(options.progress || 1), Number(remote?.progress || 0) || estimateProgress(job)));
      await db.from("generation_jobs").update({ status: "processing", generation_options: { ...options, progress, progress_updated_at: new Date().toISOString(), progress_source: remote?.progress ? "provider" : "estimated", unified_task_status: status }, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress } });
    } catch (error: any) {
      const issue = providerCheckIssue(error);
      const checkedAt = new Date().toISOString();
      const nextOptions = { ...options, provider_health_state: issue ? "temporarily_unavailable" : "check_failed", provider_health_checked_at: checkedAt, provider_health_error_count: Number(options.provider_health_error_count || 0) + 1 };
      await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: checkedAt }).eq("id", job.id).eq("user_id", user.id).eq("status", job.status);
      console.warn("[KAZAMA] Unified Creator status check deferred", { jobId: job.id, status: Number(error?.status || 0), errorName: error instanceof Error ? error.name : "UnknownError", providerUnavailable: issue });
      return NextResponse.json({ ok: true, job: { id: job.id, status: job.status, progress: Number(options.progress || 0), pending_confirmation: !remoteId, service_issue: issue, status_message: PROVIDER_ISSUE_TEXT } });
    }
  }
  if (!remoteId && options.request_payload) {
    const recoveryKey = String(job.request_idempotency_key || "").trim();
    const recoveryAttempts = Number(options.submission_recovery_attempts || 0);
    if (!recoveryKey || recoveryAttempts >= 3) {
      if (!recoveryKey) console.error("[KAZAMA] SML recovery blocked: missing idempotency key", { jobId: job.id });
      return NextResponse.json({ ok: true, job: { id: job.id, status: job.status === "submission_unknown" ? "submission_unknown" : "processing", progress: job.status === "submission_unknown" ? Number(options.progress || 0) : estimateProgress(job), pending_confirmation: true, ...(recoveryAttempts >= 3 ? { service_issue: true, status_message: "Permintaan belum dapat dikonfirmasi dan memerlukan pemeriksaan admin. Jangan mengirim generate ulang." } : {}) } });
    }
    try {
      // Reuse the original idempotency key and cap automatic replays while the provider receipt is unknown.
      const attemptedAt = new Date().toISOString();
      const { error: attemptSaveError } = await db.from("generation_jobs").update({ generation_options: { ...options, submission_recovery_attempts: recoveryAttempts + 1, submission_recovery_last_attempt_at: attemptedAt }, updated_at: attemptedAt }).eq("id", job.id).eq("user_id", user.id).eq("status", job.status);
      if (attemptSaveError) throw attemptSaveError;
      const replay = await providerRequest("/render", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": recoveryKey }, body: JSON.stringify(options.request_payload) }, SML_RENDER_TIMEOUT_MS);
      remoteId = providerJobId(replay);
      if (remoteId) await db.from("generation_jobs").update({ provider_job_id: remoteId, provider_task_id: remoteId, status: "processing", updated_at: new Date().toISOString() }).eq("id", job.id);
    } catch {
      return NextResponse.json({ ok: true, job: { id: job.id, status: job.status === "submission_unknown" ? "submission_unknown" : "processing", progress: job.status === "submission_unknown" ? Number(options.progress || 0) : estimateProgress(job), pending_confirmation: true } });
    }
  }
  if (!remoteId) return NextResponse.json({ ok: true, job: { id: job.id, status: job.status === "submission_unknown" ? "submission_unknown" : "processing", progress: job.status === "submission_unknown" ? Number(options.progress || 0) : estimateProgress(job), pending_confirmation: true } });

  try {
    const remote = await providerRequest("/status/" + encodeURIComponent(remoteId), {}, 25000);
    const rawStatus = String(remote?.status || remote?.data?.status || "").toLowerCase();
    const status = rawStatus || "unknown";
    const url = outputUrl(remote);
    if (["maintenance", "maintaining", "unavailable", "offline", "paused", "overloaded"].includes(status) || (!DONE.has(status) && !FAILED.has(status) && !knownActiveProviderStatus(status))) {
      const checkedAt = new Date().toISOString();
      const nextOptions = { ...options, provider_health_state: "temporarily_unavailable", provider_health_checked_at: checkedAt, last_provider_status: status };
      await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: checkedAt }).eq("id", job.id).eq("user_id", user.id).eq("status", job.status);
      return NextResponse.json({ ok: true, job: { id: job.id, status: job.status, progress: Number(options.progress || 0), service_issue: true, status_message: PROVIDER_ISSUE_TEXT } });
    }
    if (DONE.has(status) && url) {
      let stored: any;
      try {
        stored = options.syln_result_path
          ? { path: options.syln_result_path, contentType: options.syln_result_content_type || "video/mp4", size: options.syln_result_size || 0 }
          : await storeRemoteVideoInSyln(job.id, url);
      } catch (storageError) {
        console.error("[KAZAMA] Creator result persistence pending", { jobId: job.id, errorName: storageError instanceof Error ? storageError.name : "UnknownError" });
        const pendingOptions = { ...options, provider_result_url: url, provider_completed_at: options.provider_completed_at || new Date().toISOString(), result_persistence_pending: true, progress: 99, progress_source: "provider" };
        await db.from("generation_jobs").update({ status: "processing", result_url: null, generation_options: pendingOptions, updated_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", user.id);
        return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress: 99, storage_pending: true } });
      }
      const now = new Date().toISOString();
      const nextOptions = { ...options, provider_health_state: "healthy", provider_health_checked_at: now, provider_result_url: url, syln_result_path: stored.path, syln_result_content_type: stored.contentType, syln_result_size: stored.size, _kazama_syln_saved_at: now, _kazama_web_ready_at: now, result_storage_path: null, result_persistence_pending: false, progress: 100, progress_source: "provider", provider_completed_at: now };
      const kazamaResultUrl = "/api/creator/result?id=" + encodeURIComponent(job.id);
      const { error: updateError } = await db.from("generation_jobs").update({ status: "succeeded", result_url: kazamaResultUrl, error_message: null, generation_options: nextOptions, updated_at: now }).eq("id", job.id).eq("user_id", user.id);
      if (updateError) throw updateError;
      const completedJob = { ...job, status: "succeeded", result_url: url, generation_options: nextOptions };
      await deliverSmlTelegramVideo(db, completedJob);
      const { data: latest } = await db.from("generation_jobs").select("generation_options").eq("id", job.id).eq("user_id", user.id).maybeSingle();
      const latestOptions = latest?.generation_options && typeof latest.generation_options === "object" ? latest.generation_options : {};
      const telegramSent = Boolean(latestOptions._kazama_telegram_video_sent_at || latestOptions._kazama_telegram_result_link_sent_at);
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "succeeded", progress: 100, url: "/api/creator/result?id=" + encodeURIComponent(job.id), telegram_video_sent: telegramSent, telegram_video_delivery_pending: Boolean(latestOptions._kazama_telegram_delivery_claimed_at && !telegramSent) } });
    }
    if (DONE.has(status) && !url) {
      const confirmations = Number(options.completed_without_output_checks || 0) + 1;
      if (confirmations < 10) {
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
        if (refundError) console.error("[KAZAMA] Creator refund needs review", { errorCode: refundError.code || "DatabaseError" });
      }
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 0, error: reason } });
    }
    if (knownActiveProviderStatus(status) && providerJobOverdue(String(job.created_at || ""))) {
      const checkedAt = new Date().toISOString();
      const nextOptions = { ...options, provider_health_state: "stalled", provider_health_checked_at: checkedAt, last_provider_status: status };
      await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: checkedAt }).eq("id", job.id).eq("user_id", user.id).eq("status", job.status);
      return NextResponse.json({ ok: true, job: { id: job.id, status: job.status, progress: Number(options.progress || 0), service_issue: true, status_message: "Pekerjaan melewati waktu pemrosesan normal. KAZAMA sedang memverifikasi status akhirnya; jangan mengirim generate ulang." } });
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
        if (refundError) console.error("[KAZAMA] Creator refund needs review", { errorCode: refundError.code || "DatabaseError" });
      }
      await cleanupInputs(db, job.reference_files);
      return NextResponse.json({ ok: true, job: { id: job.id, status: "failed", progress: 99, error: reason } });
    }
    const progress = Math.min(99, Math.max(Number(options.progress || 1), estimateProgress(job)));
    await db.from("generation_jobs").update({ status: "processing", generation_options: { ...options, provider_health_state: "healthy", provider_health_checked_at: new Date().toISOString(), progress, progress_updated_at: new Date().toISOString(), progress_source: "estimated", last_provider_status: status }, updated_at: new Date().toISOString() }).eq("id", job.id);
    return NextResponse.json({ ok: true, job: { id: job.id, status: "processing", progress } });
  } catch (error: any) {
    const checkedAt = new Date().toISOString();
    const issue = providerCheckIssue(error);
    const nextOptions = { ...options, provider_health_state: issue ? "temporarily_unavailable" : "check_failed", provider_health_checked_at: checkedAt, provider_health_error_count: Number(options.provider_health_error_count || 0) + 1 };
    await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: checkedAt }).eq("id", job.id).eq("user_id", user.id).eq("status", job.status);
    console.warn("[KAZAMA] SML status check deferred", { jobId: job.id, status: Number(error?.status || 0), errorName: error instanceof Error ? error.name : "UnknownError", providerUnavailable: issue });
    return NextResponse.json({ ok: true, job: { id: job.id, status: job.status, progress: Number(options.progress || 0), service_issue: issue, status_message: PROVIDER_ISSUE_TEXT } });
  }
}
