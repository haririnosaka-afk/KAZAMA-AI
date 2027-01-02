"use client";

import { useCallback, useEffect, useState } from "react";

const money = (value: number) => {
  const amount = Number(value || 0);
  return (amount < 0 ? "-Rp" : "Rp") + Math.abs(amount).toLocaleString("id-ID");
};
const date = (value?: string | null) => value ? new Date(value).toLocaleString("id-ID") : "—";
const sourceLabel = (value?: string | null) => String(value || "").toLowerCase() === "telegram" ? "Bot Telegram" : value ? "Website" : "—";

type MonitoringData = {
  generated_at: string;
  summary: {
    generation_jobs: number;
    payments: number;
    manual_topups: number;
    ledger_entries: number;
    affiliate_withdrawals: number;
    affiliate_commissions: number;
    pending_payments: number;
    failed_jobs: number;
    submission_unknown_jobs: number;
    reports_pending: number;
    reports_failed: number;
  };
  groups: {
    activity: { title: string; configured: boolean; topic_configured: boolean };
    topup: { title: string; configured: boolean; topic_configured: boolean };
    bot_token_configured: boolean;
  };
  jobs: any[];
  payments: any[];
  manual_topups: any[];
  ledger: any[];
  affiliate_withdrawals: any[];
  affiliate_commissions: any[];
  reports: any[];
};

export default function AdminMonitoringPage() {
  const [data, setData] = useState<MonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [recoveryIds, setRecoveryIds] = useState<Record<string, string>>({});
  const [recoveryStatus, setRecoveryStatus] = useState<Record<string, string>>({});
  const [recovering, setRecovering] = useState<Record<string, boolean>>({});
  const [confirmingAbsence, setConfirmingAbsence] = useState<Record<string, boolean>>({});
  const [absenceStatus, setAbsenceStatus] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/monitoring", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Monitoring belum dapat dimuat.");
      setData(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Monitoring belum dapat dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const recoverJob = useCallback(async (jobId: string, useStoredId = false) => {
    const providerTaskId = useStoredId ? "" : String(recoveryIds[jobId] || "").trim();
    if (!useStoredId && !providerTaskId) {
      setRecoveryStatus((previous) => ({ ...previous, [jobId]: "Masukkan ID proses yang sudah diverifikasi." }));
      return;
    }
    setRecovering((previous) => ({ ...previous, [jobId]: true }));
    setRecoveryStatus((previous) => ({ ...previous, [jobId]: "Memverifikasi status proses..." }));
    try {
      const response = await fetch("/api/admin/posbot/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId, ...(providerTaskId ? { provider_task_id: providerTaskId } : {}) })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Verifikasi belum berhasil.");
      setRecoveryStatus((previous) => ({ ...previous, [jobId]: result.status === "succeeded" ? "Video berhasil dipulihkan dan disimpan." : result.status === "waiting_for_result_url" ? "ID terverifikasi; menunggu tautan hasil." : result.status === "provider_failed" ? "ID terverifikasi; provider menyatakan proses gagal. Tidak ada saldo yang diubah otomatis." : "ID terverifikasi; proses masih berjalan." }));
      await refresh();
    } catch (reason) {
      setRecoveryStatus((previous) => ({ ...previous, [jobId]: reason instanceof Error ? reason.message : "Verifikasi belum berhasil." }));
    } finally {
      setRecovering((previous) => ({ ...previous, [jobId]: false }));
    }
  }, [recoveryIds, refresh]);

  const confirmProviderAbsence = useCallback(async (jobId: string) => {
    if (!window.confirm("Pastikan Anda sudah memeriksa panel provider dan memastikan tugas ini benar-benar tidak ada. Status job akan diubah menjadi gagal. Saldo tidak diubah dan refund tidak dilakukan otomatis. Lanjutkan?")) return;
    setConfirmingAbsence((previous) => ({ ...previous, [jobId]: true }));
    setAbsenceStatus((previous) => ({ ...previous, [jobId]: "Menyimpan hasil konfirmasi..." }));
    try {
      const response = await fetch("/api/admin/sml/confirm-no-task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId, confirmation: "PROVIDER_CONFIRMED_NO_TASK" })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Konfirmasi belum berhasil.");
      setAbsenceStatus((previous) => ({ ...previous, [jobId]: "Job ditandai gagal berdasarkan konfirmasi admin. Saldo tidak diubah." }));
      await refresh();
    } catch (reason) {
      setAbsenceStatus((previous) => ({ ...previous, [jobId]: reason instanceof Error ? reason.message : "Konfirmasi belum berhasil." }));
    } finally {
      setConfirmingAbsence((previous) => ({ ...previous, [jobId]: false }));
    }
  }, [refresh]);

  const status = (ok: boolean) => <strong style={{ color: ok ? "#16834a" : "#b45309" }}>{ok ? "Konfigurasi lengkap" : "Konfigurasi belum lengkap"}</strong>;

  const eventLabels: Record<string, string> = {
    monitoring_test: "Tes koneksi monitoring",
    generation_queued: "Generate dimulai",
    generation_submitted: "Generate diterima",
    generation_processing: "Generate diproses",
    generation_succeeded: "Generate berhasil",
    generation_failed: "Generate gagal",
    generation_blocked: "Generate dibatalkan",
    casaku_payment_pending: "Topup menunggu pembayaran",
    casaku_payment_paid: "Topup berhasil",
    casaku_payment_cancel: "Topup dibatalkan",
    casaku_payment_expired: "Topup kedaluwarsa",
    manual_topup_pending: "Topup manual menunggu",
    manual_topup_approved: "Topup manual disetujui",
    manual_topup_rejected: "Topup manual ditolak",
    ledger_refund: "Refund saldo",
    ledger_adjustment: "Penyesuaian saldo",
    affiliate_commission: "Komisi affiliate",
    affiliate_withdrawal_pending: "Penarikan affiliate menunggu",
    affiliate_withdrawal_approved: "Penarikan affiliate disetujui",
    affiliate_withdrawal_paid: "Penarikan affiliate dibayar",
    affiliate_withdrawal_rejected: "Penarikan affiliate ditolak"
  };

  return <div className="admin-dashboard-page">
    <div className="eyebrow">ADMIN · MONITORING KAZAMA AI</div>
    <h1 style={{ fontSize: "clamp(32px,5vw,48px)", margin: "12px 0" }}>Monitoring Sistem</h1>
    <p className="notice">Pemantauan baca-saja untuk aktivitas generator, topup, mutasi saldo, affiliate, dan status pengiriman laporan Telegram. Nama model mengikuti katalog tampilan KAZAMA AI; nama provider dan resolusi internal tidak ditampilkan.</p>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "18px 0" }}>
      <button className="button secondary" onClick={() => void refresh()} disabled={loading}>{loading ? "Memuat..." : "Muat ulang data"}</button>
      {data && <span className="notice">Diperbarui: {date(data.generated_at)}</span>}
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {loading && !data && <p className="notice">Memuat data monitoring...</p>}
    {data && <>
      <div className="grid admin-metrics" style={{ margin: "20px 0" }}>
        {[
          ["AKTIVITAS GENERATOR", data.summary.generation_jobs],
          ["TRANSAKSI QRIS", data.summary.payments],
          ["TOPUP MANUAL", data.summary.manual_topups],
          ["MUTASI SALDO", data.summary.ledger_entries],
          ["PENARIKAN AFFILIATE", data.summary.affiliate_withdrawals],
          ["KOMISI AFFILIATE", data.summary.affiliate_commissions],
          ["TOPUP MENUNGGU", data.summary.pending_payments],
          ["GENERASI GAGAL", data.summary.failed_jobs],
          ["MENUNGGU VERIFIKASI", data.summary.submission_unknown_jobs],
          ["LAPORAN TERTUNDA", data.summary.reports_pending],
          ["LAPORAN GAGAL", data.summary.reports_failed]
        ].map(([label, value]) => <article className="panel" key={String(label)}>
          <div className="eyebrow">{label}</div>
          <h2>{Number(value).toLocaleString("id-ID")}</h2>
        </article>)}
      </div>

      {data.summary.submission_unknown_jobs > 0 && <p className="notice" role="alert">Ada {data.summary.submission_unknown_jobs} pekerjaan yang hasil pengiriman awalnya belum dapat dipastikan. Jangan kirim ulang otomatis atau mengembalikan saldo sebelum riwayat transaksi diperiksa agar tidak terjadi pekerjaan ganda.</p>}

      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Status tujuan Telegram</h2>
        <article style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>📋 {data.groups.activity.title}</strong>
          <p className="notice">{status(data.groups.activity.configured && data.groups.activity.topic_configured)}</p>
        </article>
        <article style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>⭐ {data.groups.topup.title}</strong>
          <p className="notice">{status(data.groups.topup.configured && data.groups.topup.topic_configured)}</p>
        </article>
        <p className="notice">Token bot: {status(data.groups.bot_token_configured)}. Status pesan aktual terlihat pada antrean laporan di bawah.</p>
      </section>

      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Aktivitas generator terbaru</h2>
        {data.jobs.map((item: any) => <article key={item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.model_display_name || "Model KAZAMA AI"} · {String(item.status || "unknown").toUpperCase()}</strong>
          <p className="notice">{item.account_label} · {sourceLabel(item.source)} · {date(item.created_at)}</p>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", margin: "10px 0", padding: "12px 14px", border: "1px solid var(--border)", borderRadius: 10 }}>
            <div><div className="eyebrow">HARGA GENERATE PELANGGAN</div><strong style={{ fontSize: 22, color: "var(--foreground)" }}>{money(item.customer_price_idr)}</strong></div>
            <span className="notice">Durasi: {Number(item.duration_seconds || 0)} detik</span>
          </div>
          <p className="notice">Referensi transaksi: {item.id}</p>
          {item.prompt && <p className="customer-prompt">{item.prompt}</p>}
          {item.review_required && <p className="notice" role="alert">Permintaan lama memerlukan pemeriksaan admin. Perubahan saldo tidak dilakukan otomatis.</p>}
          {item.recovery_reason && <div className="notice" role="alert" style={{ margin: "12px 0", padding: 12, border: "1px solid var(--border)", borderRadius: 10 }}>
            <strong>Rekonsiliasi ID proses · {item.recovery_provider || "Provider aktif"}</strong>
            <p>{item.recovery_reason}</p>
            {Number(item.submission_recovery_attempts || 0) > 0 && <p>Percobaan rekonsiliasi: {Number(item.submission_recovery_attempts).toLocaleString("id-ID")}</p>}
            {item.submission_recovery_exhausted && <p role="alert">Rekonsiliasi otomatis dihentikan: {item.submission_recovery_block_reason || "Batas pemeriksaan tercapai"}. Perlu pemeriksaan admin; sistem tidak mengirim ulang permintaan.</p>}
            {item.provider_health_state && <p>Status pemeriksaan: {item.provider_health_state}</p>}
            <label htmlFor={"recovery-id-" + item.id}>ID proses yang sudah diverifikasi</label>
            <input id={"recovery-id-" + item.id} value={recoveryIds[item.id] || ""} onChange={(event) => setRecoveryIds((previous) => ({ ...previous, [item.id]: event.target.value }))} placeholder="Tempel ID proses dari panel provider" style={{ width: "100%", margin: "8px 0" }} />
            <button className="button secondary" onClick={() => void recoverJob(item.id)} disabled={Boolean(recovering[item.id])}>{recovering[item.id] ? "Memverifikasi..." : "Verifikasi ID & pulihkan"}</button>
            {recoveryStatus[item.id] && <p className="notice" role="status">{recoveryStatus[item.id]}</p>}
            {item.can_confirm_provider_absence && <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
              <strong>Provider tidak memiliki tugas</strong>
              <p className="notice">Gunakan hanya setelah memeriksa panel provider dan memastikan tidak ada tugas untuk pengiriman ini. Tindakan ini mengubah status menjadi gagal, tetapi tidak mengubah saldo dan tidak melakukan refund.</p>
              <button className="button secondary" onClick={() => void confirmProviderAbsence(item.id)} disabled={Boolean(confirmingAbsence[item.id])}>{confirmingAbsence[item.id] ? "Menyimpan..." : "Konfirmasi provider tidak memiliki tugas"}</button>
              {absenceStatus[item.id] && <p className="notice" role="status">{absenceStatus[item.id]}</p>}
            </div>}
          </div>}
          {item.refund_conflict && <p className="notice" role="alert">Peringatan: job berhasil tetapi catatan refund ditemukan. Perlu rekonsiliasi.</p>}
          {item.result_unavailable && <p className="notice" role="alert">Video belum ditemukan di Syln dan sumber lama tidak tersedia. Saldo tidak diubah oleh pemeriksaan ini.</p>}
          {item.can_retry_result_storage && <div className="notice" style={{ margin: "12px 0", padding: 12, border: "1px solid var(--border)", borderRadius: 10 }}>
            <strong>Coba pulihkan hasil ke Syln · {item.result_recovery_provider}</strong>
            <p>Periksa ulang status provider menggunakan ID yang sudah tercatat. Tidak membuat permintaan generate baru.</p>
            <button className="button secondary" onClick={() => void recoverJob(item.id, true)} disabled={Boolean(recovering[item.id])}>{recovering[item.id] ? "Memeriksa..." : "Coba pulihkan video"}</button>
            {recoveryStatus[item.id] && <p className="notice" role="status">{recoveryStatus[item.id]}</p>}
          </div>}
          {!!item.reference_items?.length && <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "12px 0" }}>{item.reference_items.map((ref: any) => <div key={ref.kind + "-" + ref.index} style={{ width: 150 }}><div className="eyebrow">Referensi {ref.kind}</div>{ref.kind === "image" ? <img src={"/api/admin/monitoring/media?job_id=" + encodeURIComponent(item.id) + "&kind=reference&media_kind=image&index=" + ref.index} alt="Referensi pelanggan" style={{ width: "100%", borderRadius: 8 }} /> : ref.kind === "video" ? <video src={"/api/admin/monitoring/media?job_id=" + encodeURIComponent(item.id) + "&kind=reference&media_kind=video&index=" + ref.index} controls playsInline style={{ width: "100%", borderRadius: 8 }} /> : <a href={"/api/admin/monitoring/media?job_id=" + encodeURIComponent(item.id) + "&kind=reference&media_kind=audio&index=" + ref.index}>Putar audio referensi</a>}</div>)}</div>}
          {item.has_result && <div style={{ margin: "12px 0" }}><div className="eyebrow">HASIL VIDEO</div><video src={"/api/admin/monitoring/media?job_id=" + encodeURIComponent(item.id) + "&kind=result"} controls playsInline style={{ width: "100%", maxWidth: 560, borderRadius: 10 }} /><p><a className="button secondary" href={"/api/admin/monitoring/media?job_id=" + encodeURIComponent(item.id) + "&kind=result&download=1"}>⬇ Unduh hasil</a></p></div>}
          {item.error_message && <p className="notice" role="alert">{item.error_message}</p>}
        </article>)}
        {!data.jobs.length && <p className="notice">Belum ada data generator.</p>}
      </section>

      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Status pengiriman laporan Telegram</h2>
        {data.reports.map((item: any) => {
          const target = item.target_topic === "activity" ? "Activity Center" : "Log topup";
          const state = item.delivery_status === "sent" ? "TERKIRIM" : item.delivery_status === "sending" ? "SEDANG DIKIRIM" : item.delivery_status === "failed" ? "GAGAL" : "MENUNGGU";
          return <article key={item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
            <strong>{eventLabels[item.event_type] || "Aktivitas KAZAMA AI"} · {state}</strong>
            <p className="notice">Tujuan: {target} · Percobaan: {Number(item.attempt_count || 0)} · Dibuat: {date(item.created_at)}</p>
            <p className="notice">Terkirim: {date(item.sent_at)} · Referensi: {String(item.source_id || "—").slice(0, 18)}</p>
            {item.last_error && <p className="notice" role="alert">{item.last_error}</p>}
          </article>;
        })}
        {!data.reports.length && <p className="notice">Belum ada antrean laporan.</p>}
      </section>

      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Riwayat transaksi QRIS</h2>
        {data.payments.map((item: any) => <article key={item.transaction_id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.account_label} · {money(item.credit_amount_idr || item.amount_idr)} · {String(item.status || "unknown").toUpperCase()}</strong>
          <p className="notice">Transaksi: {item.transaction_id} · {sourceLabel(item.source)} · Dibuat: {date(item.created_at)}</p>
          <p className="notice">Nominal pembayaran: {money(item.amount_idr)} · Saldo masuk: {money(item.credit_amount_idr)} · Kedaluwarsa: {date(item.expires_at)} · Dikreditkan: {date(item.credited_at)}</p>
        </article>)}
        {!data.payments.length && <p className="notice">Belum ada transaksi QRIS.</p>}
      </section>

      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Riwayat topup manual</h2>
        {data.manual_topups.map((item: any) => <article key={item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.account_label} · {money(item.amount_idr)} · {String(item.status || "unknown").toUpperCase()}</strong>
          <p className="notice">Metode: {item.payment_method || "Manual"} · Dibuat: {date(item.created_at)} · Ditinjau: {date(item.reviewed_at)}</p>
          <p className="notice">Referensi: {String(item.id).slice(0, 24)}</p>
        </article>)}
        {!data.manual_topups.length && <p className="notice">Belum ada permintaan topup manual.</p>}
      </section>

      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Mutasi saldo terbaru</h2>
        {data.ledger.map((item: any) => <article key={item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.account_label} · {money(item.amount_idr)} · {item.entry_type}</strong>
          <p className="notice">{date(item.created_at)} · Referensi: {item.reference_id || "—"}</p>
          <p className="notice">{item.note || "Tidak ada catatan."}</p>
        </article>)}
        {!data.ledger.length && <p className="notice">Belum ada mutasi saldo.</p>}
      </section>

      <section className="panel admin-section">
        <h2>Aktivitas affiliate terbaru</h2>
        {data.affiliate_withdrawals.map((item: any) => <article key={"withdrawal-" + item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.account_label} · Penarikan {money(item.amount_idr)} · {String(item.status || "unknown").toUpperCase()}</strong>
          <p className="notice">Metode: {item.payout_method || "—"} · Diajukan: {date(item.requested_at)} · Dibayar: {date(item.paid_at)}</p>
        </article>)}
        {data.affiliate_commissions.map((item: any) => <article key={"commission-" + item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.account_label} · Komisi {money(item.amount_idr)}</strong>
          <p className="notice">Sumber: {sourceLabel(item.source)} · {date(item.created_at)}</p>
        </article>)}
        {!data.affiliate_withdrawals.length && !data.affiliate_commissions.length && <p className="notice">Belum ada aktivitas affiliate.</p>}
      </section>
    </>}
  </div>;
}
