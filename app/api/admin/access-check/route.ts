import { NextResponse } from "next/server";
// Middleware validates the signed-in user and profiles.is_admin before this handler runs.
export async function GET() {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}