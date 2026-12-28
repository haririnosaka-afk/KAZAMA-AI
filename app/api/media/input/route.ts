import { NextRequest, NextResponse } from "next/server";
import { readSylnVideo } from "@/lib/video-result-storage";
import { readUniverseUploadToken } from "@/lib/universeai-upload-token";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const key = String(req.nextUrl.searchParams.get("key") || "");
    const access = String(req.nextUrl.searchParams.get("access") || "");
    const kind = String(req.nextUrl.searchParams.get("kind") || "");
    if (!key || !["posbot", "kupe-sml"].includes(kind) || key.startsWith("/") || key.split("/").some((part) => part === "..")) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }
    const userId = readUniverseUploadToken(access, key, kind);
    if (!userId || !key.startsWith("inputs/" + userId + "/" + (kind === "posbot" ? "posbot/" : "kupe-sml/"))) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }
    const stored = await readSylnVideo(key);
    if (!stored || !stored.body.byteLength) return NextResponse.json({ ok: false }, { status: 404 });
    return new NextResponse(stored.body, {
      headers: {
        "Content-Type": stored.contentType,
        "Content-Length": String(stored.contentLength),
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
}
