import { NextRequest, NextResponse } from "next/server";
import { monitoringDb } from "@/lib/kazama-monitoring";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { presignSylnGetUrl, readBoundedVideoResponse, readSylnVideo, storeRemoteVideoInSyln, storeSylnVideo, sylnObjectKeyFromUrl, verifySylnVideoObject } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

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
      .select("id,user_id,status,reference_files,generation_options,result_url,result_storage_path")
      .eq("id", jobId).maybeSingle();
    if (error || !job) return NextResponse.json({ ok: false }, { status: 404 });

    let key = "";
    let contentType = "application/octet-stream";
    if (kind === "result") {
      key = String(job.generation_options?.syln_result_path || "");
      contentType = String(job.generation_options?.syln_result_content_type || "video/mp4");
      if (key && !(await verifySylnVideoObject(key))) key = "";
      if (!key && job.result_storage_path) {
        const { data: legacyFile, error: legacyError } = await db.storage.from("universeai-results").download(String(job.result_storage_path));
        if (!legacyError && legacyFile) {
          const bytes = await readBoundedVideoResponse(new Response(legacyFile.stream(), { headers: { "content-length": String(legacyFile.size), "content-type": legacyFile.type || "video/mp4" } }), 300 * 1024 * 1024);
          const stored = await storeSylnVideo(String(job.id), bytes, legacyFile.type || "video/mp4");
          const nextOptions = { ...(job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {}), syln_result_path: stored.path, syln_result_content_type: stored.contentType, syln_result_size: stored.size, _kazama_syln_saved_at: new Date().toISOString(), _kazama_web_ready_at: new Date().toISOString() };
          const { error: persistError } = await db.from("generation_jobs").update({ generation_options: nextOptions, updated_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", job.user_id).eq("status", job.status);
          if (persistError) throw persistError;
          key = stored.path;
          contentType = stored.contentType;
        }
      }
      // Legacy successful jobs may have a valid render URL but no canonical
      // Syln object yet. Persist that exact output on first admin playback.
      if (!key && job.result_url && /^https:\/\//i.test(String(job.result_url))) {
        try {
          const stored = await storeRemoteVideoInSyln(String(job.id), String(job.result_url));
          const nextOptions = {
            ...(job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {}),
            syln_result_path: stored.path,
            syln_result_content_type: stored.contentType,
            syln_result_size: stored.size,
            _kazama_syln_saved_at: new Date().toISOString(),
            _kazama_web_ready_at: new Date().toISOString()
          };
          const { error: persistError } = await db.from("generation_jobs")
            .update({ generation_options: nextOptions, updated_at: new Date().toISOString() })
            .eq("id", job.id).eq("user_id", job.user_id).eq("status", job.status);
          if (persistError) throw persistError;
          key = stored.path;
          contentType = stored.contentType;
        } catch {
          return NextResponse.json({ ok: false, error: "Video lama sedang dipulihkan ke penyimpanan. Silakan coba kembali." }, { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
        }
      }
      if (!key || !key.startsWith("results/" + job.id + "/")) return NextResponse.json({ ok: false, error: "Hasil belum tersedia di arsip." }, { status: 404 });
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
      if (!(await verifySylnVideoObject(key))) return NextResponse.json({ ok: false, error: "Hasil video belum dapat dibaca dari arsip." }, { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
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
