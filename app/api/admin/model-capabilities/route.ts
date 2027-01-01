import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

async function requireAdmin() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Object.assign(new Error("Layanan admin belum tersedia."), { status: 503 });
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
}

function rows(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  for (const candidate of [payload?.data, payload?.models, payload?.data?.models, payload?.result, payload?.result?.models]) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

async function readJson(path: string, key: string) {
  const response = await fetch("https://openpix.cc" + path, {
    headers: { Accept: "application/json", Authorization: "Bearer " + key },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = String(payload?.error_code || payload?.code || "UPSTREAM_UNAVAILABLE").slice(0, 64);
    throw Object.assign(new Error("Pemeriksaan spesifikasi belum berhasil (" + code + ")."), { status: response.status >= 500 ? 502 : 400 });
  }
  return payload;
}

export async function GET() {
  try {
    await requireAdmin();
    const key = String(process.env.MXB_API_KEY || "").trim();
    if (!key) return NextResponse.json({ ok: false, error: "Konfigurasi pemeriksaan model belum tersedia." }, { status: 503 });
    const [allowedPayload, capabilityPayload] = await Promise.all([
      readJson("/v1/models", key),
      readJson("/v1/videos/models", key)
    ]);
    const allowed = new Set(rows(allowedPayload).map((item: any) => String(typeof item === "string" ? item : item?.id || item?.model || item?.model_id || "")).filter(Boolean));
    const capabilities = new Map(rows(capabilityPayload).map((item: any) => [String(item?.id || item?.model || item?.model_id || ""), item]));
    const models = CREATOR_MODELS.filter(model => model.transport === "unified").map(model => {
      const capability: any = capabilities.get(model.apiType);
      const providerResolutions = Array.isArray(capability?.resolutions) ? capability.resolutions.map(String) : [];
      const providerDurations = Array.isArray(capability?.durations) ? capability.durations.map(Number).filter(Number.isFinite) : [];
      const resolutions = model.qualities.filter(value => providerResolutions.includes(value));
      const durations = model.durations.filter(value => providerDurations.includes(value));
      const authorized = allowed.has(model.apiType);
      const capabilityFound = Boolean(capability);
      return {
        id: model.id,
        label: model.label,
        api_model: model.apiType,
        authorized,
        capability_found: capabilityFound,
        requested_resolutions: model.qualities,
        available_resolutions: resolutions,
        requested_durations: model.durations,
        available_durations: durations,
        aspect_ratios: Array.isArray(capability?.aspect_ratios) ? capability.aspect_ratios.map(String) : [],
        ready: authorized && capabilityFound && resolutions.length === model.qualities.length && durations.length === model.durations.length
      };
    });
    return NextResponse.json({ ok: true, checked_at: new Date().toISOString(), models }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    const message = status === 401 || status === 403 || status === 503
      ? String(error?.message || "Pemeriksaan belum tersedia.")
      : "Pemeriksaan akses dan spesifikasi model belum berhasil. Coba kembali nanti.";
    return NextResponse.json({ ok: false, error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
