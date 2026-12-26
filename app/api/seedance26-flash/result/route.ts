import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { verifySmlVideoShareToken } from "@/lib/sml-video-share-token";
import { getSeedance26FlashStatus } from "@/lib/kupe/seedance26-flash";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

function safeUrl(value: string) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password ||
      host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) throw new Error("Invalid media URL");
  return url;
}

async function resolveUserId(req: NextRequest, jobId: string) {
  const access = String(req.nextUrl.searchParams.get("access") || "");
  const claims = access ? verifySmlVideoShareToken(access) : null;
  if (claims && claims.jobId === jobId) return claims.userId;

  const secret = String(req.headers.get("x-kazama-internal-secret") || "");
  const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const telegramId = Number(req.headers.get("x-kazama-telegram-user-id") || 0);
  if (expected && secret === expected && Number.isSafeInteger(telegramId) && telegramId > 0) {
    const db = adminDb();
    const [{ data: linked }, { data: native }] = await Promise.all([
      db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
      db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
    ]);
    return String(linked?.user_id || native?.user_id || "");
  }

  const auth = await supabaseServer();
  const { data, error } = await auth.auth.getUser();
  if (error || !data.user) return "";
  return String(data.user.id);
}

async function fetchMedia(initial: URL, range: string | null) {
  let target = initial;
  for (let attempt = 0; attempt <= 5; attempt++) {
    const headers = new Headers();
    if (range) headers.set("Range", range);
    const response = await fetch(target, {
      headers, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30000)
    });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (!location || attempt === 5) throw new Error("Media redirect unavailable");
    target = safeUrl(new URL(location, target).toString());
  }
  throw new Error("Media unavailable");
}

export async function GET(req: NextRequest) {
  try {
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 400 });
    const userId = await resolveUserId(req, id);
    if (!userId) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });
    const db = adminDb();
    const { data: job, error } = await db.from("generation_jobs")
      .select("id,result_url,status,provider_job_id,provider_task_id").eq("id", id).eq("user_id", userId)
      .eq("provider", "kupe_seedance26_flash").maybeSingle();
    if (error || !job || job.status !== "succeeded" || !job.result_url) {
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });
    }
    let target = safeUrl(String(job.result_url));
    let upstream = await fetchMedia(target, req.headers.get("range"));
    if (upstream.status === 403 || upstream.status === 404) {
      await upstream.body?.cancel().catch(() => undefined);
      const remoteId = String(job.provider_job_id || job.provider_task_id || "");
      if (remoteId) {
        try {
          const refreshed = await getSeedance26FlashStatus(remoteId);
          const nextUrl = ["done", "succeeded", "success", "completed"].includes(String(refreshed.status).toLowerCase()) ? String(refreshed.outputUrl || "") : "";
          if (nextUrl) {
            target = safeUrl(nextUrl);
            await db.from("generation_jobs").update({ result_url: target.toString(), updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", userId);
            upstream = await fetchMedia(target, req.headers.get("range"));
          }
        } catch {}
      }
    }
    if (!upstream.ok && upstream.status !== 206 && upstream.status !== 416) {
      await upstream.body?.cancel().catch(() => undefined);
      return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
    }
    const type = String(upstream.headers.get("content-type") || "").split(";")[0].toLowerCase();
    if (upstream.status !== 416 && !(type.startsWith("video/") || type === "application/octet-stream")) {
      await upstream.body?.cancel().catch(() => undefined);
      return NextResponse.json({ ok: false, error: "Hasil video belum dapat diputar." }, { status: 502 });
    }
    const headers = new Headers({
      "Cache-Control": "private, no-store, max-age=0, no-transform",
      "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
      "Content-Disposition": req.nextUrl.searchParams.get("download") === "1"
        ? 'attachment; filename="kazama-video.mp4"'
        : 'inline; filename="kazama-video.mp4"',
      "X-Accel-Buffering": "no"
    });
    if (type && upstream.status !== 416) headers.set("Content-Type", type);
    for (const key of ["content-length", "content-range", "etag", "last-modified"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key === "content-length" ? "Content-Length" : key === "content-range" ? "Content-Range" : key === "etag" ? "ETag" : "Last-Modified", value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
  }
}
