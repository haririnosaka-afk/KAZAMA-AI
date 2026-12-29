import { NextRequest, NextResponse } from "next/server";
import { monitoringDb } from "@/lib/kazama-monitoring";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { presignSylnGetUrl, readSylnVideo, sylnObjectKeyFromUrl } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function adminDb() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const db = monitoringDb();
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return db;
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
    const db = await adminDb();
    const jobId = String(req.nextUrl.searchParams.get("job_id") || "");
    const kind = String(req.nextUrl.searchParams.get("kind") || "");
    if (!jobId || !["reference", "result"].includes(kind)) return NextResponse.json({ ok: false }, { status: 400 });
    const { data: job, error } = await db.from("generation_jobs")
      .select("id,user_id,status,reference_files,generation_options,result_url")
      .eq("id", jobId).maybeSingle();
    if (error || !job) return NextResponse.json({ ok: false }, { status: 404 });

    let key = "";
    let contentType = "application/octet-stream";
    if (kind === "result") {
      key = String(job.generation_options?.syln_result_path || "");
      if (!key || !key.startsWith("results/" + job.id + "/")) return NextResponse.json({ ok: false, error: "Hasil belum tersimpan di arsip." }, { status: 404 });
      contentType = String(job.generation_options?.syln_result_content_type || "video/mp4");
    } else {
      const mediaKind = String(req.nextUrl.searchParams.get("media_kind") || "");
      const index = Number(req.nextUrl.searchParams.get("index"));
      if (!["image", "video", "audio"].includes(mediaKind) || !Number.isInteger(index) || index < 0 || index > 50) return NextResponse.json({ ok: false }, { status: 400 });
      const refs = job.reference_files && typeof job.reference_files === "object" ? job.reference_files : {};
      const list = mediaKind === "image" ? refs.images : mediaKind === "video" ? refs.videos : refs.audios;
      const raw = Array.isArray(list) ? String(list[index] || "") : "";
      if (!raw) return NextResponse.json({ ok: false }, { status: 404 });
      key = inputKey(raw, String(job.user_id));
      if (!key) {
        // Older uploads may still be stored as Supabase signed URLs. Only fetch
        // URLs from this project's own storage endpoint and expected bucket.
        const supabaseOrigin = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).origin;
        const url = new URL(raw);
        if (url.origin !== supabaseOrigin || !url.pathname.includes("/storage/v1/object/sign/universeai-inputs/")) return NextResponse.json({ ok: false, error: "Referensi lama tidak tersedia di arsip." }, { status: 404 });
        const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000) });
        if (!response.ok || !response.body) return NextResponse.json({ ok: false }, { status: 404 });
        const type = String(response.headers.get("content-type") || "application/octet-stream").split(";")[0];
        return new NextResponse(response.body, { headers: { "Content-Type": type, "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" } });
      }
      if (!key.startsWith("inputs/" + String(job.user_id) + "/")) return NextResponse.json({ ok: false }, { status: 403 });
      contentType = mediaKind === "image" ? "image/jpeg" : mediaKind === "video" ? "video/mp4" : "audio/mpeg";
    }

    if (kind === "result") {
      const signedUrl = presignSylnGetUrl(key, 300);
      const response = NextResponse.redirect(signedUrl, 307);
      response.headers.set("Cache-Control", "private, no-store, max-age=0");
      response.headers.set("Referrer-Policy", "no-referrer");
      return response;
    }

    const stored = await readSylnVideo(key, req.headers.get("range"));
    if (!stored || !stored.body.byteLength) return NextResponse.json({ ok: false, error: "File tidak ditemukan di arsip." }, { status: 404 });
    const headers = new Headers({
      "Content-Type": stored.contentType || contentType,
      "Content-Length": String(stored.contentLength),
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Disposition": req.nextUrl.searchParams.get("download") === "1" ? 'attachment; filename="kazama-media"' : "inline",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes"
    });
    if (stored.contentRange) headers.set("Content-Range", stored.contentRange);
    return new NextResponse(stored.body, { status: stored.status, headers });
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    return NextResponse.json({ ok: false, error: status === 500 ? "Media monitoring belum dapat dimuat." : (error as Error).message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
