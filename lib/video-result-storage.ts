import { NextResponse } from "next/server";

export const VIDEO_RESULT_BUCKET = "universeai-results";
export const VIDEO_RESULT_BUCKET = "universeai-results";
export const VIDEO_RESULT_MAX_BYTES = 300 * 1024 * 1024;

export async function storeProviderVideo(db:any, jobId:string, sourceUrl:string) {
  const parsed = new URL(sourceUrl);
  if (parsed.protocol !== "https:") throw new Error("Unsafe provider video URL");
  const response = await fetch(parsed.toString(), { cache:"no-store", redirect:"follow", signal:AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw new Error("Provider video could not be downloaded");
  const contentType = String(response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (!(contentType.startsWith("video/") || contentType === "application/octet-stream")) throw new Error("Provider result is not a video");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > VIDEO_RESULT_MAX_BYTES) throw new Error("Video exceeds storage limit");
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > VIDEO_RESULT_MAX_BYTES) throw new Error("Video exceeds storage limit");
  const ext = contentType === "video/webm" ? "webm" : contentType === "video/quicktime" ? "mov" : "mp4";
  const path = String(jobId) + "/result." + ext;
  const { error } = await db.storage.from(VIDEO_RESULT_BUCKET).upload(path, bytes, { contentType: contentType.startsWith("video/") ? contentType : "video/mp4", upsert:true, cacheControl:"31536000" });
  if (error) throw error;
  return { path, contentType: contentType.startsWith("video/") ? contentType : "video/mp4", size:bytes.byteLength };
}

export function internalVideoResultUrl(jobId:string) {
  return "/api/video/result?id=" + encodeURIComponent(jobId);
}

export async function signedStoredVideoUrl(db:any, path:string) {
  const { data, error } = await db.storage.from(VIDEO_RESULT_BUCKET).createSignedUrl(path, 120);
  if (error || !data?.signedUrl) throw error || new Error("Video URL unavailable");
  return data.signedUrl;
}

export function unauthorizedVideoResponse() {
  return NextResponse.json({ ok:false, error:"Video tidak dapat diakses." }, { status:404 });
}
