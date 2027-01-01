import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GET as getCreatorResult } from "@/app/api/creator/result/route";
import { GET as getStudioResult } from "@/app/api/video/result/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const id = String(req.nextUrl.searchParams.get("id") || "");
  if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 503 });
  try {
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { data: job, error } = await db.from("generation_jobs").select("provider").eq("id", id).maybeSingle();
    if (error || !job) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
    if (job.provider === "kupe_sml") return getCreatorResult(req);
    if (["posbot", "universeai", "seedanceoflegends"].includes(String(job.provider || ""))) return getStudioResult(req);
    return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
  } catch {
    return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 503 });
  }
}
