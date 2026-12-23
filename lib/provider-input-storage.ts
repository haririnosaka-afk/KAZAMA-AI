/**
 * Temporary reference cleanup for provider jobs.
 * Only removes files owned by the provider-upload path in universeai-inputs.
 */
export async function cleanupProviderInputFiles(db: any, references: any): Promise<number> {
  const urls = [
    ...(Array.isArray(references?.images) ? references.images : []),
    ...(Array.isArray(references?.videos) ? references.videos : []),
    ...(Array.isArray(references?.audios) ? references.audios : [])
  ];
  const paths = new Set<string>();
  for (const raw of urls) {
    try {
      const url = new URL(String(raw));
      const marker = "/storage/v1/object/sign/universeai-inputs/";
      const index = url.pathname.indexOf(marker);
      if (index < 0) continue;
      const path = decodeURIComponent(url.pathname.slice(index + marker.length));
      if (path.includes("/posbot/") && !path.split("/").includes("..")) paths.add(path);
    } catch {}
  }
  if (!paths.size) return 0;
  const { error } = await db.storage.from("universeai-inputs").remove([...paths]);
  if (error) {
    console.warn("[KAZAMA] Temporary provider reference cleanup deferred", error.message);
    return 0;
  }
  return paths.size;
}
