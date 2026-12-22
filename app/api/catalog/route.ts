import { NextResponse } from "next/server";
import { KAZAMA_MODELS } from "@/lib/kazama-models";

export const dynamic = "force-static";

export function GET() {
  return NextResponse.json({
    success: true,
    models: KAZAMA_MODELS.map(({ id, name, salePrice, input, notes }) => ({
      id,
      name,
      price: salePrice,
      input,
      notes: notes ?? null
    }))
  });
}
