import { NextRequest, NextResponse } from "next/server";
import { POST as uploadStudioReference } from "@/app/api/posbot/upload/route";
import { POST as uploadCreatorReference } from "@/app/api/creator/upload/route";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const form = await req.clone().formData().catch(() => null);
  const modelId = String(form?.get("model_id") || "");
  const isCreatorModel = CREATOR_MODELS.some((model) => model.id === modelId);
  const isStudioModel = POSBOT_MODEL_CATALOG.some((model) => model.id === modelId);
  if (!isCreatorModel && !isStudioModel) return NextResponse.json({ ok: false, error: "Model tidak valid." }, { status: 400 });
  return isCreatorModel ? uploadCreatorReference(req) : uploadStudioReference(req);
}
