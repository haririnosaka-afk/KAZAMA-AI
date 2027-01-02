import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function dbAdmin() {
  const url = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function POST(request: NextRequest) {
  const auth = await supabaseServer();
  const { data: authData, error: authError } = await auth.auth.getUser();
  if (authError || !authData.user) return NextResponse.json({ ok: false, error: "Silakan masuk sebagai admin." }, { status: 401 });

  const db = dbAdmin();
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", authData.user.id).maybeSingle();
  if (profileError) return NextResponse.json({ ok: false, error: "Akses admin belum dapat diperiksa." }, { status: 503 });
  if (!isKazamaAdmin(authData.user, profile)) return NextResponse.json({ ok: false, error: "Akses ditolak." }, { status: 403 });

  let body: any = {};
  try { body = await request.json(); } catch {}
  const jobId = String(body.job_id || "").trim();
  if (!jobId || body.confirmation !== "PROVIDER_CONFIRMED_NO_TASK") {
    return NextResponse.json({ ok: false, error: "Konfirmasi pemeriksaan provider wajib diberikan." }, { status: 400 });
  }

  const { data: job, error: readError } = await db.from("generation_jobs")
    .select("id,user_id,provider,status,provider_job_id,provider_task_id,result_url,model,generation_options")
    .eq("id", jobId).maybeSingle();
  if (readError) return NextResponse.json({ ok: false, error: "Data tugas belum dapat diperiksa." }, { status: 503 });
  if (!job) return NextResponse.json({ ok: false, error: "Tugas tidak ditemukan." }, { status: 404 });
  const options = job.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options)
    ? job.generation_options : {};
  const alreadyConfirmed = job.status === "failed" &&
    options.submission_reconciliation === "provider_absence_confirmed_by_admin" &&
    options.provider_absence_confirmed === true;
  if (job.provider !== "kupe_sml" ||
      (!alreadyConfirmed && job.status !== "submission_unknown") ||
      job.provider_job_id || job.provider_task_id || job.result_url) {
    return NextResponse.json({ ok: false, error: "Tugas tidak memenuhi syarat konfirmasi manual. Periksa status dan ID proses terlebih dahulu." }, { status: 409 });
  }

  const now = new Date().toISOString();
  if (!alreadyConfirmed) {
    const nextOptions = {
      ...options,
      submission_reconciliation: "provider_absence_confirmed_by_admin",
      provider_absence_confirmed: true,
      provider_absence_confirmed_at: now,
      provider_absence_confirmed_by: authData.user.id,
      submission_recovery_exhausted: true,
      submission_recovery_exhausted_at: now,
      submission_recovery_block_reason: "provider_confirmed_no_task",
      provider_health_state: "provider_task_not_found"
    };
    const { data: updated, error: updateError } = await db.from("generation_jobs").update({
      status: "failed",
      error_message: "Video tidak berhasil diproses karena tugas tidak ditemukan saat pemeriksaan manual.",
      generation_options: nextOptions,
      updated_at: now
    }).eq("id", job.id).eq("status", "submission_unknown")
      .is("provider_job_id", null).is("provider_task_id", null).is("result_url", null)
      .select("id").maybeSingle();
    if (updateError) return NextResponse.json({ ok: false, error: "Status tugas belum berhasil diperbarui." }, { status: 503 });
    if (!updated?.id) return NextResponse.json({ ok: false, error: "Status tugas berubah. Muat ulang Monitoring dan periksa kembali." }, { status: 409 });
  }

  const title = "Video gagal diproses";
  const message = "Video " + String(job.model || "KAZAMA AI") + " belum berhasil diproses. Silakan periksa riwayat aktivitas. ID riwayat: " + job.id;
  const { data: existing, error: notificationReadError } = await db.from("notifications")
    .select("id").eq("user_id", job.user_id).eq("title", title).eq("message", message).limit(1).maybeSingle();
  if (notificationReadError) return NextResponse.json({ ok: false, error: "Status tugas gagal, tetapi notifikasi perlu diperiksa ulang." }, { status: 503 });
  if (!existing?.id) {
    const { error: notificationError } = await db.from("notifications").insert({ user_id: job.user_id, title, message, kind: "system" });
    if (notificationError) return NextResponse.json({ ok: false, error: "Status tugas gagal, tetapi notifikasi belum berhasil dibuat." }, { status: 503 });
  }

  return NextResponse.json({ ok: true, status: "failed", balance_changed: false, notification_created: !existing?.id });
}
