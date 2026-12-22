import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 30 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]);

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const { data: auth, error } = await supabase.auth.getUser();
  if (error || !auth.user) return NextResponse.json({ ok: false, error: "Silakan masuk untuk mengunggah media." }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "Pilih file terlebih dahulu." }, { status: 400 });
  if (!ALLOWED.has(file.type)) return NextResponse.json({ ok: false, error: "Format file belum didukung." }, { status: 415 });
  if (file.size < 1 || file.size > MAX_BYTES) return NextResponse.json({ ok: false, error: "Ukuran file maksimal 30 MB." }, { status: 413 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ ok: false, error: "Layanan unggah belum siap." }, { status: 503 });
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const path = auth.user.id + "/" + crypto.randomUUID() + "." + ext;
  const bytes = Buffer.from(await file.arrayBuffer());
  const { error: uploadError } = await admin.storage.from("kazama-temp-uploads").upload(path, bytes, { contentType: file.type, upsert: false });
  if (uploadError) return NextResponse.json({ ok: false, error: "File belum berhasil diunggah. Coba lagi." }, { status: 502 });
  const { data: signed, error: signedError } = await admin.storage.from("kazama-temp-uploads").createSignedUrl(path, 60 * 60 * 24);
  if (signedError || !signed?.signedUrl) {
    await admin.storage.from("kazama-temp-uploads").remove([path]);
    return NextResponse.json({ ok: false, error: "Tautan media belum dapat disiapkan." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, url: signed.signedUrl, type: file.type, name: file.name });
}
