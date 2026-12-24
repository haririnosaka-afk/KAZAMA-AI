import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan belum siap.");
  return createClient(url, key, { auth: { persistSession: false } });
}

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
      "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
      "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
      "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/wav": "wav"
    };
    const ext = extensions[String(file.type || "").toLowerCase()];
    if (!ext) return NextResponse.json({ ok: false, error: "Format file tidak didukung." }, { status: 400 });
    const path = data.user.id + "/kupe-sml/" + crypto.randomUUID() + "." + ext;
    const db = adminDb();
    const { error: uploadError } = await db.storage.from("universeai-inputs").upload(path, Buffer.from(await file.arrayBuffer()), {
      contentType: file.type, upsert: false
    });
    if (uploadError) throw uploadError;
    const { data: signed, error: signedError } = await db.storage.from("universeai-inputs").createSignedUrl(path, 86400);
    if (signedError || !signed?.signedUrl) throw signedError || new Error("File belum dapat disiapkan.");
    return NextResponse.json({ ok: true, url: signed.signedUrl });
  } catch {
    return NextResponse.json({ ok: false, error: "File referensi belum dapat diunggah. Silakan coba kembali." }, { status: 502 });
  }
}
