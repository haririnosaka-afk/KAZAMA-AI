"use client";

import { useCallback, useEffect, useState } from "react";

const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const date = (value?: string | null) => value ? new Date(value).toLocaleString("id-ID") : "—";

type MonitoringData = {
  generated_at: string;
  summary: { generation_jobs: number; payments: number; manual_topups: number; ledger_entries: number; affiliate_withdrawals: number; affiliate_commissions: number; pending_payments: number; failed_jobs: number; reports_pending: number; reports_failed: number };
  groups: {
    activity: { title: string; configured: boolean; topic_configured: boolean };
    topup: { title: string; configured: boolean; topic_configured: boolean };
    bot_token_configured: boolean;
  };
  jobs: any[];
  payments: any[];
  ledger: any[];
  reports: any[];
};

export default function AdminMonitoringPage() {
  const [data, setData] = useState<MonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  const status = (ok: boolean) => <strong style={{ color: ok ? "#16834a" : "#b45309" }}>{ok ? "Terhubung menurut konfigurasi" : "Belum lengkap menurut konfigurasi"}</strong>;

  return <div className="admin-dashboard-page">
    <div className="eyebrow">ADMIN · MONITORING KAZAMA AI</div>
    <h1 style={{ fontSize: "clamp(32px,5vw,48px)", margin: "12px 0" }}>Monitoring Sistem</h1>
    <p className="notice">Halaman baca-saja untuk mencocokkan aktivitas generasi, transaksi saldo, dan tujuan laporan Telegram. Status konfigurasi bukan bukti pesan benar-benar terkirim.</p>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "18px 0" }}>
      <button className="button secondary" onClick={() => void refresh()} disabled={loading}>{loading ? "Memuat..." : "Muat ulang data"}</button>
      {data && <span className="notice">Diperbarui: {date(data.generated_at)}</span>}
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {loading && !data && <p className="notice">Memuat data monitoring...</p>}
    {data && <>
      <div className="grid admin-metrics" style={{ margin: "20px 0" }}>
        {[["AKTIVITAS GENERATOR", data.summary.generation_jobs], ["TRANSAKSI QRIS", data.summary.payments], ["TOPUP MANUAL", data.summary.manual_topups], ["MUTASI SALDO", data.summary.ledger_entries], ["PENARIKAN AFFILIATE", data.summary.affiliate_withdrawals], ["KOMISI AFFILIATE", data.summary.affiliate_commissions], ["TOPUP MENUNGGU", data.summary.pending_payments], ["GENERASI GAGAL", data.summary.failed_jobs], ["LAPORAN TERTUNDA", data.summary.reports_pending], ["LAPORAN GAGAL", data.summary.reports_failed]].map(([label, value]) => <article className="panel" key={String(label)}><div className="eyebrow">{label}</div><h2>{Number(value).toLocaleString("id-ID")}</h2></article>)}
      </div>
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
        <p className="notice">Koneksi bot: {status(data.groups.bot_token_configured)}. Pemeriksaan ini hanya membaca konfigurasi; tidak mengirim pesan uji.</p>
      </section>
      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Aktivitas generator terbaru</h2>
        {data.jobs.map((item: any) => <article key={item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.model_display_name || "Model KAZAMA AI"} · {String(item.status || "unknown").toUpperCase()}</strong>
          <p className="notice">{item.account_label} · {item.source || "Sumber tidak tercatat"} · {date(item.created_at)}</p>
          <p className="notice">Biaya pelanggan: {money(item.customer_price_idr)} · Durasi: {Number(item.duration_seconds || 0)} detik · Referensi: {item.id}</p>
          {item.error_message && <p className="notice" role="alert">{item.error_message}</p>}
        </article>)}
        {!data.jobs.length && <p className="notice">Belum ada data generator.</p>}
      </section>
      <section className="panel admin-section" style={{ marginBottom: 18 }}>
        <h2>Status pengiriman laporan Telegram</h2>
        {data.reports.map((item: any) => {
          const eventLabels: Record<string, string> = {\n            monitoring_test: "Tes koneksi monitoring",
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
            affiliate_commission: "Komisi affiliate",\n            affiliate_withdrawal_pending: "Penarikan affiliate menunggu",\n            affiliate_withdrawal_approved: "Penarikan affiliate disetujui",\n            affiliate_withdrawal_paid: "Penarikan affiliate dibayar",\n            affiliate_withdrawal_rejected: "Penarikan affiliate ditolak",
          };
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
          <p className="notice">Transaksi: {item.transaction_id} · {item.source || "—"} · Dibuat: {date(item.created_at)}</p>
          <p className="notice">Nominal pembayaran: {money(item.amount_idr)} · Saldo masuk: {money(item.credit_amount_idr)} · Kedaluwarsa: {date(item.expires_at)} · Dikreditkan: {date(item.credited_at)}</p>
        </article>)}
        {!data.payments.length && <p className="notice">Belum ada transaksi QRIS.</p>}
      </section>
      <section className="panel admin-section">
        <h2>Mutasi saldo terbaru</h2>
        {data.ledger.map((item: any) => <article key={item.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
          <strong>{item.account_label} · {money(item.amount_idr)} · {item.entry_type}</strong>
          <p className="notice">{date(item.created_at)} · Referensi: {item.reference_id || "—"}</p>
          <p className="notice">{item.note || "Tidak ada catatan."}</p>
        </article>)}
        {!data.ledger.length && <p className="notice">Belum ada mutasi saldo.</p>}
      </section>
    </>}
  </div>;
}
