import { createHash, createHmac } from "node:crypto";
import { NextResponse } from "next/server";

export const VIDEO_RESULT_BUCKET = "universeai-results";
export const VIDEO_RESULT_MAX_BYTES = 300 * 1024 * 1024;

type SylnObject = { body: ArrayBuffer; contentType: string; contentLength: number; contentRange: string | null; status: number };

function config() {
  const endpoint = String(process.env.SYLN_S3_ENDPOINT || "").trim();
  const region = String(process.env.SYLN_S3_REGION || "auto").trim();
  const bucket = String(process.env.SYLN_S3_BUCKET || "").trim();
  const accessKey = String(process.env.SYLN_S3_ACCESS_KEY_ID || "").trim();
  const secretKey = String(process.env.SYLN_S3_SECRET_ACCESS_KEY || "").trim();
  if (!endpoint || !bucket || !accessKey || !secretKey) throw new Error("Syln storage is not configured");
  const base = new URL(endpoint);
  if (base.protocol !== "https:" || base.username || base.password) throw new Error("Invalid storage endpoint");
  return { base, region, bucket, accessKey, secretKey };
}

function sha256(value: Uint8Array | string) {
  return createHash("sha256").update(value).digest("hex");
}
function hmac(key: Buffer | string, value: string) {
  return createHmac("sha256", key).update(value).digest();
}
function objectUrl(base: URL, bucket: string, key: string) {
  const prefix = base.pathname.replace(/\/$/, "");
  const path = [bucket, ...key.split("/").filter(Boolean)].map(encodeURIComponent).join("/");
  const url = new URL(base.toString());
  url.pathname = prefix + "/" + path;
  url.search = "";
  return url;
}
function signedHeaders(method: string, url: URL, payloadHash: string, contentType?: string, range?: string) {
  const { region, accessKey, secretKey } = config();
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate
  };
  if (contentType) headers["content-type"] = contentType;
  if (range) headers.range = range;
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => name + ":" + headers[name].trim() + "\n").join("");
  const signedNames = names.join(";");
  const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedNames, payloadHash].join("\n");
  const scope = date + "/" + region + "/s3/aws4_request";
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const dateKey = hmac("AWS4" + secretKey, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  const authorization = "AWS4-HMAC-SHA256 Credential=" + accessKey + "/" + scope + ", SignedHeaders=" + signedNames + ", Signature=" + signature;
  const output = new Headers({ "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate, Authorization: authorization });
  if (contentType) output.set("Content-Type", contentType);
  if (range) output.set("Range", range);
  return output;
}

async function verifySylnObject(url: URL, expectedSize: number) {
  // A successful PUT response alone does not prove that the stored object can
  // be fetched. Read one byte back and verify the range reports the full size.
  const response = await fetch(url, {
    method: "GET",
    headers: signedHeaders("GET", url, sha256(""), undefined, "bytes=0-0"),
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  }).catch(() => { throw new Error("Syln object verification request failed"); });
  if (response.status !== 206) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Syln object verification failed");
  }
  const range = String(response.headers.get("content-range") || "");
  const match = /^bytes 0-0\/(\d+)$/.exec(range);
  const firstByte = await response.arrayBuffer();
  if (!match || Number(match[1]) !== expectedSize || firstByte.byteLength !== 1) {
    throw new Error("Syln object verification mismatch");
  }
}

export async function readBoundedVideoResponse(response: Response, maxBytes = VIDEO_RESULT_MAX_BYTES): Promise<ArrayBuffer> {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Video exceeds storage limit");
  }
  if (!response.body) throw new Error("Video response body unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Video exceeds storage limit");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!total) throw new Error("Video result is empty");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer as ArrayBuffer;
}

export async function storeSylnVideo(jobId: string, bytes: ArrayBuffer, contentType: string) {
  if (!bytes.byteLength || bytes.byteLength > VIDEO_RESULT_MAX_BYTES) throw new Error("Video exceeds storage limit");
  const cfg = config();
  const safeId = String(jobId).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeId) throw new Error("Invalid job id");
  const normalized = contentType.startsWith("video/") ? contentType : "video/mp4";
  const ext = normalized === "video/webm" ? "webm" : normalized === "video/quicktime" ? "mov" : "mp4";
  const key = "results/" + safeId + "/result." + ext;
  const url = objectUrl(cfg.base, cfg.bucket, key);
  const payload = new Uint8Array(bytes);
  const response = await fetch(url, {
    method: "PUT",
    headers: signedHeaders("PUT", url, sha256(payload), normalized),
    body: payload,
    cache: "no-store",
    signal: AbortSignal.timeout(150000)
  }).catch((error) => {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Error("Syln upload timeout");
    }
    throw new Error("Syln upload request failed");
  });
  if (!response.ok) throw new Error("Syln storage upload failed");
  await verifySylnObject(url, bytes.byteLength);
  return { path: key, contentType: normalized, size: bytes.byteLength };
}

export async function storeSylnInput(userId: string, namespace: string, fileId: string, bytes: ArrayBuffer, contentType: string) {
  if (!bytes.byteLength || bytes.byteLength > 50 * 1024 * 1024) throw new Error("Reference file exceeds storage limit");
  const cfg = config();
  const safeUser = String(userId).replace(/[^a-zA-Z0-9_-]/g, "");
  const safeNamespace = namespace === "posbot" ? "posbot" : "kupe-sml";
  const safeFile = String(fileId).replace(/[^a-zA-Z0-9_.-]/g, "");
  if (!safeUser || !safeFile) throw new Error("Invalid reference path");
  const key = "inputs/" + safeUser + "/" + safeNamespace + "/" + safeFile;
  const url = objectUrl(cfg.base, cfg.bucket, key);
  const payload = new Uint8Array(bytes);
  const normalized = String(contentType || "application/octet-stream").split(";")[0].toLowerCase();
  const response = await fetch(url, {
    method: "PUT",
    headers: signedHeaders("PUT", url, sha256(payload), normalized),
    body: payload,
    cache: "no-store",
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) throw new Error("Syln reference upload failed");
  await verifySylnObject(url, bytes.byteLength);
  return { path: key, contentType: normalized, size: bytes.byteLength };
}

export async function deleteSylnObject(key: string) {
  const cfg = config();
  if (!key || key.startsWith("/") || key.split("/").some((part) => part === "..")) return false;
  const url = objectUrl(cfg.base, cfg.bucket, key);
  const response = await fetch(url, {
    method: "DELETE",
    headers: signedHeaders("DELETE", url, sha256("")),
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  return response.ok || response.status === 404;
}

export async function readSylnVideo(key: string, range?: string | null): Promise<SylnObject | null> {
  const cfg = config();
  if (!key || key.startsWith("/") || key.split("/").some((part) => part === "..")) return null;
  const url = objectUrl(cfg.base, cfg.bucket, key);
  const response = await fetch(url, {
    method: "GET",
    headers: signedHeaders("GET", url, sha256(""), undefined, range || undefined),
    cache: "no-store",
    signal: AbortSignal.timeout(180000)
  });
  if (response.status === 404) return null;
  if (!response.ok && response.status !== 206 && response.status !== 416) throw new Error("Syln storage read failed");
  const body = await response.arrayBuffer();
  return {
    body,
    contentType: String(response.headers.get("content-type") || "video/mp4").split(";")[0],
    contentLength: body.byteLength,
    contentRange: response.headers.get("content-range"),
    status: response.status
  };
}


/** Confirm a canonical result object can be read before issuing a playback/download link. */
export async function verifySylnVideoObject(key: string): Promise<boolean> {
  if (!key || !key.startsWith("results/")) return false;
  const probe = await readSylnVideo(key, "bytes=0-0");
  const validRange = /^bytes 0-0\/(\d+)$/.exec(String(probe?.contentRange || ""));
  return Boolean(probe && probe.status === 206 && probe.contentLength === 1 && validRange && Number(validRange[1]) > 0);
}

function awsEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase());
}

/** Short-lived GET URL that lets a provider download a private Syln object directly. */
export function presignSylnGetUrl(key: string, expiresSeconds = 3600) {
  if (!key || key.startsWith("/") || key.split("/").some((part) => part === "..")) throw new Error("Invalid Syln object key");
  const cfg = config();
  const safeExpires = Math.max(60, Math.min(604800, Math.floor(expiresSeconds)));
  const url = objectUrl(cfg.base, cfg.bucket, key);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const scope = date + "/" + cfg.region + "/s3/aws4_request";
  const params: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": cfg.accessKey + "/" + scope,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(safeExpires),
    "X-Amz-SignedHeaders": "host"
  };
  const canonicalQuery = Object.keys(params).sort().map((name) => awsEncode(name) + "=" + awsEncode(params[name])).join("&");
  const canonicalRequest = ["GET", url.pathname, canonicalQuery, "host:" + url.host + "\n", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const dateKey = hmac("AWS4" + cfg.secretKey, date);
  const regionKey = hmac(dateKey, cfg.region);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  url.search = canonicalQuery + "&X-Amz-Signature=" + signature;
  return url.toString();
}

/** Return a Syln object key only for URLs on the configured storage endpoint. */
export function sylnObjectKeyFromUrl(value: string) {
  try {
    const cfg = config();
    const url = new URL(value);
    const prefix = cfg.base.pathname.replace(/\/$/, "") + "/" + encodeURIComponent(cfg.bucket) + "/";
    if (url.origin !== cfg.base.origin || !url.pathname.startsWith(prefix)) return "";
    const key = decodeURIComponent(url.pathname.slice(prefix.length));
    if (!key || key.startsWith("/") || key.split("/").some((part) => part === "..")) return "";
    return key;
  } catch { return ""; }
}

/** Download a completed provider result and persist it in the canonical Syln bucket. */
export async function storeRemoteVideoInSyln(jobId: string, sourceUrl: string) {
  let target = new URL(sourceUrl);
  const isSafeTarget = (url: URL) => {
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const ip = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
    return url.protocol === "https:" && !url.username && !url.password && !ip &&
      host !== "localhost" && !host.endsWith(".localhost") && !host.endsWith(".local") &&
      !host.endsWith(".internal") && host !== "metadata.google.internal";
  };
  if (!isSafeTarget(target)) throw new Error("Unsafe provider video URL");
  let response: Response | null = null;
  for (let redirects = 0; redirects <= 5; redirects++) {
    response = await fetch(target, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(150000) }).catch((error) => {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("Provider video download timeout");
      }
      throw new Error("Provider video download request failed");
    });
    if (response.status < 300 || response.status >= 400) break;
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (!location || redirects === 5) throw new Error("Provider video redirect unavailable");
    target = new URL(location, target);
    if (!isSafeTarget(target)) throw new Error("Unsafe provider video redirect");
  }
  if (!response || !response.ok || !response.body) {
    const status = response?.status || 0;
    throw new Error("PROVIDER_HTTP_" + status);
  }
  const contentType = String(response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (!(contentType.startsWith("video/") || contentType === "application/octet-stream")) {
    await response.body.cancel().catch(() => undefined);
    throw new Error("PROVIDER_CONTENT_TYPE_" + (contentType || "missing").replace(/[^a-z0-9.+-]/gi, "_").slice(0, 48));
  }
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > VIDEO_RESULT_MAX_BYTES) {
    await response.body.cancel().catch(() => undefined);
    throw new Error("Video exceeds storage limit");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      let next: ReadableStreamReadResult<Uint8Array>;
      try {
        next = await reader.read();
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        if (name === "TimeoutError" || name === "AbortError") {
          throw new Error("Provider video download timeout");
        }
        throw new Error("Provider video download stream failed");
      }
      const { done, value } = next;
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > VIDEO_RESULT_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Video exceeds storage limit");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  if (!total) throw new Error("PROVIDER_EMPTY_BODY");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return storeSylnVideo(jobId, bytes.buffer as ArrayBuffer, contentType);
}

export async function storeProviderVideo(db: any, jobId: string, sourceUrl: string) {
  const parsed = new URL(sourceUrl);
  if (parsed.protocol !== "https:") throw new Error("Unsafe provider video URL");
  const response = await fetch(parsed.toString(), { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw new Error("Provider video could not be downloaded");
  const contentType = String(response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (!(contentType.startsWith("video/") || contentType === "application/octet-stream")) throw new Error("Provider result is not a video");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > VIDEO_RESULT_MAX_BYTES) throw new Error("Video exceeds storage limit");
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > VIDEO_RESULT_MAX_BYTES) throw new Error("Video exceeds storage limit");
  const ext = contentType === "video/webm" ? "webm" : contentType === "video/quicktime" ? "mov" : "mp4";
  const path = String(jobId) + "/result." + ext;
  const { error } = await db.storage.from(VIDEO_RESULT_BUCKET).upload(path, bytes, { contentType: contentType.startsWith("video/") ? contentType : "video/mp4", upsert: true, cacheControl: "31536000" });
  if (error) throw error;
  return { path, contentType: contentType.startsWith("video/") ? contentType : "video/mp4", size: bytes.byteLength };
}
export async function signedStoredVideoUrl(db: any, path: string) {
  const { data, error } = await db.storage.from(VIDEO_RESULT_BUCKET).createSignedUrl(path, 120);
  if (error || !data?.signedUrl) throw error || new Error("Video URL unavailable");
  return data.signedUrl;
}
export function internalVideoResultUrl(jobId: string) {
  return "/api/video/result?id=" + encodeURIComponent(jobId);
}
export function unauthorizedVideoResponse() {
  return NextResponse.json({ ok: false, error: "Video tidak dapat diakses." }, { status: 404 });
}
