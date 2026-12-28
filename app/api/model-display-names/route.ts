import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

function safeDisplayName(value: unknown): string {
  const name = String(value || "").trim();
  const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return normalized.includes("posbot") || normalized.includes("sml") ? "" : name;
}

export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Unavailable");
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await db.from("model_display_name_settings").select("model_id,display_name");
    if (error) throw error;
    const names = Object.fromEntries((data || []).map((row: any) => { const id=String(row.model_id); return [id.startsWith("sml:") ? "creator:"+id.slice(4) : id, safeDisplayName(row.display_name)]; }).filter(([, name]) => Boolean(name)));
    return NextResponse.json({ ok: true, names }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Nama model sementara tidak dapat dimuat." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
