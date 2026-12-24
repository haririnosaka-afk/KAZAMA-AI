import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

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
    const disabled = (data || []).filter((row: any) => row.is_enabled === false).map((row: any) => String(row.model_id));
    return NextResponse.json({ ok: true, disabled }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: true, disabled: [] }, { headers: { "Cache-Control": "no-store" } });
  }
}