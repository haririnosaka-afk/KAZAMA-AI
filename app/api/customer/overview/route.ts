import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    const auth = await supabaseServer();
    const { data: { user }, error: authError } = await auth.auth.getUser();
    if (authError || !user) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) return NextResponse.json({ ok: false, error: "Data akun sementara tidak tersedia." }, { status: 503 });
    const db = createClient(url, serviceKey, { auth: { persistSession: false } });

    const [profileResult, jobsResult, ledgerResult, jobsCount, ledgerCount] = await Promise.all([
      db.from("profiles").select("id,email,balance,created_at").eq("id", user.id).single(),
      db.from("generation_jobs").select("id,provider,provider_job_id,provider_task_id,model,status,result_url,result_storage_path,created_at,customer_price_idr,duration_seconds,prompt,generation_options,reference_files").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50),
      db.from("rupiah_ledger").select("amount_idr,note,entry_type,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50),
      db.from("generation_jobs").select("id", { count: "exact", head: true }).eq("user_id", user.id),
      db.from("rupiah_ledger").select("id", { count: "exact", head: true }).eq("user_id", user.id)
    ]);

    if (profileResult.error || jobsResult.error || ledgerResult.error || jobsCount.error || ledgerCount.error) {
      console.error("[KAZAMA] Customer overview read failed", { errorCode: (profileResult.error || jobsResult.error || ledgerResult.error || jobsCount.error || ledgerCount.error)?.code || "DatabaseError" });
      return NextResponse.json({ ok: false, error: "Informasi akun belum dapat dimuat. Silakan coba kembali." }, { status: 503 });
    }

    return NextResponse.json({
      ok: true,
      profile: { id: profileResult.data.id, email: profileResult.data.email || user.email || "", balance: Number(profileResult.data.balance || 0), created_at: profileResult.data.created_at },
      jobs: (jobsResult.data || []).map((job: any) => {
        const creator = job.provider === "kupe_sml";
        const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
        const activeStatus = ["queued", "submitted", "submission_unknown", "processing", "running", "pending"].includes(String(job.status || "").toLowerCase());
        const createdAt = Date.parse(String(job.created_at || ""));
        const legacyReview = !["kupe_sml", "posbot"].includes(String(job.provider || "")) && activeStatus && Number.isFinite(createdAt) && Date.now() - createdAt >= 24 * 60 * 60 * 1000;
        const sourceUnavailable = options.persistence_terminal === true && !options.syln_result_path && !job.result_storage_path;
        const supportedResultRoute = ["kupe_sml", "posbot", "universeai", "seedanceoflegends"].includes(String(job.provider || ""));
        const unsupportedLegacyResult = job.status === "succeeded" && !supportedResultRoute;
        const recoveryExhausted = job.status === "submission_unknown" && Number(options.submission_recovery_attempts || 0) >= 3;
        const posbotSubmissionReview = job.provider === "posbot" && activeStatus && !job.provider_job_id && !job.provider_task_id && Number.isFinite(createdAt) && Date.now() - createdAt >= 24 * 60 * 60 * 1000;
        const needsReview = legacyReview || unsupportedLegacyResult || recoveryExhausted || posbotSubmissionReview;
        const hasResult = supportedResultRoute && !sourceUnavailable && Boolean(job.result_url || job.result_storage_path || options.syln_result_path);
        const statusMessage = sourceUnavailable
          ? "Video berhasil diproses, tetapi file sumber sudah tidak dapat diakses sehingga tidak dapat dipulihkan."
          : recoveryExhausted || posbotSubmissionReview
            ? "Permintaan belum dapat dikonfirmasi dan memerlukan pemeriksaan admin. Jangan mengirim generate ulang; saldo tidak diubah otomatis."
            : legacyReview || unsupportedLegacyResult
              ? "Hasil lama perlu pemeriksaan admin. Perubahan saldo tidak dilakukan otomatis."
              : null;
        return {
          id: job.id,
          job_kind: creator ? "creator" : job.provider === "posbot" ? "video" : "legacy",
          model: job.model,
          status: needsReview ? "legacy_review" : job.status,
          status_message: statusMessage,
          result_url: hasResult ? "/api/studio/result?id=" + encodeURIComponent(job.id) : null,
          created_at: job.created_at,
          customer_price_idr: job.customer_price_idr,
          duration_seconds: job.duration_seconds,
          prompt: job.prompt,
          reference_counts: { images: Array.isArray(job.reference_files?.images) ? job.reference_files.images.length : 0, videos: Array.isArray(job.reference_files?.videos) ? job.reference_files.videos.length : 0, audios: Array.isArray(job.reference_files?.audios) ? job.reference_files.audios.length : 0 },
          progress: needsReview || job.status === "submission_unknown" ? 0 : job.status === "succeeded" ? 100 : job.status === "failed" ? 0 : Math.max(10, Math.min(99, Number(options.progress) || 10)),
          recovery_available: false
        };
      }),
      ledger: (ledgerResult.data || []).map((entry: any) => ({
        amount_idr: entry.amount_idr,
        entry_type: entry.entry_type,
        created_at: entry.created_at,
        note: entry.entry_type === "refund"
          ? "Pengembalian saldo"
          : entry.entry_type === "topup"
            ? "Penambahan saldo"
            : entry.entry_type === "admin_adjustment"
              ? "Penyesuaian saldo"
              : entry.entry_type === "generation"
                ? "Penggunaan saldo"
                : "Mutasi saldo"
      })),
      totals: { jobs: jobsCount.count || 0, ledger: ledgerCount.count || 0 }
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[KAZAMA] Customer overview unavailable", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, error: "Informasi akun belum dapat dimuat. Silakan coba kembali." }, { status: 503 });
  }
}
