import { deleteSylnObject } from "@/lib/video-result-storage";
import { readUniverseUploadToken } from "@/lib/universeai-upload-token";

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
