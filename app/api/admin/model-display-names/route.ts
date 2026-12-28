import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";
import { UNIVERSE_VIDEO_MODELS } from "@/lib/universeai-video-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;
function containsProviderIdentifier(value: string): boolean {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return normalized.includes("posbot") || normalized.includes("sml");
}
function validModelIds(): Set<string> {
  return new Set([
    ...Object.keys(UNIVERSE_VIDEO_MODELS).map(id => "universal:" + id),
    ...POSBOT_MODEL_CATALOG.map(model => model.id),
    ...CREATOR_MODELS.map(model => "creator:" + model.id)
  ]);
}
async function adminDb() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Object.assign(new Error("Layanan admin belum tersedia."), { status: 503 });
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return { db, user };
}
function fail(error: unknown) {
  const status = Number((error as any)?.status) || 500;
  return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Permintaan belum berhasil." }, { status, headers: { "Cache-Control": "no-store" } });
}
export async function GET() {
  try {
    const { db } = await adminDb();
    const { data, error } = await db.from("model_display_name_settings").select("model_id,display_name,updated_at");
    if (error) throw error;
    const saved = new Map((data || []).map((row: any) => { const id=String(row.model_id); return [id.startsWith("sml:")?"creator:"+id.slice(4):id,String(row.display_name)]; }));
    const models = [...validModelIds()].map(id => ({ id, display_name: containsProviderIdentifier(saved.get(id) || "") ? "" : (saved.get(id) || "") }));
    return NextResponse.json({ ok: true, models }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}
export async function POST(req: NextRequest) {
  try {
    const { db, user } = await adminDb();
    const body = await req.json().catch(() => null);
    const modelId = String(body?.model_id || "");
    const displayName = String(body?.display_name || "").trim();
    if (!validModelIds().has(modelId) || displayName.length < 1 || displayName.length > 80) {
      return NextResponse.json({ ok: false, error: "Nama model tidak valid. Gunakan 1–80 karakter." }, { status: 400 });
    }
    if (containsProviderIdentifier(displayName)) {
      return NextResponse.json({ ok: false, error: "Nama tampilan tidak boleh memuat identitas layanan internal." }, { status: 400 });
    }
    const dbModelId=modelId.startsWith("creator:")?"sml:"+modelId.slice(8):modelId;
    const { error } = await db.from("model_display_name_settings").upsert({ model_id: dbModelId, display_name: displayName, updated_at: new Date().toISOString(), updated_by: user.id }, { onConflict: "model_id" });
    if (error) throw error;
    return NextResponse.json({ ok: true, model_id: modelId, display_name: displayName }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}
