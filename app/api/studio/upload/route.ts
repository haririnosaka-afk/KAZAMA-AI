import { NextRequest } from "next/server";
import { POST as uploadStudioReference } from "@/app/api/posbot/upload/route";
import { POST as uploadCreatorReference } from "@/app/api/creator/upload/route";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const form = await req.clone().formData().catch(() => null);
  const modelId = String(form?.get("model_id") || "");
  const isCreatorModel = CREATOR_MODELS.some((model) => model.id === modelId);
  return isCreatorModel ? uploadCreatorReference(req) : uploadStudioReference(req);
}
