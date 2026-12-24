import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}
function safeHttps(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid media URL");
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1" || host.startsWith("10.") || host.startsWith("192.168.") || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) throw new Error("Invalid media host");
  return url;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await supabaseServer();
    const { data, error } = await auth.auth.getUser();
    if (error || !data.user) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 400 });
    const db = adminDb();
    const { data: job, error: jobError } = await db.from("generation_jobs")
      .select("id,result_url,status").eq("id", id).eq("user_id", data.user.id).eq("provider", "kupe_sml").maybeSingle();
    if (jobError || !job || job.status !== "succeeded" || !job.result_url) return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });

    let target = safeHttps(String(job.result_url));
    let upstream: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      upstream = await fetch(target, {
        method: "GET",
        headers: req.headers.get("range") ? { Range: String(req.headers.get("range")) } : {},
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(60000)
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get("location");
        if (!location || attempt === 3) throw new Error("Media redirect unavailable");
        target = safeHttps(new URL(location, target).toString());
        continue;
      }
      break;
    }
    if (!upstream || !upstream.ok && upstream.status !== 206) return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
    const headers = new Headers({
      "Content-Type": upstream.headers.get("content-type") || "video/mp4",
      "Cache-Control": "private, no-store, max-age=0",
      "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
      "Content-Disposition": "inline; filename=\"kazama-video.mp4\""
    });
    const length = upstream.headers.get("content-length");
    const range = upstream.headers.get("content-range");
    if (length) headers.set("Content-Length", length);
    if (range) headers.set("Content-Range", range);
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Video belum dapat diputar. Silakan coba kembali." }, { status: 502 });
  }
}
