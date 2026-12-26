import { randomUUID } from "node:crypto";
import { SEEDANCE26_FLASH_MODEL } from "./catalog";

function config() {
  const base = String(process.env.SEEDANCE26_FLASH_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const key = String(process.env.SEEDANCE26_FLASH_API_KEY || "").trim();
  if (!base || !key) throw new Error("Seedance 2.6 Flash belum dikonfigurasi.");
  const url = new URL(base);
  if (url.protocol !== "https:") throw new Error("Konfigurasi layanan tidak valid.");
  return { base, key };
}

async function request(path: string, init: RequestInit = {}) {
  const { base, key } = config();
  const response = await fetch(base + path, {
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-SML-Key": key,
      ...(init.headers || {})
    },
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    const status = response.status;
    const message = status === 402 ? "Saldo layanan tidak mencukupi."
      : status === 403 ? "Model sedang tidak tersedia."
      : status === 429 ? "Permintaan terlalu banyak. Coba kembali beberapa saat."
      : status >= 500 ? "Layanan video sedang mengalami gangguan."
      : "Permintaan video tidak dapat diproses.";
    const error = new Error(message) as Error & { status?: number; payload?: unknown };
    error.status = status;
    // Do not expose upstream response bodies in customer-facing responses or logs.
    error.payload = undefined;
    throw error;
  }
  return payload;
}

export async function submitSeedance26Flash(payload: Record<string, unknown>, idempotencyKey = randomUUID()) {
  if (!idempotencyKey || idempotencyKey.length > 120) throw new Error("Kunci permintaan tidak valid.");
  const result = await request("/render", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...payload, type: SEEDANCE26_FLASH_MODEL.apiType })
  });
  const jobId = String(result?.job_id || result?.data?.job_id || "");
  if (!jobId) throw new Error("Permintaan belum mendapatkan nomor pekerjaan.");
  return { jobId, status: "submitted" as const };
}

export async function getSeedance26FlashStatus(jobId: string) {
  if (!jobId || jobId.length > 200) throw new Error("Nomor pekerjaan tidak valid.");
  const result = await request("/status/" + encodeURIComponent(jobId), { method: "GET", headers: { "Content-Type": "application/json" } });
  const status = String(result?.status || result?.data?.status || "").toLowerCase();
  const outputUrl = [result?.output_url, result?.data?.output_url, result?.result?.output_url]
    .find((value) => typeof value === "string" && /^https:\/\//i.test(value));
  return {
    status: ["done", "succeeded", "success", "completed"].includes(status) ? "succeeded" as const
      : ["failed", "error", "cancelled"].includes(status) ? "failed" as const : "processing" as const,
    outputUrl: outputUrl ? String(outputUrl) : null
  };
}
