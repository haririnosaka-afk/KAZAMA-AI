import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { POST as generateCreatorVideo, GET as getCreatorVideo } from "@/app/api/creator/generate/route";
import { POST as generateStudioVideo, GET as getStudioVideo } from "@/app/api/posbot/generate/route";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function POST(req: NextRequest) {
  const body = await req.clone().json().catch(() => ({}));
  const modelId = String(body?.model || body?.model_id || "");
  const isCreatorModel = CREATOR_MODELS.some((model) => model.id === modelId);
  const isStudioModel = POSBOT_MODEL_CATALOG.some((model) => model.id === modelId);
  if (!isCreatorModel && !isStudioModel) return NextResponse.json({ ok: false, error: "Model tidak valid." }, { status: 400 });
  return isCreatorModel ? generateCreatorVideo(req) : generateStudioVideo(req);
}

export async function GET(req: NextRequest) {
  const id = String(req.nextUrl.searchParams.get("id") || "");
  if (!id) return NextResponse.json({ ok: false, error: "Pekerjaan tidak ditemukan." }, { status: 400 });
  try {
    const db = adminDb();
    const { data: job, error } = await db.from("generation_jobs").select("provider").eq("id", id).maybeSingle();
    if (error || !job) return NextResponse.json({ ok: false, error: "Pekerjaan tidak ditemukan." }, { status: 404 });
    if (job.provider !== "kupe_sml" && job.provider !== "posbot") return NextResponse.json({ ok: false, error: "Pekerjaan tidak ditemukan." }, { status: 404 });
    const response = job.provider === "kupe_sml" ? await getCreatorVideo(req) : await getStudioVideo(req);
    const payload = await response.json().catch(() => ({}));
    if (payload?.job?.url) payload.job.url = "/api/studio/result?id=" + encodeURIComponent(id);
    return NextResponse.json(payload, { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Status video belum dapat dimuat." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
