import { deleteSylnObject } from "@/lib/video-result-storage";
import { readUniverseUploadToken } from "@/lib/universeai-upload-token";
import { storeSylnInput, presignSylnGetUrl, sylnObjectKeyFromUrl } from "@/lib/video-result-storage";

/**
 * Removes only temporary reference objects owned by KAZAMA's upload endpoints.
 */
/** Keep customer reference media in Syln so the customer and authorized admin can review the exact inputs later. */
export async function cleanupProviderInputFiles(_db: any, _references: any): Promise<number> {
  // Reference retention is intentional: generation_jobs.reference_files points
  // to these objects and both customer history and admin monitoring need them.
  return 0;
}

export async function migrateProviderInputUrl(userId: string, namespace: "posbot" | "kupe-sml", raw: string): Promise<string> {
  const value = String(raw || "");
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("Invalid reference URL");
  if (url.hostname === "kazamaai.my.id" && url.pathname === "/api/media/input") {
    const key = String(url.searchParams.get("key") || "");
    const kind = String(url.searchParams.get("kind") || "");
    const access = String(url.searchParams.get("access") || "");
    if (kind !== namespace || !key.startsWith("inputs/" + userId + "/" + namespace + "/") ||
        !readUniverseUploadToken(access, key, kind)) throw new Error("Invalid KAZAMA reference URL");
    const signedUrl = presignSylnGetUrl(key, 21600);
    const check = await fetch(signedUrl, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!check.ok) throw new Error("Syln reference is not downloadable");
    await check.body?.cancel().catch(() => undefined);
    return signedUrl;
  }
  const supabaseOrigin = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).origin;
  const marker = "/storage/v1/object/sign/universeai-inputs/";
  if (url.origin !== supabaseOrigin || !url.pathname.includes(marker)) return value;
  const path = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(marker) + marker.length));
  if (!path.startsWith(userId + "/" + namespace + "/") || path.split("/").includes("..")) throw new Error("Reference does not belong to this account");
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error("Reference file could not be transferred");
  const bytes = await response.arrayBuffer();
  const contentType = String(response.headers.get("content-type") || "application/octet-stream").split(";")[0].toLowerCase();
  const fileName = path.split("/").pop() || (crypto.randomUUID() + ".bin");
  const saved = await storeSylnInput(userId, namespace, fileName, bytes, contentType);
  const signedUrl = presignSylnGetUrl(saved.path, 21600);
  const check = await fetch(signedUrl, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!check.ok) throw new Error("Syln reference is not downloadable");
  await check.body?.cancel().catch(() => undefined);
  return signedUrl;
}
