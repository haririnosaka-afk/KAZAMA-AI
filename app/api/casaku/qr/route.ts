import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const data = String(request.nextUrl.searchParams.get("data") || "");
  if (!data || data.length > 5000) return NextResponse.json({ ok: false, error: "Data QR tidak valid." }, { status: 400 });
  try {
    const url = new URL("https://larabert-qrgen.hf.space/v1/create-qr-code");
    url.searchParams.set("size", "600x600");
    url.searchParams.set("style", "2");
    url.searchParams.set("color", "111111");
    url.searchParams.set("data", data);
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    const type = String(response.headers.get("content-type") || "").toLowerCase();
    if (!response.ok || !type.includes("image")) return NextResponse.json({ ok: false, error: "Gambar QR belum tersedia." }, { status: 502 });
    const bytes = await response.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024) return NextResponse.json({ ok: false, error: "Gambar QR tidak valid." }, { status: 502 });
    return new NextResponse(bytes, { headers: { "Content-Type": type.split(";")[0], "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Gambar QR belum dapat dimuat." }, { status: 502 });
  }
}
