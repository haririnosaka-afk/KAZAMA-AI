import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { readSylnVideo, sylnObjectKeyFromUrl } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

function inputKey(raw: string, userId: string) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return "";
    if (url.hostname === "kazamaai.my.id" && url.pathname === "/api/media/input") {
      const key = String(url.searchParams.get("key") || "");
      return key.startsWith("inputs/" + userId + "/") && !key.split("/").includes("..") ? key : "";
    }
    const key = sylnObjectKeyFromUrl(raw);
    return key.startsWith("inputs/" + userId + "/") ? key : "";
  } catch { return ""; }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await supabaseServer();
    const { data: { user }, error: authError } = await auth.auth.getUser();
    if (authError || !user) return NextResponse.json({ ok: false }, { status: 401 });
    const jobId = String(req.nextUrl.searchParams.get("id") || "");
    const mediaKind = String(req.nextUrl.searchParams.get("media_kind") || "");
    const index = Number(req.nextUrl.searchParams.get("index"));
    if (!jobId || !["image", "video", "audio"].includes(mediaKind) || !Number.isInteger(index) || index < 0 || index > 50) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    const db = dbAdmin();
    const { data: job, error } = await db.from("generation_jobs")
      .select("id,user_id,reference_files").eq("id", jobId).eq("user_id", user.id).maybeSingle();
    if (error || !job) return NextResponse.json({ ok: false }, { status: 404 });
    const refs = job.reference_files && typeof job.reference_files === "object" ? job.reference_files : {};
    const list = mediaKind === "image" ? refs.images : mediaKind === "video" ? refs.videos : refs.audios;
    const raw = Array.isArray(list) ? String(list[index] || "") : "";
    const key = raw ? inputKey(raw, String(user.id)) : "";
    if (!key) {
      try {
        const url = new URL(raw);
        const supabaseOrigin = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).origin;
        if (url.origin === supabaseOrigin && url.pathname.includes("/storage/v1/object/sign/universeai-inputs/")) {
          const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000) });
          if (response.ok && response.body) return new NextResponse(response.body, { headers: { "Content-Type": String(response.headers.get("content-type") || "application/octet-stream").split(";")[0], "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" } });
        }
      } catch {}
      return NextResponse.json({ ok: false, error: "Referensi tidak tersedia di arsip." }, { status: 404 });
    }
    const stored = await readSylnVideo(key, req.headers.get("range"));
    if (!stored || !stored.body.byteLength) return NextResponse.json({ ok: false }, { status: 404 });
    const headers = new Headers({
      "Content-Type": stored.contentType || (mediaKind === "image" ? "image/jpeg" : mediaKind === "video" ? "video/mp4" : "audio/mpeg"),
      "Content-Length": String(stored.contentLength),
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes"
    });
    if (stored.contentRange) headers.set("Content-Range", stored.contentRange);
    return new NextResponse(stored.body, { status: stored.status, headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Referensi belum dapat dimuat." }, { status: 503 });
  }
}
