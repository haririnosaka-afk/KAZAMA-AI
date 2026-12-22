import { UNIVERSE_VIDEO_MODELS } from "@/lib/universeai-video-catalog";

export type UniverseAvailability = Record<string, "online" | "offline">;

const CACHE_TTL_MS = 20_000;
let cached: { expiresAt: number; statuses: UniverseAvailability } | null = null;
let pending: Promise<UniverseAvailability> | null = null;

const normalize = (value: unknown) =>
  String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function unavailable(value: unknown) {
  return /offline|inactive|disabled|unavailable|maintenance|degraded|error|failed|suspend|paused/.test(
    String(value || "").toLowerCase()
  );
}

function extractModels(payload: any): any[] {
  const candidates = [payload?.data, payload?.models, payload?.data?.models, payload?.result?.data];
  return candidates.find((value) => Array.isArray(value)) || [];
}

export async function getUniverseAvailability(force = false): Promise<UniverseAvailability> {
  if (!force && cached && Date.now() < cached.expiresAt) return cached.statuses;
  if (!force && pending) return pending;

  pending = (async () => {
    const modelIds = Object.keys(UNIVERSE_VIDEO_MODELS);
    const offline = Object.fromEntries(modelIds.map((id) => [id, "offline"])) as UniverseAvailability;
    const apiKey = process.env.UAI_KEY || process.env.UNIVERSEAI_API_KEY;
    if (!apiKey) return offline;

    try {
      const response = await fetch("https://api.universeai.id/v1/models", {
        method: "GET",
        headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return offline;

      const payload = await response.json();
      const liveModels = extractModels(payload);
      if (!liveModels.length) return offline;

      const statuses: UniverseAvailability = {};
      for (const [id, localModel] of Object.entries(UNIVERSE_VIDEO_MODELS)) {
        const match = liveModels.find((item: any) =>
          normalize(item?.id) === normalize(localModel.providerModelId || id) ||
          normalize(item?.model_id) === normalize(localModel.providerModelId || id) ||
          normalize(item?.name) === normalize(localModel.name)
        );
        if (!match) {
          statuses[id] = "offline";
          continue;
        }
        const explicitStatus = match.status ?? match.availability ?? match.state;
        statuses[id] = unavailable(explicitStatus) || match.enabled === false || match.available === false
          ? "offline"
          : "online";
      }
      return statuses;
    } catch {
      return offline;
    }
  })();

  try {
    const statuses = await pending;
    cached = { statuses, expiresAt: Date.now() + CACHE_TTL_MS };
    return statuses;
  } finally {
    pending = null;
  }
}
