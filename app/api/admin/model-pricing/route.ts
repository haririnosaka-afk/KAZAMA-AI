import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";
import { UNIVERSE_VIDEO_MODELS } from "@/lib/universeai-video-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SettingModel = { id: string; provider: "POSBOT" | "SML" | "MANXIA / OpenPix" | "Universal AI"; name: string; domain: "Universal AI" | "Studio Video" | "Creator Video"; default_price_idr: number; visibility_id?: string; display_name_id?: string };
function settingModels(): SettingModel[] {
  const universal = Object.values(UNIVERSE_VIDEO_MODELS).map((model: any) => ({
    id: "universal:" + model.id, provider: "Universal AI" as const, name: String(model.name).replace(/\s+\d{3,4}p\b/ig, "").trim(),
    domain: "Universal AI" as const,
    default_price_idr: Math.min(...Object.values(model.retailPrices || {}).map(Number).filter(Number.isFinite))
  }));
  const posbot = POSBOT_MODEL_CATALOG.map(model => ({
    id: model.id, provider: "POSBOT" as const, name: String(model.name).replace(/\s+\d{3,4}p\b/ig, "").trim(),
    domain: "Studio Video" as const, default_price_idr: model.price_idr
  }));
  const sml = CREATOR_MODELS.flatMap(model =>
    model.qualities.map(quality => ({
      id: "creator:" + model.id + ":" + quality,
      provider: model.transport === "unified" ? "MANXIA / OpenPix" as const : "SML" as const,
      visibility_id: "creator:" + model.id,
      display_name_id: "creator:" + model.id,
      base_name: model.label,
      quality,
      name: model.label + " · " + quality,
      domain: "Creator Video" as const,
      default_price_idr: Number(model.retailPrice[quality] || 0)
    }))
  );
  return [...universal, ...posbot, ...sml].filter(model => Number.isFinite(model.default_price_idr));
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
    const { data, error } = await db.from("model_price_settings").select("model_id,price_idr,provider_cost_idr,updated_at");
    if (error) throw error;
    const saved = new Map((data || []).map((row: any) => [String(row.model_id).startsWith("sml:") ? "creator:" + String(row.model_id).slice(4) : String(row.model_id), row]));
    const models = settingModels().map(model => {
      const row: any = saved.get(model.id);
      return { ...model, price_idr: row ? Number(row.price_idr) : model.default_price_idr, provider_cost_idr: row?.provider_cost_idr == null ? 0 : Number(row.provider_cost_idr), updated_at: row?.updated_at || null };
    });
    return NextResponse.json({ ok: true, models }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}
export async function POST(req: NextRequest) {
  try {
    const { db, user } = await adminDb();
    const body = await req.json().catch(() => null);
    const modelId = String(body?.model_id || "");
    const price = body?.price_idr;
    const hasProviderCost = Object.prototype.hasOwnProperty.call(body || {}, "provider_cost_idr");
    const providerCost = body?.provider_cost_idr;
    if (!settingModels().some(model => model.id === modelId) || !Number.isSafeInteger(price) || price < 0 || price > 1000000000 ||
        (hasProviderCost && (!Number.isSafeInteger(providerCost) || providerCost < 0 || providerCost > 1000000000))) {
      return NextResponse.json({ ok: false, error: "Model, harga jual, atau biaya provider tidak valid. Masukkan nominal Rupiah bulat antara Rp0 dan Rp1.000.000.000." }, { status: 400 });
    }
    const dbModelId = modelId.startsWith("creator:") ? "sml:" + modelId.slice(8) : modelId;
    const values: any = { model_id: dbModelId, price_idr: price, updated_at: new Date().toISOString(), updated_by: user.id };
    if (hasProviderCost) values.provider_cost_idr = providerCost;
    const { error } = await db.from("model_price_settings").upsert(values, { onConflict: "model_id" });
    if (error) throw error;
    return NextResponse.json({ ok: true, model_id: modelId, price_idr: price }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}