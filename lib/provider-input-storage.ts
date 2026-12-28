import { deleteSylnObject } from "@/lib/video-result-storage";
import { readUniverseUploadToken } from "@/lib/universeai-upload-token";
import { storeSylnInput, presignSylnGetUrl, sylnObjectKeyFromUrl } from "@/lib/video-result-storage";

/**
 * Removes only temporary reference objects owned by KAZAMA's upload endpoints.
 */
export async function cleanupProviderInputFiles(db: any, references: any): Promise<number> {
  const urls = [
    ...(Array.isArray(references?.images) ? references.images : []),
    ...(Array.isArray(references?.videos) ? references.videos : []),
    ...(Array.isArray(references?.audios) ? references.audios : [])
  ];
  const supabasePaths = new Set<string>();
  const sylnPaths = new Set<string>();
  for (const raw of urls) {
    try {
      const url = new URL(String(raw));
      const marker = "/storage/v1/object/sign/universeai-inputs/";
      const index = url.pathname.indexOf(marker);
      if (index >= 0) {
        const path = decodeURIComponent(url.pathname.slice(index + marker.length));
        if ((path.includes("/posbot/") || path.includes("/kupe-sml/")) && !path.split("/").includes("..")) supabasePaths.add(path);
        continue;
      }
      const directSylnKey = sylnObjectKeyFromUrl(String(raw));
      if (directSylnKey && (directSylnKey.includes("/posbot/") || directSylnKey.includes("/kupe-sml/"))) {
        sylnPaths.add(directSylnKey);
        continue;
      }
      if (url.protocol !== "https:" || url.hostname !== "kazamaai.my.id" || url.pathname !== "/api/media/input") continue;
      const key = String(url.searchParams.get("key") || "");
      const kind = String(url.searchParams.get("kind") || "");
      const access = String(url.searchParams.get("access") || "");
      if (!["posbot", "kupe-sml"].includes(kind)) continue;
      const userId = readUniverseUploadToken(access, key, kind);
      const folder = kind === "posbot" ? "posbot" : "kupe-sml";
      if (userId && key.startsWith("inputs/" + userId + "/" + folder + "/") && !key.split("/").includes("..")) sylnPaths.add(key);
    } catch {}
  }
  let removed = 0;
  if (supabasePaths.size) {
    const { error } = await db.storage.from("universeai-inputs").remove([...supabasePaths]);
    if (error) console.warn("[KAZAMA] Temporary reference cleanup deferred", error.message);
    else removed += supabasePaths.size;
  }
  for (const path of sylnPaths) {
    try { if (await deleteSylnObject(path)) removed += 1; }
    catch { console.warn("[KAZAMA] Temporary Syln reference cleanup deferred."); }
  }
  return removed;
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
