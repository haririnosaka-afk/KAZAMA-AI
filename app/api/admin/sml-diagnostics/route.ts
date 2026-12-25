import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const API_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
const TARGETS = [
  { id: "happy-wan", label: "Happy WAN" },
  { id: "happy-wan-prime", label: "Happy WAN Prime" },
];

function normalize(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function collectTypeValues(value: any, output: string[] = [], depth = 0): string[] {
  if (depth > 6 || value == null) return output;
  if (typeof value === "string") {
    if (value.trim()) output.push(value.trim());
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTypeValues(item, output, depth + 1);
    return output;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (["type", "id", "name", "model", "model_type", "slug", "key"].includes(key.toLowerCase()) && typeof item === "string") {
        output.push(item.trim());
      } else if (item && typeof item === "object") {
        collectTypeValues(item, output, depth + 1);
      }
    }
  }
  return output;
}

async function checkEndpoint(path: "/types" | "/prices", apiKey: string) {
  try {
    const response = await fetch(API_BASE + path, {
      method: "GET",
      headers: { Accept: "application/json", "X-SML-Key": apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    const raw = await response.text();
    let payload: any = null;
    try { payload = raw ? JSON.parse(raw) : null; } catch {}
    return {
      http_status: response.status,
      ok: response.ok && payload?.ok !== false,
      payload,
    };
  } catch {
    return { http_status: 0, ok: false, payload: null };
  }
}

// This route is under /api/admin/*; middleware.ts requires an authenticated admin.
export async function GET() {
  const apiKey = String(process.env.SML_API_KEY || "").trim();
  if (!apiKey) {
    return NextResponse.json({
      ok: false,
      api_key_configured: false,
      message: "Konfigurasi pemeriksaan belum tersedia.",
    }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  const [typesResult, pricesResult] = await Promise.all([
    checkEndpoint("/types", apiKey),
    checkEndpoint("/prices", apiKey),
  ]);

  const typesPayload = typesResult.payload;
  const typeList = typesPayload?.types
    ?? typesPayload?.data?.types
    ?? typesPayload?.available_types
    ?? typesPayload?.data?.available_types
    ?? typesPayload?.models
    ?? typesPayload?.data?.models
    ?? (Array.isArray(typesPayload?.data) ? typesPayload.data : null);

  let listedTypes: string[] = [];
  let typesRecognized = false;
  if (Array.isArray(typeList)) {
    listedTypes = collectTypeValues(typeList);
    typesRecognized = true;
  } else if (typeList && typeof typeList === "object") {
    listedTypes = Object.keys(typeList);
    typesRecognized = true;
  }

  const normalizedTypes = new Set(listedTypes.map(normalize));
  const models = TARGETS.map((target) => ({
    id: target.id,
    label: target.label,
    allowed: typesRecognized ? normalizedTypes.has(normalize(target.id)) : null,
  }));

  return NextResponse.json({
    ok: typesResult.ok && pricesResult.ok,
    api_key_configured: true,
    checked_at: new Date().toISOString(),
    endpoints: {
      types: { http_status: typesResult.http_status, ok: typesResult.ok, recognized: typesRecognized, listed_count: listedTypes.length },
      prices: { http_status: pricesResult.http_status, ok: pricesResult.ok },
    },
    models,
    note: "Pemeriksaan hanya membaca daftar model dan harga. Tidak membuat video dan tidak mengubah saldo atau database.",
  }, { headers: { "Cache-Control": "no-store" } });
}
