"use client";
import Link from "next/link";
import { formatRupiah, formatDate, formatModelName, formatStatus, useCustomerOverview } from "../customer-data";
export default function GenerationHistoryPage() {
  const { data, loading, error } = useCustomerOverview();
  return <main className="shell customer-page">
    <section className="customer-page-heading"><div className="eyebrow">AKTIVITAS</div><h1>Riwayat Generate</h1><p className="notice">Menampilkan hingga 50 aktivitas terbaru pada akun ini.</p></section>
    {loading && <p className="notice">Memuat riwayat...</p>}{error && <p className="notice" role="alert">{error}</p>}
    {data && <section className="panel">{data.jobs.length === 0 ? <><p className="notice">Belum ada video yang dibuat.</p><Link className="button" href="/studio/generator">Mulai Generate</Link></> : data.jobs.map(job => <article className="customer-history-card" key={job.id}>
      <div className="section-heading"><strong>{formatModelName(job.model)}</strong><span className="status-text">{formatStatus(job.status)}</span></div>
      <p className="notice">{formatDate(job.created_at)} · {Number(job.duration_seconds || 0) ? String(job.duration_seconds) + " detik · " : ""}{formatRupiah(job.customer_price_idr || 0)}</p>
      {job.prompt && <p className="customer-prompt">{job.prompt}</p>}{job.result_url && <div className="customer-result-video"><video src={job.result_url} controls playsInline preload="metadata" style={{ width: "100%", maxWidth: 720, borderRadius: 12 }} /><p className="notice">Video diputar langsung di KAZAMA AI.</p></div>}
    </article>)}</section>}
  </main>;
}