import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";\nimport { verifySmlVideoShareToken } from "@/lib/sml-video-share-token";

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

export async function GET(req: NextRequest) {
  try {
    const auth = await supabaseServer();
    const { data: authData, error: authError } = await auth.auth.getUser();
    if (authError || !authData.user) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 400 });
    const db = adminDb();
    const { data: job, error } = await db.from("generation_jobs")
      .select("id,result_url,status").eq("id", id).eq("user_id", userId)
      .eq("provider", "kupe_seedance26_flash").maybeSingle();
    if (error || !job || job.status !== "succeeded" || !job.result_url) {
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });
    }
    const target = safeUrl(String(job.result_url));
    const headers = new Headers();
    const range = req.headers.get("range");
    if (range) headers.set("Range", range);
    const upstream = await fetch(target, { headers, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30000) });
    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => undefined);
      return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
    }
    const type = String(upstream.headers.get("content-type") || "").split(";")[0].toLowerCase();
    if (!(type.startsWith("video/") || type === "application/octet-stream")) {
      await upstream.body?.cancel().catch(() => undefined);
      return NextResponse.json({ ok: false, error: "Hasil video belum dapat diputar." }, { status: 502 });
    }
    const responseHeaders = new Headers({
      "Content-Type": type,
      "Cache-Control": "private, no-store, max-age=0, no-transform",
      "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
      "Content-Disposition": req.nextUrl.searchParams.get("download") === "1"
        ? 'attachment; filename="kazama-video.mp4"'
        : 'inline; filename="kazama-video.mp4"',
      "X-Accel-Buffering": "no"
    });
    for (const key of ["content-length", "content-range", "etag", "last-modified"]) {
      const value = upstream.headers.get(key);
      if (value) responseHeaders.set(key === "content-length" ? "Content-Length" : key === "content-range" ? "Content-Range" : key === "etag" ? "ETag" : "Last-Modified", value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
  }
}
