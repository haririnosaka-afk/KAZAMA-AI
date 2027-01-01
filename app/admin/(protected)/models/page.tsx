"use client";

import { useEffect, useState } from "react";

type Model = { provider:string; id:string; visibility_id?:string; display_name_id?:string; base_name?:string; quality?:string; name:string; display_name:string; draft_name:string; domain:string; is_enabled:boolean; default_price_idr:number; price_idr:number; draft_price:string; provider_cost_idr:number; draft_provider_cost:string };
type Capability = { authorized:boolean; capability_found:boolean; ready:boolean; available_resolutions:string[]; available_durations:number[] };
const providers=["POSBOT","SML","MANXIA / OpenPix","Universal AI"];
export default function AdminModelsPage() {
  const [models,setModels]=useState<Model[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [checking,setChecking]=useState(false);
  const [capabilities,setCapabilities]=useState<Record<string,Capability>>({});
  const [capabilityCheckedAt,setCapabilityCheckedAt]=useState("");
  async function refresh(){
    setLoading(true);setError("");
    try{
      const [vr,pr,nr]=await Promise.all([fetch("/api/admin/model-visibility",{cache:"no-store"}),fetch("/api/admin/model-pricing",{cache:"no-store"}),fetch("/api/admin/model-display-names",{cache:"no-store"})]);
      const [v,p,n]=await Promise.all([vr.json().catch(()=>({})),pr.json().catch(()=>({})),nr.json().catch(()=>({}))]);
      if(!vr.ok||!v.ok||!pr.ok||!p.ok||!nr.ok||!n.ok)throw new Error(v.error||p.error||"Pengaturan model belum dapat dimuat.");
      const enabled=new Map((v.models||[]).map((m:any)=>[m.id,m.is_enabled]));
      const names=new Map((n.models||[]).map((m:any)=>[m.id,m.display_name]));
      setModels((p.models||[]).map((m:any)=>{const savedName=String(names.get(m.display_name_id||m.id)||m.base_name||m.name);return {...m,display_name:savedName,draft_name:savedName,is_enabled:enabled.get(m.visibility_id||m.id)!==false,draft_price:String(m.price_idr),provider_cost_idr:Number(m.provider_cost_idr||0),draft_provider_cost:String(m.provider_cost_idr||0)};}));
    }catch(e){setError(e instanceof Error?e.message:"Pengaturan model belum dapat dimuat.");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void refresh();},[]);
  async function checkCapabilities(){
    setChecking(true);setError("");setNotice("");
    try{
      const r=await fetch("/api/admin/model-capabilities",{cache:"no-store"});
      const d=await r.json().catch(()=>({}));
      if(!r.ok||!d.ok)throw new Error(d.error||"Pemeriksaan akses dan spesifikasi belum berhasil.");
      const next:Record<string,Capability>={};
      for(const item of d.models||[])next[String(item.id)]={authorized:item.authorized===true,capability_found:item.capability_found===true,ready:item.ready===true,available_resolutions:Array.isArray(item.available_resolutions)?item.available_resolutions:[],available_durations:Array.isArray(item.available_durations)?item.available_durations:[]};
      setCapabilities(next);setCapabilityCheckedAt(String(d.checked_at||""));
      setNotice("Pemeriksaan akses dan spesifikasi selesai. Tidak ada video berbayar yang dibuat.");
    }catch(e){setError(e instanceof Error?e.message:"Pemeriksaan belum berhasil.");}
    finally{setChecking(false);}
  }
  async function toggle(m:Model){
    const next=!m.is_enabled;setBusy(m.id);setError("");setNotice("");
    try{
      const r=await fetch("/api/admin/model-visibility",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model_id:m.visibility_id||m.id,is_enabled:next}),cache:"no-store"});
      const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)throw new Error(d.error||"Status model belum berhasil disimpan.");
      setModels(current=>current.map(x=>(x.visibility_id||x.id)===(m.visibility_id||m.id)?{...x,is_enabled:next}:x));setNotice(m.name+(next?" diaktifkan.":" disembunyikan dari daftar pelanggan."));
    }catch(e){setError(e instanceof Error?e.message:"Status model belum berhasil disimpan.");}
    finally{setBusy("");}
  }
  async function saveName(m:Model){
    const displayName=m.draft_name.trim();
    if(!displayName||displayName.length>80){setError("Nama model harus 1–80 karakter.");return;}
    setBusy(m.id+":name");setError("");setNotice("");
    try{
      const r=await fetch("/api/admin/model-display-names",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model_id:m.display_name_id||m.id,display_name:displayName}),cache:"no-store"});
      const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)throw new Error(d.error||"Nama model belum berhasil disimpan.");
      setModels(current=>current.map(x=>(x.display_name_id||x.id)===(m.display_name_id||m.id)?{...x,name:displayName,display_name:displayName,draft_name:displayName}:x));setNotice("Nama tampilan model berhasil diperbarui.");
    }catch(e){setError(e instanceof Error?e.message:"Nama model belum berhasil disimpan.");}
    finally{setBusy("");}
  }
  async function savePrice(m:Model){
    const price=Number(m.draft_price);
    const providerCost=Number(m.draft_provider_cost);
    if(!Number.isSafeInteger(price)||price<0||price>1000000000||!Number.isSafeInteger(providerCost)||providerCost<0||providerCost>1000000000){setError("Harga jual dan biaya provider harus berupa nominal Rupiah bulat antara Rp0 dan Rp1.000.000.000.");return;}
    setBusy(m.id+":price");setError("");setNotice("");
    try{
      const r=await fetch("/api/admin/model-pricing",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model_id:m.id,price_idr:price,provider_cost_idr:providerCost}),cache:"no-store"});
      const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)throw new Error(d.error||"Harga belum berhasil disimpan.");
      setModels(current=>current.map(x=>x.id===m.id?{...x,price_idr:price,draft_price:String(price),provider_cost_idr:providerCost,draft_provider_cost:String(providerCost)}:x));
      setNotice("Harga "+m.name+" berhasil diperbarui menjadi Rp"+price.toLocaleString("id-ID")+".");
    }catch(e){setError(e instanceof Error?e.message:"Harga belum berhasil disimpan.");}
    finally{setBusy("");}
  }
  return <div className="admin-dashboard-page">
    <div className="eyebrow">AREA ADMIN · KAZAMA AI</div>
    <h1 style={{fontSize:"clamp(34px,6vw,52px)",margin:"12px 0"}}>Pengaturan Model</h1>
    <p className="notice">Atur harga jual, biaya provider, dan status tampil model. Pengaturan dipakai bersama oleh website dan Telegram. Pemeriksaan akses hanya membaca daftar izin dan spesifikasi, tanpa membuat video berbayar.</p>{capabilityCheckedAt&&<p className="notice">Pemeriksaan terakhir: {new Date(capabilityCheckedAt).toLocaleString("id-ID")}</p>}
    {error&&<p className="notice" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    <section className="panel admin-section">
      <div style={{display:"flex",justifyContent:"space-between",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        <h2>Daftar model</h2><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="button secondary" type="button" onClick={()=>void checkCapabilities()} disabled={checking||loading||!!busy}>{checking?"Memeriksa...":"Periksa Akses & Spesifikasi"}</button><button className="button secondary" type="button" onClick={()=>void refresh()} disabled={loading||!!busy}>Muat ulang</button></div>
      </div>
      {loading?<p className="notice">Memuat daftar model...</p>:providers.map(provider=>{
        const group=models.filter(m=>m.provider===provider);
        return <div key={provider} style={{display:"grid",gap:14,marginTop:20}}>
          <h3>{provider} · {group.length} model</h3>
          {group.map((model,index)=><div key={model.id} style={{borderTop:"1px solid var(--border)",paddingTop:14,display:"grid",gap:10}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
              <div><strong>{model.display_name}{model.quality?" · "+model.quality:""}</strong><div className="notice">{model.domain} · {model.is_enabled?"Tampil di daftar":"Disembunyikan"} · Harga saat ini Rp{model.price_idr.toLocaleString("id-ID")}</div>{capabilities[model.id]&&<div className="notice">Akses API: {capabilities[model.id].authorized?"Diizinkan":"Belum diizinkan"} · Spesifikasi: {capabilities[model.id].capability_found?"Ditemukan":"Tidak ditemukan"} · Resolusi: {capabilities[model.id].available_resolutions.join(", ")||"—"} · Durasi: {capabilities[model.id].available_durations.length?capabilities[model.id].available_durations.join(", ")+" detik":"—"}</div>}</div>
              <button type="button" className={"button "+(model.is_enabled?"secondary":"")} disabled={!!busy} onClick={()=>void toggle(model)}>{busy===model.id?"Menyimpan...":model.is_enabled?"ON · Sembunyikan":"OFF · Aktifkan"}</button>
            </div>
            {(model.domain!=="Creator Video"||group.findIndex(x=>x.display_name_id===model.display_name_id)===index)&&<div style={{display:"flex",gap:8,alignItems:"end",flexWrap:"wrap"}}>
              <label className="form" style={{flex:"1 1 220px",margin:0}}>Nama tampilan model
                <input type="text" maxLength={80} value={model.draft_name} onChange={e=>setModels(current=>current.map(x=>(x.display_name_id||x.id)===(model.display_name_id||model.id)?{...x,draft_name:e.target.value}:x))}/>
              </label>
              <button type="button" className="button" disabled={!!busy||model.display_name===model.draft_name.trim()||!model.draft_name.trim()} onClick={()=>void saveName(model)}>{busy===model.id+":name"?"Menyimpan...":"Simpan Nama"}</button>
            </div>}
            <div style={{display:"flex",gap:8,alignItems:"end",flexWrap:"wrap"}}>
              <label className="form" style={{flex:"1 1 180px",margin:0}}>Harga jual (Rupiah)
                <input type="number" min="0" max="1000000000" step="1000" inputMode="numeric" value={model.draft_price} onChange={e=>setModels(current=>current.map(x=>x.id===model.id?{...x,draft_price:e.target.value}:x))}/>
              </label>
              <label className="form" style={{flex:"1 1 180px",margin:0}}>Biaya provider maksimum (Rupiah)
                <input type="number" min="0" max="1000000000" step="1" inputMode="numeric" value={model.draft_provider_cost} onChange={e=>setModels(current=>current.map(x=>x.id===model.id?{...x,draft_provider_cost:e.target.value}:x))}/>
              </label>
              <button type="button" className="button" disabled={!!busy||(String(model.price_idr)===model.draft_price&&String(model.provider_cost_idr)===model.draft_provider_cost)} onClick={()=>void savePrice(model)}>{busy===model.id+":price"?"Menyimpan...":"Simpan Harga & Biaya"}</button>
            </div>
            <p className="notice">Harga katalog awal: Rp{model.default_price_idr.toLocaleString("id-ID")}. Masukkan biaya provider tertinggi untuk durasi dan resolusi yang ditawarkan. Nilai ini harus berdasarkan grup harga akun aktual sebelum model baru diaktifkan.</p>
          </div>)}
          {!group.length&&<p className="notice">Belum ada model dalam katalog ini.</p>}
        </div>;
      })}
    </section>
  </div>;
}