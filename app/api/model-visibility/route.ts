import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS } from "@/lib/creator-catalog";
import { UNIVERSE_VIDEO_MODELS } from "@/lib/universeai-video-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Settings unavailable");
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await db.from("model_visibility_settings").select("model_id,is_enabled");
    if (error) throw error;
    const disabled = (data || []).filter((row: any) => row.is_enabled === false).map((row: any) => { const id=String(row.model_id); return id.startsWith("sml:") ? "creator:"+id.slice(4) : id; });
    return NextResponse.json({ ok: true, disabled }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Fail closed: if visibility settings cannot be read, hide every catalog item
    // instead of accidentally exposing models that an administrator disabled.
    const disabled = [
      ...Object.keys(UNIVERSE_VIDEO_MODELS).map((id) => "universal:" + id),
      ...POSBOT_MODEL_CATALOG.map((model) => model.id),
      ...CREATOR_MODELS.map((model) => "creator:" + model.id)
    ];
    return NextResponse.json({ ok: false, disabled, error: "Pengaturan model sementara tidak tersedia." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}