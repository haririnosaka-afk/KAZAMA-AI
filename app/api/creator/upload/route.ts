import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { storeSylnInput } from "@/lib/video-result-storage";
import { issueUniverseUploadToken } from "@/lib/universeai-upload-token";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const auth = await supabaseServer();
    const { data, error } = await auth.auth.getUser();
    if (error || !data.user) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > 50 * 1024 * 1024) {
      return NextResponse.json({ ok: false, error: "File kosong atau melebihi batas 50 MB." }, { status: 400 });
    }
    const extensions: Record<string, string> = {
      "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/bmp": "bmp", "image/x-ms-bmp": "bmp", "image/avif": "avif",
      "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
      "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/wav": "wav", "audio/flac": "flac"
    };
    const ext = extensions[String(file.type || "").toLowerCase()];
    if (!ext) return NextResponse.json({ ok: false, error: "Format file tidak didukung." }, { status: 400 });
    const fileName = crypto.randomUUID() + "." + ext;
    const saved = await storeSylnInput(data.user.id, "kupe-sml", fileName, await file.arrayBuffer(), file.type);
    const access = issueUniverseUploadToken(data.user.id, saved.path, "kupe-sml");
    const origin = "https://kazamaai.my.id";
    const url = origin + "/api/media/input?kind=kupe-sml&key=" + encodeURIComponent(saved.path) + "&access=" + encodeURIComponent(access);
    return NextResponse.json({ ok: true, url });
  } catch {
    return NextResponse.json({ ok: false, error: "File referensi belum dapat diunggah. Silakan coba kembali." }, { status: 502 });
  }
}
