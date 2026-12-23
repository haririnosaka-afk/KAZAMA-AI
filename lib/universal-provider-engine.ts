/**
 * KAZAMA Universal Provider Engine (KUPE)
 * Shared provider contract and resilient HTTP primitives.
 * Provider adapters must keep credentials server-side and normalize their own API responses.
 */
export type UniversalProviderStatus =
  | "queued" | "processing" | "succeeded" | "failed" | "unknown";

export interface UniversalProviderAdapter<TInput = unknown, TSubmit = unknown, TStatus = unknown> {
  readonly providerId: string;
  submit(input: TInput, idempotencyKey: string): Promise<TSubmit>;
  getStatus(providerJobId: string): Promise<TStatus>;
  getProviderJobId(submitResponse: TSubmit): string | null;
  getStatusValue(statusResponse: TStatus): UniversalProviderStatus;
  getResultUrl(statusResponse: TStatus): string | null;
  /** Return true only when the provider explicitly confirms it no longer needs the input URL. */
  hasConsumedInput?(statusResponse: TStatus): boolean;
}

export function normalizeProviderStatus(value: unknown): UniversalProviderStatus {
  const status = String(value || "").trim().toLowerCase();
  if (["queued", "pending", "waiting"].includes(status)) return "queued";
  if (["processing", "running", "in_progress", "started"].includes(status)) return "processing";
  if (["completed", "complete", "done", "success", "succeeded", "finished"].includes(status)) return "succeeded";
  if (["failed", "error", "cancelled", "canceled", "rejected", "blocked"].includes(status)) return "failed";
  return "unknown";
}

export function extractProviderResultUrl(value: any): string | null {
  const candidates = [
    value?.result_url, value?.video_url, value?.output_url, value?.download_url,
    value?.file_url, value?.media_url, value?.url,
    value?.result?.url, value?.result?.video_url, value?.result?.result_url,
    value?.output?.url, value?.output?.video_url,
    value?.data?.result_url, value?.data?.video_url, value?.data?.output_url,
    value?.data?.download_url, value?.data?.url,
    value?.data?.result?.url, value?.data?.result?.video_url,
    value?.job?.result_url, value?.job?.video_url, value?.job?.result?.url,
    value?.data?.job?.result_url, value?.data?.job?.video_url,
    value?.data?.job?.result?.url, value?.task?.result_url, value?.task?.result?.url
  ];
  const found = candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item));
  return found ? String(found) : null;
}

export async function fetchWithRetry(
  input: string | URL,
  init: RequestInit = {},
  options: { attempts?: number; timeoutMs?: number; baseDelayMs?: number } = {}
): Promise<Response> {
  const attempts = Math.max(1, Math.min(5, Number(options.attempts || 3)));
  const timeoutMs = Math.max(1000, Number(options.timeoutMs || 60000));
  const baseDelayMs = Math.max(100, Number(options.baseDelayMs || 1000));
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(input, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (![408, 425, 429].includes(response.status) && response.status < 500) return response;
      lastError = new Error("Temporary upstream HTTP " + response.status);
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      lastError = error;
    }
    if (attempt + 1 < attempts) {
      const delay = Math.min(8000, baseDelayMs * (2 ** attempt));
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Provider request temporarily unavailable");
}
