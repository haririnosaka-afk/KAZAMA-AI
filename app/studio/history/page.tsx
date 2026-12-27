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
      {job.prompt && <p className="customer-prompt">{job.prompt}</p>}{["submitted","queued","processing","submission_unknown"].includes(String(job.status||"").toLowerCase()) && <div className="customer-result-video"><p className="notice">{Number(job.progress||10)}% · {Number(job.progress||10)>=99?(job.provider==="creator"?"Menyiapkan hasil KAZAMA AI...":"Menunggu hasil dari provider..."):"Video sedang diproses..."}</p><div style={{height:8,background:"#273449",borderRadius:99,overflow:"hidden"}}><div style={{height:"100%",width:Math.min(99,Math.max(10,Number(job.progress||10)))+"%",background:"#2879d8",transition:"width .5s"}}/></div></div>}{job.result_url && <div className="customer-result-video"><video src={job.result_url} controls playsInline preload="metadata" style={{ width: "100%", maxWidth: 720, borderRadius: 12 }} /><p className="notice">Video diputar langsung di KAZAMA AI.</p><a className="button secondary" href={job.provider === "creator" ? job.result_url + "&download=1" : job.result_url} target="_blank" rel="noreferrer" download>Download Video</a></div>}{job.status==="failed"&&<p className="notice">{job.provider==="creator"?"Video belum berhasil diproses oleh KAZAMA AI. Jika saldo terpotong, pengembalian akan diproses otomatis.":job.error_message||"Video gagal diproses. Jika saldo terpotong, pengembalian diproses otomatis."}</p>}
    </article>)}</section>}
  </main>;
}