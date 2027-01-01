import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { fetchWithRetry } from "@/lib/universal-provider-engine";
import { verifyVideoShareToken } from "@/lib/video-share-token";
import { presignSylnGetUrl, readSylnVideo, readBoundedVideoResponse, storeSylnVideo, verifySylnVideoObject } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const PROVIDER_BASE = "https://api.posbot.web.id/api/v1";
const isAllowedResultUrl = (value: string) => {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
    if (host === "cdn.posbot.web.id" || host.endsWith(".posbot.web.id")) return true;
    if (host === "b2.universeai.id") return /^\/videos\/result_[a-f0-9-]+\.mp4$/i.test(parsed.pathname);
    if (host === "api.universeai.id") return /^\/v1\/tasks\/[a-f0-9-]+\/output$/i.test(parsed.pathname);
    if (host === "seedanceoflegends.com") return /^\/mxout\/[a-f0-9]{32}\.mp4$/i.test(parsed.pathname);
    return false;
  } catch {
    return false;
  }
};

function extractResultUrl(value: any): string {
  const candidates = [
    value?.result_url, value?.video_url, value?.output_url, value?.download_url, value?.file_url, value?.url,
    value?.result?.url, value?.result?.video_url, value?.result?.result_url,
    value?.output?.url, value?.output?.video_url,
    value?.data?.result_url, value?.data?.video_url, value?.data?.output_url, value?.data?.url,
    value?.data?.result?.url, value?.data?.result?.video_url, value?.data?.output?.url,
    value?.job?.result_url, value?.job?.video_url, value?.job?.result?.url,
    value?.data?.job?.result_url, value?.data?.job?.video_url, value?.data?.job?.result?.url
  ];
  return String(candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item)) || "");
}

async function fetchProviderStatus(taskId: string) {
  const apiKey = String(process.env.POSBOT_API_KEY || "").trim();
  if (!apiKey || !taskId) return null;
  for (const endpoint of ["/status/"]) {
    try {
      const response = await fetchWithRetry(PROVIDER_BASE + endpoint + encodeURIComponent(taskId), {
        headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
        cache: "no-store"
      }, { attempts: 2, timeoutMs: 20000, baseDelayMs: 800 });
      if (response.status === 404 || response.status === 405) continue;
      if (!response.ok) continue;
      return await response.json().catch(() => null);
    } catch {
      // Try the alternate status endpoint.
    }
  }
  return null;
}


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

async function fetchVideo(source: string, headers: Headers) {
  let target = new URL(source);
  for (let redirect = 0; redirect <= 5; redirect++) {
    if (!isAllowedResultUrl(target.toString())) throw new Error("Untrusted video redirect");
    const response = await fetchWithRetry(target.toString(), {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "manual"
    }, { attempts: 2, timeoutMs: 60000, baseDelayMs: 1000 });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (!location || redirect === 5) throw new Error("Video redirect unavailable");
    target = new URL(location, target);
  }
  throw new Error("Video redirect unavailable");
}

export async function GET(req: NextRequest) {
  try {
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 503 });
    const db = createClient(url, key, { auth: { persistSession: false } });

    let userId = "";
    const shareToken = String(req.nextUrl.searchParams.get("access") || "");
    if (shareToken) {
      const shared = verifyVideoShareToken(shareToken);
      if (!shared || shared.id !== id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan atau tautan sudah kedaluwarsa." }, { status: 404 });
      userId = shared.userId;
    }
    const expectedSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
    const suppliedSecret = String(req.headers.get("x-kazama-internal-secret") || "");
    const telegramUserId = Number(req.headers.get("x-kazama-telegram-user-id") || 0);
    if (userId) {
      // The signed, expiring link is bound to this exact job and owner.
    } else if (expectedSecret && suppliedSecret === expectedSecret && Number.isSafeInteger(telegramUserId) && telegramUserId > 0) {
      const [{ data: linked }, { data: native }] = await Promise.all([
        db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle(),
        db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle()
      ]);
      userId = String(linked?.user_id || native?.user_id || "");
      if (!userId) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
    } else {
      const auth = await supabaseServer();
      const { data: { user }, error } = await auth.auth.getUser();
      if (error || !user) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });
      userId = user.id;
    }

    const { data: job, error: jobError } = await db.from("generation_jobs")
      .select("user_id,provider,status,generation_options,result_url,result_storage_path,provider_job_id,provider_task_id")
      .eq("id", id).maybeSingle();
    if (jobError || !job || job.user_id !== userId || job.status !== "succeeded") {
      return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
    }

    const rangeRequest = req.headers.get("range");
    const sylnPath = String(job.generation_options?.syln_result_path || "");
    if (sylnPath) {
      if (!sylnPath.startsWith("results/" + id + "/")) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
      if (req.nextUrl.searchParams.get("download") !== "1" && await verifySylnVideoObject(sylnPath)) {
        const signedUrl = presignSylnGetUrl(sylnPath, 300);
        const response = NextResponse.redirect(signedUrl, 307);
        response.headers.set("Cache-Control", "private, no-store, max-age=0");
        response.headers.set("Referrer-Policy", "no-referrer");
        return response;
      }
      const stored = await readSylnVideo(sylnPath, rangeRequest);
      if (stored) {
        const headers = new Headers({
          "Content-Type": stored.contentType,
          "Content-Length": String(stored.contentLength),
          "Cache-Control": "private, no-store, max-age=0, no-transform",
          "Accept-Ranges": "bytes",
          "Content-Disposition": req.nextUrl.searchParams.get("download") === "1" ? 'attachment; filename="kazama-video.mp4"' : 'inline; filename="kazama-video.mp4"',
          "X-Content-Type-Options": "nosniff"
        });
        if (stored.contentRange) headers.set("Content-Range", stored.contentRange);
        return new NextResponse(stored.body, { status: stored.status, headers });
      }
    }

    // Migrate legacy result objects into the canonical Syln store before serving.
    const legacyPath = String(job.result_storage_path || job.generation_options?.result_storage_path || "");
    if (legacyPath) {
      const { data: legacy, error: legacyError } = await db.storage.from("universeai-results").download(legacyPath);
      if (legacyError || !legacy) {
      const legacyStatus = Number((legacyError as any)?.statusCode || (legacyError as any)?.status || 0);
      const missing = !legacyError || legacyStatus === 404 || legacyStatus === 410;
      const headers = new Headers({ "Cache-Control": "no-store" });
      if (missing) headers.set("X-Kazama-Source-Status", String(legacyStatus === 410 ? 410 : 404));
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: missing ? 404 : 503, headers });
    }
      const bytes = await readBoundedVideoResponse(new Response(legacy.stream(), { headers: { "content-length": String(legacy.size), "content-type": legacy.type || "video/mp4" } }), 300 * 1024 * 1024);
      if (!bytes.byteLength || bytes.byteLength > 300 * 1024 * 1024) {
        return NextResponse.json({ ok: false, error: "Hasil video belum dapat dipindahkan ke penyimpanan utama." }, { status: 503 });
      }
      try {
        const saved = await storeSylnVideo(id, bytes, legacy.type || "video/mp4");
        const nextOptions = { ...(job.generation_options || {}), syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size };
        const { error: saveError } = await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: new Date().toISOString() })
          .eq("id", id).eq("user_id", userId).eq("status", "succeeded");
        if (saveError) throw saveError;
        const stored = await readSylnVideo(saved.path, rangeRequest);
        if (!stored) throw new Error("Stored result unavailable");
        const responseHeaders = new Headers({
          "Content-Type": stored.contentType,
          "Content-Length": String(stored.contentLength),
          "Cache-Control": "private, no-store, max-age=0, no-transform",
          "Accept-Ranges": "bytes",
          "Content-Disposition": req.nextUrl.searchParams.get("download") === "1" ? 'attachment; filename="kazama-video.mp4"' : 'inline; filename="kazama-video.mp4"',
          "X-Content-Type-Options": "nosniff"
        });
        if (stored.contentRange) responseHeaders.set("Content-Range", stored.contentRange);
        return new NextResponse(stored.body, { status: stored.status, headers: responseHeaders });
      } catch (error) {
        console.error("[KAZAMA] Legacy result migration to Syln failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
        return NextResponse.json({ ok: false, error: "Hasil video sedang dipindahkan ke penyimpanan utama. Silakan coba kembali." }, { status: 503 });
      }
    }

    let source = String(job.result_url || job.generation_options?.provider_result_url || "");
    if (!isAllowedResultUrl(source)) {
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });
    }

    const headers = new Headers();
    // Fetch the complete result once so KAZAMA can persist it in its own storage.
    let upstream = await fetchVideo(source, headers);
    let finalUrl = upstream.url || source;
    let finalHost = "";
    try { finalHost = new URL(finalUrl).hostname.toLowerCase(); } catch {}
    const upstreamIsSafe = isAllowedResultUrl(finalUrl);

    // CDN links can expire or become unavailable after the generation completed.
    // Refresh the task status and try its latest result URL before returning an error.
    const expiredOrUnavailable = [401, 403, 404, 410].includes(upstream.status);
    if ((!upstream.ok || !upstream.body || !upstreamIsSafe) && (expiredOrUnavailable || !upstreamIsSafe)) {
      await upstream.body?.cancel().catch(() => undefined);
      const taskId = String(job.provider_job_id || job.provider_task_id || "");
      let remote: any = null;
      if (job.provider === "posbot") { try { remote = await fetchProviderStatus(taskId); } catch { /* Preserve the original source HTTP status for recovery policy. */ } }
      const refreshedUrl = extractResultUrl(remote);
      if (refreshedUrl && isAllowedResultUrl(refreshedUrl) && refreshedUrl !== source) {
        const refreshed = await fetchVideo(refreshedUrl, headers);
        const refreshedFinalUrl = refreshed.url || refreshedUrl;
        if (refreshed.ok && refreshed.body && isAllowedResultUrl(refreshedFinalUrl)) {
          const nextOptions = { ...(job.generation_options || {}), provider_result_url: refreshedUrl, _kazama_result_url_refreshed_at: new Date().toISOString() };
          const { error: saveError } = await db.from("generation_jobs").update({
            result_url: refreshedUrl,
            generation_options: nextOptions,
            updated_at: new Date().toISOString()
          }).eq("id", id).eq("user_id", userId).eq("status", "succeeded");
          if (saveError) {
            await refreshed.body.cancel().catch(() => undefined);
            throw saveError;
          }
          upstream = refreshed;
          finalUrl = refreshedFinalUrl;
          finalHost = new URL(finalUrl).hostname.toLowerCase();
          source = refreshedUrl;
        } else {
          await refreshed.body?.cancel().catch(() => undefined);
          upstream = refreshed;
        }
      }
    }

    finalUrl = upstream.url || source;
    if (!upstream.ok || !upstream.body) {
      const responseHeaders = new Headers({ "Cache-Control": "no-store" });
      if ([401, 403, 404, 410].includes(Number(upstream.status))) responseHeaders.set("X-Kazama-Source-Status", String(upstream.status));
      return NextResponse.json({ ok: false, error: "Video sedang belum dapat diputar. Coba beberapa saat lagi." }, { status: 503, headers: responseHeaders });
    }
    finalHost = new URL(finalUrl).hostname.toLowerCase();
    if (!isAllowedResultUrl(finalUrl)) {
      await upstream.body.cancel().catch(() => undefined);
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 502 });
    }

    const sourceType = String(upstream.headers.get("content-type") || "").split(";")[0].toLowerCase();
    const declaredBytes = Number(upstream.headers.get("content-length") || 0);
    if (upstream.body && (sourceType.startsWith("video/") || sourceType === "application/octet-stream") && (!declaredBytes || declaredBytes <= 300 * 1024 * 1024)) {
      const bytes = await readBoundedMedia(upstream.body, 300 * 1024 * 1024);
      if (bytes && bytes.byteLength > 0 && bytes.byteLength <= 300 * 1024 * 1024) {
        try {
          const saved = await storeSylnVideo(id, bytes, sourceType);
          const nextOptions = { ...(job.generation_options || {}), syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size };
          const { error: saveError } = await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: new Date().toISOString() })
            .eq("id", id).eq("user_id", userId).eq("status", "succeeded");
          if (saveError) throw saveError;
          const all = new Uint8Array(bytes);
          let output = all;
          let status = 200;
          const range = rangeRequest;
          const headers = new Headers({
            "Content-Type": saved.contentType,
            "Cache-Control": "private, no-store, max-age=0, no-transform",
            "Accept-Ranges": "bytes",
            "Content-Disposition": req.nextUrl.searchParams.get("download") === "1" ? 'attachment; filename="kazama-video.mp4"' : 'inline; filename="kazama-video.mp4"',
            "X-Content-Type-Options": "nosniff"
          });
          if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
            if (match) {
              const start = match[1] ? Number(match[1]) : Math.max(0, all.length - Number(match[2] || 0));
              const end = match[2] ? Math.min(all.length - 1, Number(match[2])) : all.length - 1;
              if (start > end || start >= all.length) return new NextResponse(null, { status: 416, headers: { "Content-Range": "bytes */" + all.length } });
              output = all.slice(start, end + 1);
              status = 206;
              headers.set("Content-Range", "bytes " + start + "-" + end + "/" + all.length);
            }
          }
          headers.set("Content-Length", String(output.byteLength));
          return new NextResponse(output, { status, headers });
        } catch (error) {
          console.error("[KAZAMA] Required Syln persistence failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
          return NextResponse.json({ ok: false, error: "Hasil video sedang disimpan ke Syln. Silakan coba kembali beberapa saat lagi." }, { status: 503 });
        }
      }
    }

    await upstream.body?.cancel().catch(() => undefined);
    return NextResponse.json({ ok: false, error: "Video belum berhasil disimpan ke Syln. Pengiriman hasil ditahan dan dapat dicoba kembali." }, { status: 503 });
  } catch (error) {
    console.error("[KAZAMA] Video result proxy failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, error: "Video belum dapat diputar." }, { status: 503 });
  }
}
