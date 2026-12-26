export const SEEDANCE26_FLASH_MODEL = {
  id: "seedance26_flash",
  label: "Seedance 2.6 Flash",
  apiType: "seedance-2.6-flash",
  durations: Array.from({ length: 26 }, (_, index) => index + 5),
  resolutions: ["720p", "1080p"] as const,
  defaultResolution: "720p" as const,
  defaultDuration: 30,
  defaultAspectRatio: "16:9",
  aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"],
  maxImages: 10,
  maxVideos: 5,
  maxAudios: 5,
  maxVideoReferenceSeconds: 30,
  promptMax: 14000,
  // Default-key upstream costs documented by the API owner. Per-key prices may differ.
  upstreamCostIdr: { "720p": 12000, "1080p": 13800 } as const,
  retailPriceIdr: 18500,
} as const;

export type Seedance26FlashResolution = typeof SEEDANCE26_FLASH_MODEL.resolutions[number];

export type Seedance26FlashPayload = {
  prompt: string;
  duration: number;
  resolution: Seedance26FlashResolution;
  aspect_ratio: string;
  images?: string[];
  videos?: string[];
  audios?: string[];
};

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";

export class Seedance26FlashApiError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string) {
    super("Seedance 2.6 Flash request failed");
    this.name = "Seedance26FlashApiError";
    this.status = status;
    this.reason = reason;
  }
}

function apiKey() {
  const key = String(process.env.SML_API_KEY || "").trim();
  if (!key) throw new Error("SML_API_NOT_CONFIGURED");
  return key;
}

async function request(path: string, init: RequestInit = {}, timeoutMs = 30000) {
  const headers = new Headers(init.headers || {});
  headers.set("Accept", "application/json");
  headers.set("X-SML-Key", apiKey());
  const response = await fetch(API_BASE + path, {
    ...init,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  let payload: any = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok || payload?.ok === false) {
    throw new Seedance26FlashApiError(
      response.status,
      String(payload?.reason || payload?.error || payload?.message || "")
    );
  }
  return payload;
}

export function seedance26FlashCustomerError(error: unknown) {
  const status = Number((error as any)?.status || 0);
  const reason = String((error as any)?.reason || "").toLowerCase();
  if (status === 402 || reason.includes("insufficient_balance")) return "Saldo Rupiah tidak mencukupi. Silakan isi saldo terlebih dahulu.";
  if (status === 403 || reason.includes("model_not_allowed") || reason.includes("model_quota")) return "Model ini sedang tidak tersedia untuk akun. Silakan hubungi admin.";
  if (status === 429) return "Permintaan sedang ramai. Tunggu sebentar lalu coba kembali.";
  if (status === 400) return "Input belum sesuai ketentuan model. Periksa prompt dan file referensi.";
  if (/timeout|abort/i.test(String((error as any)?.name || "")) || status >= 500) return "Video sedang mengalami kendala pemrosesan. Status pekerjaan tetap perlu diperiksa sebelum mencoba ulang.";
  return "Video belum berhasil diproses. Silakan coba kembali nanti.";
}

export async function getSeedance26FlashPrice(resolution: Seedance26FlashResolution) {
  const result = await request("/prices", {}, 15000);
  const raw = result?.prices?.["seedance-2.6-flash"]?.[resolution]
    ?? result?.data?.prices?.["seedance-2.6-flash"]?.[resolution];
  const amount = typeof raw === "number" ? raw : Number(String(raw ?? "").replace(/[^0-9]/g, ""));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("SML_PRICE_UNAVAILABLE");
  }
  return amount;
}

export async function submitSeedance26Flash(payload: Seedance26FlashPayload, idempotencyKey: string) {
  const result = await request("/render", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ type: SEEDANCE26_FLASH_MODEL.apiType, ...payload }),
  }, 45000);
  const jobId = String(result?.job_id || result?.data?.job_id || "");
  if (!jobId) throw new Error("SEEDANCE26_FLASH_JOB_ID_MISSING");
  return { jobId };
}

export async function getSeedance26FlashStatus(jobId: string) {
  if (!jobId || jobId.length > 200 || /[^a-zA-Z0-9_-]/.test(jobId)) throw new Error("Invalid job id");
  const result = await request("/status/" + encodeURIComponent(jobId), {}, 30000);
  const status = String(result?.status || result?.data?.status || "processing").toLowerCase();
  const outputUrl = [result?.output_url, result?.data?.output_url, result?.result?.output_url]
    .find((value) => typeof value === "string" && /^https:\/\//i.test(value));
  return { status, outputUrl: outputUrl ? String(outputUrl) : "" };
}
