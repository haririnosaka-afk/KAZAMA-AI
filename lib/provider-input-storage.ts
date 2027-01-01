import { presignSylnGetUrl, readBoundedVideoResponse, storeSylnInput } from "@/lib/video-result-storage";
import { verifyUniverseUploadToken } from "@/lib/universeai-upload-token";

/** Keep reference objects in Syln for customer history and authorized admin review. */
export async function cleanupProviderInputFiles(_db: any, _references: any): Promise<number> {
  return 0;
}

const REFERENCE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "image/bmp": "bmp", "image/x-ms-bmp": "bmp", "image/avif": "avif",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/ogg": "ogg",
  "audio/wav": "wav", "audio/flac": "flac"
};
const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
  bmp: "image/bmp", avif: "image/avif", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", flac: "audio/flac"
};

export async function migrateProviderInputUrl(userId: string, namespace: "posbot" | "kupe-sml", raw: string): Promise<string> {
  const value = String(raw || "");
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("Invalid reference URL");

  if (url.hostname.toLowerCase() === "kazamaai.my.id" && url.pathname === "/api/media/input") {
    const key = String(url.searchParams.get("key") || "");
    const kind = String(url.searchParams.get("kind") || "");
    const access = String(url.searchParams.get("access") || "");
    if (kind !== namespace || !key.startsWith("inputs/" + userId + "/" + namespace + "/") ||
        !verifyUniverseUploadToken(access, userId, key, kind)) throw new Error("Invalid KAZAMA reference URL");
    const signedUrl = presignSylnGetUrl(key, 21600);
    const check = await fetch(signedUrl, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!check.ok) throw new Error("Syln reference is not downloadable");
    await check.body?.cancel().catch(() => undefined);
    return signedUrl;
  }

  const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
  if (!supabaseUrl) throw new Error("Reference storage is not configured");
  const supabaseOrigin = new URL(supabaseUrl).origin;
  const marker = "/storage/v1/object/sign/universeai-inputs/";
  if (url.origin !== supabaseOrigin || !url.pathname.includes(marker)) throw new Error("Reference must be uploaded through KAZAMA AI");

  const path = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(marker) + marker.length));
  if (!path.startsWith(userId + "/" + namespace + "/") || path.split("/").includes("..")) throw new Error("Reference does not belong to this account");
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error("Reference file could not be transferred");

  const lastName = path.split("/").pop() || "";
  const extension = lastName.includes(".") ? lastName.split(".").pop()!.toLowerCase() : "";
  const responseType = String(response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  const contentType = Object.prototype.hasOwnProperty.call(REFERENCE_TYPES, responseType) ? responseType : EXTENSION_TYPES[extension] || "";
  if (!contentType || !Object.prototype.hasOwnProperty.call(REFERENCE_TYPES, contentType)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Unsupported reference media type");
  }
  const bytes = await readBoundedVideoResponse(response, 50 * 1024 * 1024);
  const fileName = crypto.randomUUID() + "." + REFERENCE_TYPES[contentType];
  const saved = await storeSylnInput(userId, namespace, fileName, bytes, contentType);
  const signedUrl = presignSylnGetUrl(saved.path, 21600);
  const check = await fetch(signedUrl, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!check.ok) throw new Error("Syln reference is not downloadable");
  await check.body?.cancel().catch(() => undefined);
  return signedUrl;
}
