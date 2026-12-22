import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Silakan masuk kembali." }, { status: 401 });
  const { id } = await context.params;
  const { data: job, error } = await supabase.from("generation_jobs")
    .select("id,status,model,provider_task_id,result_url,error_message,token_reference")
    .eq("id", id).eq("user_id", auth.user.id).maybeSingle();
  if (error || !job) return NextResponse.json({ ok: false, error: "Riwayat pembuatan tidak ditemukan." }, { status: 404 });

  const providerKey = process.env.POSBOT_API_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (job.status === "failed" && job.token_reference && url && serviceKey) {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: refundError } = await admin.rpc("refund_rupiah", { p_user_id: auth.user.id, p_reference_id: job.token_reference, p_reason: "Pembuatan video gagal" });
    if (refundError) return NextResponse.json({ ok: true, job_id: job.id, status: "refund_pending" });
    return NextResponse.json({ ok: true, job_id: job.id, status: "failed" });
  }
  if (job.status === "succeeded" || job.status === "failed" || job.status === "blocked") {
    return NextResponse.json({ ok: true, job_id: job.id, status: job.status, result_url: job.result_url });
  }
  if (!providerKey || !url || !serviceKey || !job.provider_task_id) {
    return NextResponse.json({ ok: true, job_id: job.id, status: job.status, progress: null });
  }

  try {
    const response = await fetch("https://api.posbot.web.id/api/v1/status/" + encodeURIComponent(job.provider_task_id), {
      headers: { Authorization: "Bearer " + providerKey }, signal: AbortSignal.timeout(15000), cache: "no-store"
    });
    if (!response.ok) return NextResponse.json({ ok: true, job_id: job.id, status: job.status, progress: null });
    const data = await response.json() as { success?: boolean; status?: string; progress?: number; result_url?: string; video_url?: string };
    const providerStatus = String(data.status || "").toLowerCase();
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    if (["completed", "succeeded", "success"].includes(providerStatus) && (data.result_url || data.video_url)) {
      const resultUrl = data.result_url || data.video_url || null;
      await admin.from("generation_jobs").update({ status: "succeeded", result_url: resultUrl, updated_at: new Date().toISOString() }).eq("id", job.id);
      return NextResponse.json({ ok: true, job_id: job.id, status: "succeeded", result_url: resultUrl });
    }
    if (["failed", "error", "cancelled", "canceled"].includes(providerStatus)) {
      await admin.from("generation_jobs").update({ status: "failed", error_message: "Pembuatan video belum berhasil.", updated_at: new Date().toISOString() }).eq("id", job.id);
      if (job.token_reference) {
        const { error: refundError } = await admin.rpc("refund_rupiah", { p_user_id: auth.user.id, p_reference_id: job.token_reference, p_reason: "Pembuatan video gagal" });
        if (refundError) return NextResponse.json({ ok: true, job_id: job.id, status: "refund_pending" });
      }
      return NextResponse.json({ ok: true, job_id: job.id, status: "failed" });
    }
    await admin.from("generation_jobs").update({ status: "processing", updated_at: new Date().toISOString() }).eq("id", job.id);
    return NextResponse.json({ ok: true, job_id: job.id, status: "processing", progress: typeof data.progress === "number" ? Math.max(0, Math.min(100, data.progress)) : null });
  } catch {
    return NextResponse.json({ ok: true, job_id: job.id, status: job.status, progress: null });
  }
}
