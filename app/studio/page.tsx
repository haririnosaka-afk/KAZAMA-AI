"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatRupiah, formatDate, formatModelName, formatStatus, customerResultUrl, useCustomerOverview } from "./customer-data";

type Model = { id:string; name:string; price_idr:number; status?:string };
const artClasses = ["model-art-one","model-art-two","model-art-three","model-art-four"];
export default function CustomerDashboardPage() {
  const { data, loading, error } = useCustomerOverview();
  const [models,setModels] = useState<Model[]>([]);
  useEffect(()=>{let active=true;fetch("/api/studio/models",{cache:"no-store"}).then(r=>r.json()).then(p=>{if(active&&p.ok)setModels((p.models||[]).filter((m:Model)=>m.status!=="offline").slice(0,4));}).catch(()=>{});return()=>{active=false;};},[]);
  return <main className="dashboard-page">
    <section className="dashboard-hero-row">
      <div className="dashboard-hero">
        <div className="dashboard-hero-copy"><div className="dashboard-kicker">✦ &nbsp; SELAMAT DATANG DI KAZAMA AI</div><h1>Creative <span>Video Studio</span></h1><p>Ubah ide dan imajinasi Anda menjadi video luar biasa dengan teknologi AI.</p><Link className="button dashboard-cta" href="/studio/generator"><span>▶</span> Mulai Buat Video <b>›</b></Link></div>
        <div className="hero-camera-art" aria-hidden="true"><div className="camera-body"><div className="camera-top"/><div className="camera-lens"><i/></div><div className="camera-side"/></div><div className="camera-glow"/></div>
        <div className="hero-dots"><i/><i/><i/></div>
      </div>
      <aside className="dashboard-balance"><div className="dashboard-card-label"><span>▣</span> Saldo Anda</div><strong>{loading?"Memuat...":data?formatRupiah(data.profile.balance):"—"}</strong><Link className="button" href="/studio/balance">⊕ &nbsp; Top Up Saldo</Link><Link className="balance-history-link" href="/studio/balance">◷ &nbsp; Lihat Riwayat</Link></aside>
    </section>
    {error&&<p className="notice" role="alert">{error}</p>}
    <section className="dashboard-shortcuts">
      <Link href="/studio/generator"><span>▣</span><strong>Buat Video</strong><small>Foto, teks, atau video</small><b>›</b></Link>
      <Link href="/studio/generator"><span>▧</span><strong>Buat dari Foto</strong><small>Jadi Video AI</small><b>›</b></Link>
      <Link href="/studio/generator"><span>T</span><strong>Buat dari Teks</strong><small>Jadi Video Menarik</small><b>›</b></Link>
      <Link href="/studio/history"><span>◷</span><strong>Lihat Riwayat</strong><small>Video Anda</small><b>›</b></Link>
    </section>
    <section className="dashboard-lower-grid">
      <div className="dashboard-main-column">
        <section className="dashboard-panel"><div className="dashboard-section-heading"><h2>✦ &nbsp; Model Unggulan</h2><Link href="/studio/generator">Lihat Semua&nbsp; →</Link></div>
          <div className="dashboard-model-grid">{models.length?models.map((model,index)=><Link className="dashboard-model-card" href="/studio/generator" key={model.id}><div className={"model-art "+artClasses[index%4]}><span>{index===3?"✧":index===1?"◈":"✦"}</span></div><strong>{formatModelName(model.name)}</strong><small>{index===0?"Video kreatif berkualitas":index===1?"Detail dan gerakan realistis":index===2?"Visual natural dan halus":"Video penuh ekspresi"}</small><footer>{formatRupiah(model.price_idr)} <i>›</i></footer></Link>):<div className="dashboard-empty">{loading?"Memuat model...":"Model akan tampil di sini saat tersedia."}</div>}</div>
        </section>
        <section className="dashboard-panel dashboard-activity"><div className="dashboard-section-heading"><h2>◷ &nbsp; Riwayat Aktivitas</h2><Link href="/studio/history">Lihat Semua&nbsp; →</Link></div>
          {loading?<p className="notice">Memuat aktivitas...</p>:!data?.jobs.length?<p className="notice">Belum ada aktivitas generate. <Link href="/studio/generator">Mulai buat video →</Link></p>:data.jobs.slice(0,3).map(job=><div className="dashboard-activity-row" key={job.id}><span className="activity-thumb">▶</span><div><strong>{formatModelName(job.model)}</strong><small>{formatDate(job.created_at)}</small></div><span className="activity-status">{formatStatus(job.status)}</span>{job.result_url?<a className="activity-play" href={customerResultUrl(job)} target="_blank" rel="noreferrer" aria-label="Buka hasil video">▶</a>:null}</div>)}
        </section>
      </div>
      <aside className="dashboard-side-column">
        <section className="dashboard-panel service-status"><h2><i/> Akses Layanan</h2><p><b>✓</b> Video Generator <strong>Studio</strong></p><p><b>✓</b> Saldo dan transaksi <strong>Akun</strong></p><p><b>✓</b> Riwayat video <strong>Akun</strong></p><p><b>✓</b> Pengaturan akun <strong>Akun</strong></p></section>
        <section className="dashboard-promo"><span>♛</span><h3>Top Up Sekarang!</h3><p>Siapkan saldo untuk membuat lebih banyak karya kreatif.</p><Link href="/studio/balance">Top Up Saldo&nbsp; →</Link><div className="promo-gift" aria-hidden="true">🎁</div></section>
        <section className="dashboard-help"><span>◉</span><div><h3>Butuh Bantuan?</h3><p>Periksa informasi akun melalui menu Pengaturan.</p><Link href="/studio/account">Lihat Akun&nbsp; →</Link></div></section>
      </aside>
    </section>
  </main>;
}
