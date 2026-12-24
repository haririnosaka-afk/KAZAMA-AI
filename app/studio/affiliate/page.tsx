"use client";
import { useCallback, useEffect, useState } from "react";

type AffiliateData = {
  account: { referral_code: string; link: string; balance_idr: number };
  stats: { friends: number; earned_idr: number; locked_idr: number };
  referrals: any[]; commissions: any[]; withdrawals: any[];
};
const money = (n: number) => "Rp" + Number(n || 0).toLocaleString("id-ID");
const date = (v: string) => v ? new Date(v).toLocaleString("id-ID") : "—";
export default function AffiliatePage() {
  const [data,setData] = useState<AffiliateData | null>(null);
  const [amount,setAmount] = useState("50000");
  const [method,setMethod] = useState("dana");
  const [name,setName] = useState("");
  const [number,setNumber] = useState("");
  const [bank,setBank] = useState("");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const refresh = useCallback(async () => {
    setError("");
    const response = await fetch("/api/affiliate",{cache:"no-store"});
    const result = await response.json().catch(()=>({}));
    if (!response.ok || !result.ok) throw new Error(result.error || "Data Affiliate belum dapat dimuat.");
    setData(result);
  },[]);
  useEffect(()=>{ void refresh().catch(e=>setError(e.message)); },[refresh]);
  async function withdraw(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/affiliate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"withdraw",amountIdr:Number(amount),method,accountName:name,accountNumber:number,bankName:bank})});
      const result = await response.json().catch(()=>({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Pengajuan penarikan gagal.");
      setNotice("Pengajuan penarikan berhasil. Menunggu pemeriksaan Admin.");
      await refresh();
    } catch(e) { setError(e instanceof Error ? e.message : "Permintaan belum berhasil."); }
    finally { setBusy(false); }
  }
  return <main className="workspace-main">
    <div className="eyebrow">PROGRAM REFERAL KAZAMA AI</div>
    <h1 style={{fontSize:"clamp(32px,5vw,48px)",margin:"12px 0"}}>Affiliate</h1>
    <p className="notice">Dapatkan komisi 10% dari setiap top-up berhasil oleh teman yang kamu undang. Berlaku seumur hidup selama mereka menggunakan akun yang sama.</p>
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {!data ? <section className="panel">Memuat data Affiliate...</section> : <>
      <div className="grid admin-metrics" style={{margin:"20px 0"}}>
        <article className="panel"><div className="eyebrow">SALDO TERSEDIA</div><h2>{money(data.account.balance_idr)}</h2></article>
        <article className="panel"><div className="eyebrow">SALDO TERKUNCI</div><h2>{money(data.stats.locked_idr)}</h2></article>
        <article className="panel"><div className="eyebrow">TOTAL KOMISI</div><h2>{money(data.stats.earned_idr)}</h2></article>
        <article className="panel"><div className="eyebrow">TEMAN TERDAFTAR</div><h2>{data.stats.friends}</h2></article>
      </div>
      <section className="panel" style={{marginBottom:18}}>
        <h2>Link referral Website</h2>
        <p className="notice">Kode referral: <strong>{data.account.referral_code}</strong></p>
        <input readOnly value={data.account.link} onFocus={e=>e.currentTarget.select()} aria-label="Link referral"/>
        <button className="button secondary" style={{marginTop:10}} onClick={()=>{void navigator.clipboard.writeText(data.account.link).then(()=>setNotice("Link referral disalin."));}}>Salin link referral</button>
      </section>
      <section className="panel" style={{marginBottom:18}}>
        <h2>Ajukan penarikan</h2>
        <p className="notice">Minimal Rp50.000. Pengajuan akan diperiksa Admin; saldo ditahan selama status menunggu atau disetujui.</p>
        <form className="form" onSubmit={withdraw}>
          <label>Nominal penarikan<input type="number" min="50000" step="1000" value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
          <label>Metode<select value={method} onChange={e=>setMethod(e.target.value)}><option value="dana">DANA</option><option value="bank">Transfer Bank</option></select></label>
          {method==="bank" && <label>Nama Bank<input value={bank} onChange={e=>setBank(e.target.value)} required/></label>}
          <label>Nama pemilik akun<input value={name} onChange={e=>setName(e.target.value)} required/></label>
          <label>Nomor akun / rekening<input value={number} onChange={e=>setNumber(e.target.value)} required/></label>
          <button className="button" disabled={busy}>{busy?"Mengirim...":"Ajukan penarikan"}</button>
        </form>
      </section>
      <section className="panel" style={{marginBottom:18}}><h2>Riwayat komisi</h2>
        {data.commissions.length ? data.commissions.map((x:any)=><article key={x.id} style={{borderTop:"1px solid var(--border)",padding:"12px 0"}}><strong>+{money(x.amount_idr)}</strong><p className="notice">Top-up referral {x.topup_amount_idr ? money(x.topup_amount_idr) : "Riwayat lama"} · {Number(x.commission_rate_percent || 10)}% · {date(x.created_at)}</p></article>) : <p className="notice">Belum ada komisi.</p>}
      </section>
      <section className="panel" style={{marginBottom:18}}><h2>Daftar referral</h2>
        {data.referrals.length ? data.referrals.map((x:any)=><article key={x.id} style={{borderTop:"1px solid var(--border)",padding:"12px 0"}}><strong>Referral terdaftar</strong><p className="notice">Status {x.status} · Komisi terkumpul {money(x.commission_idr || 0)} · {date(x.created_at)}</p></article>) : <p className="notice">Belum ada teman yang bergabung.</p>}
      </section>
      <section className="panel"><h2>Riwayat penarikan</h2>
        {data.withdrawals.length ? data.withdrawals.map((x:any)=><article key={x.id} style={{borderTop:"1px solid var(--border)",padding:"12px 0"}}><strong>{money(x.amount_idr)} · {String(x.status).toUpperCase()}</strong><p className="notice">{String(x.payout_method).toUpperCase()} · {date(x.requested_at)} {x.admin_note ? "· "+x.admin_note : ""}</p></article>) : <p className="notice">Belum ada pengajuan penarikan.</p>}
      </section>
    </>}
  </main>;
}
