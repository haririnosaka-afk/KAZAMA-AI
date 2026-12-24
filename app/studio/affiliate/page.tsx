"use client";
import { useCallback, useEffect, useState } from "react";

type AffiliateData = {
  account: { referral_code: string; link: string; balance_idr: number };
  stats: { friends: number; earned_idr: number; locked_idr: number };
  referrals: any[]; commissions: any[]; withdrawals: any[];
};
const money=(n:number)=>"Rp"+Number(n||0).toLocaleString("id-ID");
const date=(v:string)=>v?new Date(v).toLocaleString("id-ID"):"—";
export default function AffiliatePage(){
 const [data,setData]=useState<AffiliateData|null>(null),[tab,setTab]=useState("overview");
 const [amount,setAmount]=useState("50000"),[method,setMethod]=useState("dana"),[name,setName]=useState(""),[number,setNumber]=useState(""),[bank,setBank]=useState("");
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const refresh=useCallback(async()=>{setError("");const r=await fetch("/api/affiliate",{cache:"no-store"});const j=await r.json().catch(()=>({}));if(!r.ok||!j.ok)throw new Error(j.error||"Data Affiliate belum dapat dimuat.");setData(j);},[]);
 useEffect(()=>{void refresh().catch(e=>setError(e.message));},[refresh]);
 async function copyLink(){if(!data)return;try{await navigator.clipboard.writeText(data.account.link);setNotice("Link referral berhasil disalin.");}catch{setNotice("Salin link secara manual dari kolom referral.");}}
 async function withdraw(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");setNotice("");try{const r=await fetch("/api/affiliate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"withdraw",amountIdr:Number(amount),method,accountName:name,accountNumber:number,bankName:bank})});const j=await r.json().catch(()=>({}));if(!r.ok||!j.ok)throw new Error(j.error||"Pengajuan penarikan gagal.");setNotice("Pengajuan penarikan berhasil dikirim. Menunggu pemeriksaan Admin.");await refresh();}catch(e){setError(e instanceof Error?e.message:"Permintaan belum berhasil.");}finally{setBusy(false);}}
 const tabs=[["overview","Ringkasan"],["referrals","Daftar Referral"],["commissions","Riwayat Komisi"],["withdrawals","Pencairan"]];
 return <main className="workspace-main" style={{maxWidth:980,margin:"0 auto",padding:"24px 16px 48px"}}>
  <div className="eyebrow">PROGRAM REFERAL KAZAMA AI</div>
  <h1 style={{fontSize:"clamp(32px,5vw,48px)",margin:"12px 0"}}>🎁 Affiliate Permanen</h1>
  <section className="panel" style={{background:"linear-gradient(135deg,rgba(91,54,160,.22),rgba(22,145,190,.12))",borderRadius:22,padding:22,marginBottom:20}}><div style={{fontSize:13,letterSpacing:1.2,fontWeight:700,opacity:.8}}>PROGRAM PARTNER KAZAMA AI</div><h2 style={{fontSize:23,margin:"10px 0"}}>🔥 Ajak sekali, komisi terus mengalir!</h2><p className="notice" style={{margin:0,lineHeight:1.7}}>Dapatkan komisi <strong>10%</strong> dari setiap top-up referral yang berhasil. Referral terikat permanen selama program aktif.</p></section>
  {error&&<p className="notice" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
  {!data?<section className="panel">Memuat data Affiliate...</section>:<>
   <div className="grid admin-metrics" style={{margin:"20px 0",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:12}}>
    <article className="panel" style={{borderRadius:18,padding:18}}><div className="eyebrow">👥 TOTAL REFERRAL</div><h2 style={{fontSize:25,marginTop:10}}>{data.stats.friends}</h2></article>
    <article className="panel" style={{borderRadius:18,padding:18}}><div className="eyebrow">💰 SALDO KOMISI</div><h2 style={{fontSize:25,marginTop:10}}>{money(data.account.balance_idr)}</h2></article>
    <article className="panel" style={{borderRadius:18,padding:18}}><div className="eyebrow">📈 TOTAL KOMISI DIDAPAT</div><h2 style={{fontSize:25,marginTop:10}}>{money(data.stats.earned_idr)}</h2></article>
    <article className="panel" style={{borderRadius:18,padding:18}}><div className="eyebrow">🔒 SALDO TERKUNCI</div><h2 style={{fontSize:25,marginTop:10}}>{money(data.stats.locked_idr)}</h2></article>
   </div>
   <section className="panel" style={{marginBottom:18}}>
    <h2>🔗 LINK REFERRAL KAMU</h2><p className="notice">Bagikan link ini kepada teman. Referral yang mendaftar melalui link akan terhubung dengan akunmu.</p>
    <p className="eyebrow">KODE: {data.account.referral_code}</p>
    <input readOnly value={data.account.link} aria-label="Link referral" style={{width:"100%",boxSizing:"border-box",padding:14,borderRadius:12,fontSize:14}}/>
    <button className="button" style={{marginTop:10}} onClick={()=>void copyLink()}>📋 Salin Link Referral</button>
   </section>
   <div style={{display:"flex",gap:8,flexWrap:"wrap",margin:"18px 0"}}>{tabs.map(([v,l])=><button key={v} className={"button "+(tab===v?"":"secondary")} onClick={()=>setTab(v)}>{l}</button>)}</div>
   {tab==="overview"&&<section className="panel">
    <h2>♾️ Komisi Permanen</h2><p className="notice">Setiap top-up referral yang berhasil akan menghasilkan komisi 10%. Komisi dihitung dari saldo paket yang masuk, bukan biaya QRIS. Tidak ada batas komisi bulanan.</p>
    <p className="notice">Pencairan minimal Rp50.000 melalui DANA atau transfer bank. Pengajuan diperiksa Admin sebelum pembayaran dilakukan.</p>
    <button className="button" onClick={()=>setTab("withdrawals")}>💸 Ajukan Pencairan</button>
   </section>}
   {tab==="referrals"&&<section className="panel"><h2>👥 Daftar Referral</h2>{data.referrals.length?data.referrals.map((x:any)=><article key={x.id} style={{borderTop:"1px solid var(--border)",padding:"12px 0"}}><strong>Referral terdaftar</strong><p className="notice">Status: {String(x.status||"").toUpperCase()} · Komisi terkumpul: {money(x.commission_idr||0)} · {date(x.created_at)}</p></article>):<p className="notice">Belum ada teman yang bergabung melalui link ini.</p>}</section>}
   {tab==="commissions"&&<section className="panel"><h2>📊 Riwayat Komisi</h2>{data.commissions.length?data.commissions.map((x:any)=><article key={x.id} style={{borderTop:"1px solid var(--border)",padding:"12px 0"}}><strong>+{money(x.amount_idr)}</strong><p className="notice">Top-up referral: {x.topup_amount_idr?money(x.topup_amount_idr):"Riwayat lama"} · {Number(x.commission_rate_percent||10)}% · {date(x.created_at)}</p></article>):<p className="notice">Belum ada komisi yang tercatat.</p>}</section>}
   {tab==="withdrawals"&&<div style={{display:"grid",gap:18}}>
    <section className="panel"><h2>💸 Ajukan Pencairan</h2><p className="notice">Minimal Rp50.000. Saldo akan ditahan selama pengajuan menunggu atau disetujui. Admin akan memproses pembayaran setelah pemeriksaan.</p>
     <form className="form" onSubmit={withdraw}>
      <label>Nominal penarikan<input type="number" min="50000" step="1000" value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
      <label>Metode<select value={method} onChange={e=>setMethod(e.target.value)}><option value="dana">DANA</option><option value="bank">Transfer Bank</option></select></label>
      {method==="bank"&&<label>Nama Bank<input value={bank} onChange={e=>setBank(e.target.value)} required/></label>}
      <label>Nama pemilik akun<input value={name} onChange={e=>setName(e.target.value)} required/></label>
      <label>Nomor akun / rekening<input value={number} onChange={e=>setNumber(e.target.value)} required/></label>
      <button className="button" disabled={busy}>{busy?"Mengirim...":"Kirim Pengajuan Pencairan"}</button>
     </form>
    </section>
    <section className="panel"><h2>Riwayat Pencairan</h2>{data.withdrawals.length?data.withdrawals.map((x:any)=><article key={x.id} style={{borderTop:"1px solid var(--border)",padding:"12px 0"}}><strong>{money(x.amount_idr)} · {String(x.status).toUpperCase()}</strong><p className="notice">{String(x.payout_method).toUpperCase()} · {date(x.requested_at)}{x.admin_note?" · "+x.admin_note:""}</p></article>):<p className="notice">Belum ada pengajuan pencairan.</p>}</section>
   </div>}
  </>}
 </main>;
}
