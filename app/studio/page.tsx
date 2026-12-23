"use client";

import Link from "next/link";
import { formatRupiah, formatDate, formatModelName, formatStatus, useCustomerOverview } from "./customer-data";

export default function CustomerDashboardPage() {
  const { data, loading, error } = useCustomerOverview();
  return <main className="shell customer-page">
    <section className="hero customer-hero"><div className="eyebrow">AREA PELANGGAN</div><h1>Dashboard</h1><p>Selamat datang di KAZAMA AI. Kelola video, saldo, dan akunmu dari satu tempat.</p></section>
    {loading && <p className="notice">Memuat ringkasan akun...</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {data && <>
      <section className="customer-stats">
        <article className="panel"><span className="notice">Saldo tersedia</span><h2>{formatRupiah(data.profile.balance)}</h2><Link className="textButton" href="/studio/balance">Lihat riwayat saldo</Link></article>
        <article className="panel"><span className="notice">Total generate</span><h2>{data.totals.jobs.toLocaleString("id-ID")}</h2><Link className="textButton" href="/studio/history">Lihat riwayat generate</Link></article>
        <article className="panel"><span className="notice">Transaksi saldo</span><h2>{data.totals.ledger.toLocaleString("id-ID")}</h2><Link className="textButton" href="/studio/balance">Lihat transaksi</Link></article>
      </section>
      <section className="panel customer-actions-panel"><h2>Mulai berkarya</h2><p>Pilih salah satu model contoh untuk memulai.</p><div className="customer-quick-links"><Link className="button" href="/studio/generator">Buka Video Generator</Link><Link className="button secondary" href="/studio/account">Lihat Akun</Link></div></section>
      <section className="panel customer-recent"><div className="section-heading"><h2>Generate terbaru</h2><Link className="textButton" href="/studio/history">Lihat semua</Link></div>
        {data.jobs.slice(0,5).length === 0 ? <p className="notice">Belum ada riwayat generate.</p> : data.jobs.slice(0,5).map(job => <div className="customer-list-row" key={job.id}><div><strong>{formatModelName(job.model)}</strong><p className="notice">{formatDate(job.created_at)} · {formatStatus(job.status)}</p></div><span>{formatRupiah(job.customer_price_idr || 0)}</span></div>)}
      </section>
    </>}
  </main>;
}
