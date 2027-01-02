import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { verifySmlVideoShareToken } from "@/lib/sml-video-share-token";
import { fetchWithRetry } from "@/lib/universal-provider-engine";
import { presignSylnGetUrl, readSylnVideo, storeSylnVideo } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}
async function resultUser(req: NextRequest) {
  const secret = String(req.headers.get("x-kazama-internal-secret") || "");
  const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const telegramId = Number(req.headers.get("x-kazama-telegram-user-id") || 0);
  if (expected && secret === expected && Number.isSafeInteger(telegramId) && telegramId > 0) {
    const db = adminDb();
    const [{ data: linked }, { data: native }] = await Promise.all([
      db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
      db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
    ]);
    const userId = String(linked?.user_id || native?.user_id || "");
    if (!userId) throw new Error("Akun Telegram belum terhubung.");
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error || !data.user) throw new Error("Akun Telegram tidak ditemukan.");
    return data.user;
  }
  const auth = await supabaseServer();
  const { data, error } = await auth.auth.getUser();
  if (error || !data.user) throw new Error("Silakan masuk terlebih dahulu.");
  return data.user;
}
function outputUrl(payload: any) {
  const candidates = [
    payload?.output_url, payload?.result_url, payload?.video_url, payload?.download_url, payload?.file_url, payload?.url,
    payload?.data?.output_url, payload?.data?.result_url, payload?.data?.video_url, payload?.data?.download_url, payload?.data?.url,
    payload?.result?.output_url, payload?.result?.result_url, payload?.result?.video_url, payload?.result?.url,
    payload?.data?.result?.output_url, payload?.data?.result?.result_url, payload?.data?.result?.video_url, payload?.data?.result?.url,
    payload?.task?.output_url, payload?.task?.result_url, payload?.task?.video_url, payload?.task?.result?.url,
    payload?.data?.task?.output_url, payload?.data?.task?.result_url, payload?.data?.task?.video_url, payload?.data?.task?.result?.url
  ];
  const value = candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item));
  return value ? String(value) : "";
}
async function refreshedSmlUrl(job: any) {
  const remoteId = String(job.provider_job_id || job.provider_task_id || "");
  const key = String(process.env.SML_API_KEY || "").trim();
  if (!remoteId || !key) return "";
  try {
    const response = await fetchWithRetry("https://api.smlgen1.biz.id/sml-api/v1/status/" + encodeURIComponent(remoteId), {
      headers: { Accept: "application/json", "X-SML-Key": key },
      cache: "no-store"
    }, { attempts: 3, timeoutMs: 15000, baseDelayMs: 800 });
    if (!response.ok) return "";
    const payload = await response.json().catch(() => ({}));
    const url = outputUrl(payload);
    if (!url) return "";
    return safeHttps(url).toString();
  } catch {
    return "";
  }
}

// Bound the time spent waiting for response headers, but do not attach a
// timeout signal to the returned body stream. Large videos may take longer
// than a minute to download on a slow mobile connection.

async function readBoundedMedia(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<ArrayBuffer | null> {
  const reader = body.getReader();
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
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!total) return null;
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output.buffer;
}

async function fetchMediaHeaders(target: URL, range: string | null) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(target, {
        method: "GET",
        headers: range ? { Range: range } : {},
        redirect: "manual",
        cache: "no-store",
        signal: controller.signal
      });
      clearTimeout(timer);
      if (![408, 425, 429].includes(response.status) && response.status < 500) return response;
      lastError = new Error("Temporary media response");
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("Media source unavailable");
}

async function fetchMediaWithRedirects(initialUrl: URL, range: string | null) {
  let target = initialUrl;
  for (let redirect = 0; redirect <= 5; redirect++) {
    const response = await fetchMediaHeaders(target, range);
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (!location || redirect === 5) throw new Error("Media redirect unavailable");
    target = safeHttps(new URL(location, target).toString());
  }
  throw new Error("Media redirect unavailable");
}
function safeHttps(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid media URL");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isIpLiteral = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
  const blocked = isIpLiteral || host === "localhost" || host.endsWith(".localhost") ||
    host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost") ||
    host === "metadata.google.internal";
  if (blocked) throw new Error("Invalid media host");
  return url;
}

export async function GET(req: NextRequest) {
  try {
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 400 });
    const access = String(req.nextUrl.searchParams.get("access") || "");
    const claims = access ? verifySmlVideoShareToken(access) : null;
    let userId = claims && claims.jobId === id ? claims.userId : "";
    if (!userId) {
      const user = await resultUser(req);
      userId = String(user.id || "");
    }
    const db = adminDb();
    const { data: job, error: jobError } = await db.from("generation_jobs")
      .select("id,result_url,status,provider_job_id,provider_task_id,generation_options").eq("id", id).eq("user_id", userId).eq("provider", "kupe_sml").maybeSingle();
    if (jobError || !job || job.status !== "succeeded") return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });

    const rangeRequest = req.headers.get("range");
    const storedKey = String(job.generation_options?.syln_result_path || "");
    if (storedKey) {
      if (!storedKey.startsWith("results/" + id + "/")) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
      if (req.nextUrl.searchParams.get("download") !== "1") {
        // Never issue a presigned link based only on database metadata. Confirm
        // the canonical object is readable before redirecting the customer.
        const probe = await readSylnVideo(storedKey, "bytes=0-0");
        const validRange = /^bytes 0-0\/(\d+)$/.exec(String(probe?.contentRange || ""));
        if (!probe || probe.status !== 206 || probe.contentLength !== 1 || !validRange) {
          return NextResponse.json({ ok: false, error: "Hasil video sedang diperiksa di penyimpanan. Silakan coba kembali beberapa saat lagi." }, { status: 503 });
        }
        const signedUrl = presignSylnGetUrl(storedKey, 300);
        const response = NextResponse.redirect(signedUrl, 307);
        response.headers.set("Cache-Control", "private, no-store, max-age=0");
        response.headers.set("Referrer-Policy", "no-referrer");
        return response;
      }
      const stored = await readSylnVideo(storedKey, rangeRequest);
      if (stored) {
        const headers = new Headers({
          "Cache-Control": "private, no-store, max-age=0, no-transform",
          "Accept-Ranges": "bytes",
          "Content-Disposition": 'attachment; filename="kazama-video.mp4"',
          "X-Accel-Buffering": "no",
          "Content-Type": stored.contentType
        });
        if (stored.contentRange) headers.set("Content-Range", stored.contentRange);
        headers.set("Content-Length", String(stored.contentLength));
        return new NextResponse(stored.body, { status: stored.status, headers });
      }
      return NextResponse.json({ ok: false, error: "Hasil video belum dapat dibaca dari penyimpanan. Silakan coba kembali beberapa saat lagi." }, { status: 503 });
    }
    if (!job.result_url) return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });

    // Unified jobs use an internal KAZAMA result URL. Never fetch that URL
    // recursively as if it were an upstream provider video.
    if (job.generation_options?.transport === "unified") {
      return NextResponse.json({ ok: false, error: "Hasil video sedang dipulihkan dari penyimpanan. Silakan coba kembali beberapa saat lagi." }, { status: 503 });
    }
    let target = safeHttps(String(job.result_url));
    let upstream = await fetchMediaWithRedirects(target, null);

    // Provider result links can expire. Refresh the URL once from the job
    // status endpoint, then retry the same byte range against the fresh link.
    if ([401, 403, 404, 410].includes(upstream.status)) {
      await upstream.body?.cancel().catch(() => undefined);
      const fresh = await refreshedSmlUrl(job);
      if (fresh && fresh !== target.toString()) {
        target = safeHttps(fresh);
        upstream = await fetchMediaWithRedirects(target, rangeRequest);
        if (upstream.ok || upstream.status === 206) {
          const { error: refreshSaveError } = await db.from("generation_jobs")
            .update({ result_url: target.toString(), updated_at: new Date().toISOString() })
            .eq("id", id).eq("user_id", userId).eq("provider", "kupe_sml").eq("status", "succeeded");
          if (refreshSaveError) {
            await upstream.body?.cancel().catch(() => undefined);
            throw refreshSaveError;
          }
        }
      }
    }

    if (upstream.ok && upstream.body) {
      const sourceType = String(upstream.headers.get("content-type") || "").split(";")[0].toLowerCase();
      const declaredBytes = Number(upstream.headers.get("content-length") || 0);
      if ((sourceType.startsWith("video/") || sourceType === "application/octet-stream") && (!declaredBytes || declaredBytes <= 300 * 1024 * 1024)) {
        const bytes = await readBoundedMedia(upstream.body, 300 * 1024 * 1024);
        if (bytes && bytes.byteLength > 0 && bytes.byteLength <= 300 * 1024 * 1024) {
          try {
            const saved = await storeSylnVideo(id, bytes, sourceType);
            const nextOptions = { ...(job.generation_options || {}), syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size };
            const { error: saveError } = await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: new Date().toISOString() })
              .eq("id", id).eq("user_id", userId).eq("provider", "kupe_sml").eq("status", "succeeded");
            if (saveError) throw saveError;
            const headers = new Headers({
              "Cache-Control": "private, no-store, max-age=0, no-transform",
              "Accept-Ranges": "bytes",
              "Content-Disposition": req.nextUrl.searchParams.get("download") === "1" ? 'attachment; filename="kazama-video.mp4"' : 'inline; filename="kazama-video.mp4"',
              "X-Accel-Buffering": "no",
              "Content-Type": saved.contentType
            });
            let output = new Uint8Array(bytes);
            let status = 200;
            if (rangeRequest) {
              const match = /^bytes=(\d*)-(\d*)$/.exec(rangeRequest.trim());
              if (match) {
                const start = match[1] ? Number(match[1]) : Math.max(0, output.length - Number(match[2] || 0));
                const end = match[2] ? Math.min(output.length - 1, Number(match[2])) : output.length - 1;
                if (start <= end && start < output.length) {
                  output = output.slice(start, end + 1);
                  status = 206;
                  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + bytes.byteLength);
                } else {
                  return new NextResponse(null, { status: 416, headers: { "Content-Range": "bytes */" + bytes.byteLength } });
                }
              }
            }
            headers.set("Content-Length", String(output.byteLength));
            return new NextResponse(output, { status, headers });
          } catch (error) {
            console.error("[KAZAMA] Required Syln persistence failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
            return NextResponse.json({ ok: false, error: "Hasil video sedang disimpan ke Syln. Silakan coba kembali beberapa saat lagi." }, { status: 503 });
          }
        } else {
          upstream = new Response(bytes, { status: 200, headers: { "Content-Type": sourceType } });
        }
      }
    }

    await upstream.body?.cancel().catch(() => undefined);
    return NextResponse.json({ ok: false, error: "Video belum berhasil disimpan ke Syln. Hasil belum dapat dikirim." }, { status: 503 });
  } catch {
    return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
  }
}
