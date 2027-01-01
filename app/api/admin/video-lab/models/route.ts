import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { createClient } from "@supabase/supabase-js";
import { KAZAMA_VIDEO_LAB_MODELS } from "@/lib/kazama-video-lab-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

async function requireAdmin() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw Object.assign(new Error("Layanan admin belum tersedia."), { status: 503 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return user;
}

function arrayFrom(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  for (const candidate of [payload?.data, payload?.models, payload?.data?.models, payload?.result, payload?.result?.models]) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

async function readJson(path: string, key: string) {
  const response = await fetch("https://openpix.cc" + path, {
    method: "GET",
    headers: { Accept: "application/json", Authorization: "Bearer " + key },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const errorCode = String(payload?.error_code || payload?.code || "UPSTREAM_UNAVAILABLE").slice(0, 64);
    throw Object.assign(new Error("Pemeriksaan layanan model belum berhasil (" + errorCode + ")."), { status: response.status >= 500 ? 502 : 400 });
  }
  return payload;
}

export async function GET() {
  try {
    await requireAdmin();
    const key = String(process.env.MXB_API_KEY || "").trim();
    if (!key) return NextResponse.json({ ok: false, error: "Konfigurasi pemeriksaan belum tersedia." }, { status: 503, headers: { "Cache-Control": "no-store" } });

    const [allowedPayload, capabilityPayload] = await Promise.all([
      readJson("/v1/models", key),
      readJson("/v1/videos/models", key)
    ]);
    const allowedItems = arrayFrom(allowedPayload);
    const capabilityItems = arrayFrom(capabilityPayload);
    const allowedIds = new Set(allowedItems.map((item: any) => String(typeof item === "string" ? item : item?.id || item?.model || "")).filter(Boolean));
    const capabilityMap = new Map(capabilityItems.map((item: any) => [String(item?.id || item?.model || ""), item]));
    const models = KAZAMA_VIDEO_LAB_MODELS.map(model => {
      const capability: any = capabilityMap.get(model.id);
      const providerResolutions = Array.isArray(capability?.resolutions) ? capability.resolutions.map(String) : [];
      const providerDurations = Array.isArray(capability?.durations) ? capability.durations.map(Number).filter(Number.isFinite) : [];
      const allowed = allowedIds.has(model.id);
      const hasCapability = Boolean(capability);
      const resolutions = hasCapability ? model.resolutions.filter(value => providerResolutions.includes(value)) : [];
      const durations = hasCapability ? model.durations.filter(value => providerDurations.includes(value)) : [];
      return {
        id: model.id,
        label: model.label,
        family: model.family,
        authorized: allowed,
        capabilityFound: hasCapability,
        resolutions,
        durations: durations.length ? [Math.min(...durations), Math.max(...durations)] : [],
        selectedResolutions: model.resolutions,
        selectedDurationRange: [Math.min(...model.durations), Math.max(...model.durations)],
        suggestedRetailPriceIdr: model.suggestedRetailPriceIdr,
        retailPriceStatus: model.retailPriceStatus,
        notes: model.notes || null,
        readyForPaidTest: false
      };
    });
    return NextResponse.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      mode: "admin-lab-read-only",
      generationEnabled: false,
      models
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    const message = status === 401 || status === 403 || status === 503
      ? String(error?.message || "Pemeriksaan belum tersedia.")
      : "Pemeriksaan katalog belum berhasil. Coba lagi nanti.";
    return NextResponse.json({ ok: false, error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
