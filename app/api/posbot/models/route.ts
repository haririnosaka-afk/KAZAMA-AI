import { NextResponse } from "next/server";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const models = POSBOT_MODEL_CATALOG.map((model) => ({
    id: model.id,
    model_key: model.id,
    name: model.name,
    category: model.category,
    max_images: model.max_images,
    max_videos: model.max_videos,
    max_audio: model.max_audio,
    max_prompt_length: model.prompt_max,
    required_inputs: [...model.required_inputs],
    optional_inputs: [...model.optional_inputs],
    modes: [...model.modes],
    duration: model.duration,
    price_idr: model.price_idr,
    customer_credits: model.price_idr,
    provider_cost_idr: model.cost_idr,
    status: "online",
    prompt_max: model.prompt_max,
    available: true,
    sort_order: model.sort_order
  }));
  return NextResponse.json({ ok: true, models, provider_balance: null, checked_at: new Date().toISOString(), status_mode: "manual" }, { headers: { "Cache-Control": "no-store" } });
}
