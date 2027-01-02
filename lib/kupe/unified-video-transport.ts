/**
 * Server-only transport helpers for the existing Creator generation flow.
 * This is not a separate generator: callers persist jobs, bill, poll and store
 * results through the existing KAZAMA Creator pipeline.
 */
const API_ORIGIN = "https://openpix.cc";

function apiKey() {
  const value = String(process.env.MXB_API_KEY || "").trim();
  if (!value) throw new Error("VIDEO_SERVICE_NOT_CONFIGURED");
  return value;
}

async function request(path: string, init: RequestInit = {}, timeoutMs = 25000) {
  const headers = new Headers(init.headers || {});
  headers.set("Accept", "application/json");
  headers.set("Authorization", "Bearer " + apiKey());
  const response = await fetch(API_ORIGIN + path, {
    ...init,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });
  const raw = await response.text();
  let payload: any = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok) {
    const error = new Error(String(payload?.error?.message || payload?.message || payload?.error || "Video request failed."));
    (error as any).status = response.status;
    (error as any).reason = /maintenance|maintainance|temporarily unavailable|service unavailable|under maintenance/i.test(String(payload?.error?.message || payload?.message || payload?.error || "")) ? "PROVIDER_MAINTENANCE" : String(payload?.error?.code || payload?.code || "");
    (error as any).providerPayload = payload;
    throw error;
  }
  return payload;
}

export type UnifiedVideoRequest = {
  model: string;
  prompt: string;
  duration: number;
  resolution: string;
  aspect_ratio: string;
  media?: Array<{ role: string; url: string }>;
  generate_audio?: boolean;
};

export async function submitUnifiedVideo(requestId: string, payload: UnifiedVideoRequest) {
  // The same persisted request id must be used for every recovery attempt.
  return request("/v1/videos/requests/" + encodeURIComponent(requestId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }, 45000);
}

export async function recoverUnifiedVideoReceipt(requestId: string) {
  return request("/v1/videos/requests/" + encodeURIComponent(requestId), {}, 20000);
}

export async function getUnifiedVideoTask(taskId: string) {
  return request("/v1/videos/" + encodeURIComponent(taskId), {}, 25000);
}

export async function getUnifiedVideoCapabilities() {
  return request("/v1/videos/models", {}, 15000);
}

export async function getUnifiedVideoAllowedModels() {
  return request("/v1/models", {}, 15000);
}

export async function downloadUnifiedVideo(taskId: string) {
  const response = await fetch(API_ORIGIN + "/v1/videos/" + encodeURIComponent(taskId) + "/content", {
    headers: { Authorization: "Bearer " + apiKey() },
    cache: "no-store",
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok || !response.body) {
    const error = new Error("Video content is not available.");
    (error as any).status = response.status;
    throw error;
  }
  return response;
}
