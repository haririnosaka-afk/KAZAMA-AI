"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

type Model = {
  id:string; name:string; category:string; max_images:number; max_videos:number; max_audio:number;
  max_prompt_length:number; modes:string[]; duration:number; price_idr:number; required_inputs:string[]; optional_inputs:string[]; status?:string;
};
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

export default function StudioPage() {
  const router=useRouter();
  const [models,setModels]=useState<Model[]>([]);
  const [modelId,setModelId]=useState("");
  const [prompt,setPrompt]=useState("");
  const [mode,setMode]=useState("t2v");
  const [ratio,setRatio]=useState("9:16");
  const [fps,setFps]=useState("60");
  const [outputDuration,setOutputDuration]=useState("30");
  const [images,setImages]=useState<File[]>([]);
  const [videos,setVideos]=useState<File[]>([]);
  const [audios,setAudios]=useState<File[]>([]);
  const [busy,setBusy]=useState(false);
  const [authLoading,setAuthLoading]=useState(true);
  const [status,setStatus]=useState("");
  const [progress,setProgress]=useState(0);
  const [resultUrl,setResultUrl]=useState("");
  const [error,setError]=useState("");
  const [email,setEmail]=useState("");

  useEffect(()=>{
    let alive=true;
    const timeout=(ms:number)=>new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error("Pemeriksaan akun terlalu lama. Periksa koneksi lalu tekan Coba lagi.")),ms));
    (async()=>{
      try {
        const supabase=createSupabaseBrowserClient();
        const [result]=await Promise.all([
          Promise.race([supabase.auth.getUser(),timeout(10000)]),
          Promise.race([loadModels(alive),timeout(4000)])
        ]);
        if(!alive)return;
        if(!result.data.user){router.replace("/login");return;}
        setEmail(result.data.user.email||"");
      } catch(e:any) {
        if(alive)setError(e?.message||"Studio belum dapat dibuka. Coba lagi.");
      } finally {
        if(alive)setAuthLoading(false);
      }
    })();
    return ()=>{alive=false;};
  },[router]);

  async function loadModels(alive=true) {
    const response=await fetch("/api/posbot/models",{cache:"no-store"});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.ok)throw new Error("Daftar model belum dapat dimuat. Coba muat ulang.");
    if(alive){const sorted=(payload.models||[]).slice().sort((a:Model,b:Model)=>a.price_idr-b.price_idr||a.name.localeCompare(b.name));setModels(sorted);setModelId(current=>current&&sorted.some((m:Model)=>m.id===current)?current:(sorted[0]?.id||""));}
  }
  const selected=useMemo(()=>models.find(m=>m.id===modelId)||null,[models,modelId]);
  function rupiah(n:number){return new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(n||0);}
  function clearFiles(){setImages([]);setVideos([]);setAudios([]);setResultUrl("");setError("");setProgress(0);setStatus("");}

  async function upload(file:File) {
    const form=new FormData();form.append("file",file);
    const response=await fetch("/api/posbot/upload",{method:"POST",body:form});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.ok||!payload.url)throw new Error(payload.error||"File referensi belum dapat diunggah.");
    return String(payload.url);
  }

  async function getVideoDuration(file:File):Promise<number> {
    return await new Promise((resolve,reject)=>{
      const video=document.createElement("video");
      const objectUrl=URL.createObjectURL(file);
      const cleanup=()=>URL.revokeObjectURL(objectUrl);
      video.preload="metadata";
      video.onloadedmetadata=()=>{const duration=Number(video.duration);cleanup();if(Number.isFinite(duration)&&duration>0)resolve(Math.ceil(duration));else reject(new Error("Durasi video tidak dapat dibaca."));};
      video.onerror=()=>{cleanup();reject(new Error("Video referensi tidak dapat dibaca."));};
      video.src=objectUrl;
    });
  }

  async function generate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!selected||busy)return;
    setError("");setResultUrl("");setProgress(0);
    const imageMax=Number(selected.max_images||0),videoMax=Number(selected.max_videos||0),audioMax=Number(selected.max_audio||0);
    if(prompt.trim().length>Number(selected.max_prompt_length||0)&&Number(selected.max_prompt_length||0)>0){setError("Prompt melebihi batas model.");return;}
    if(Number(selected.max_prompt_length||0)>0&&!prompt.trim()){setError("Prompt wajib diisi.");return;}
    if(images.length>imageMax||videos.length>videoMax||audios.length>audioMax){setError("Jumlah referensi melebihi batas model.");return;}
    if(selected.id==="wan3_ref_720p_30s"&&images.length+videos.length<1){setError("Kirim minimal satu foto atau video referensi.");return;}
    if(selected.id==="kling4_ref_720p_15s"&&images.length<1){setError("KLING 4 membutuhkan minimal satu foto referensi.");return;}
    if(selected.id==="kling_30_std"&&(images.length!==1||videos.length!==1)){setError("Motion Control membutuhkan satu foto dan satu video.");return;}
    if(selected.id==="upscale_video"&&videos.length!==1){setError("Upscale Video membutuhkan satu video.");return;}
    if(selected.id==="sd26_720p_30s"&&mode!=="t2v"&&images.length<1){setError("Mode Foto/Referensi ke Video membutuhkan minimal satu foto.");return;}
    if(!["wan3_ref_720p_30s","kling4_ref_720p_15s","kling_30_std","upscale_video","sd26_720p_30s"].includes(selected.id)&&imageMax>0&&images.length<1){setError("Model ini membutuhkan minimal satu foto referensi.");return;}
    let totalVideoDuration=0;
    try {
      if(videos.length){const durations=await Promise.all(videos.map(getVideoDuration));totalVideoDuration=durations.reduce((sum,value)=>sum+value,0);}
    } catch(e:any) {setError(e?.message||"Durasi video referensi tidak dapat dibaca.");return;}
    if(["kling_30_std","upscale_video"].includes(selected.id)&&totalVideoDuration>30){setError("Durasi video maksimal 30 detik.");return;}
    if(selected.id==="wan3_ref_720p_30s"&&Number(outputDuration)+totalVideoDuration>30){setError("Durasi output ditambah total video acuan maksimal 30 detik.");return;}
    setBusy(true);setStatus("Mengunggah referensi...");
    try {
      const [imageUrls,videoUrls,audioUrls]=await Promise.all([
        Promise.all(images.map(upload)),Promise.all(videos.map(upload)),Promise.all(audios.map(upload))
      ]);
      setStatus("Mengirim permintaan...");
      const response=await fetch("/api/posbot/generate",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({model:selected.id,prompt,images:imageUrls,videos:videoUrls,audio_url:audioUrls[0]||"",mode,aspect_ratio:ratio,fps:Number(fps),duration:selected.id==="wan3_ref_720p_30s"?Number(outputDuration):selected.duration,total_video_duration:totalVideoDuration})});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok||!payload.ok)throw new Error(payload.error||"Video belum dapat dimulai.");
      setStatus("Video sedang diproses...");
      for(let attempt=0;attempt<60;attempt++){
        await delay(5000);
        const poll=await fetch("/api/posbot/generate?id="+encodeURIComponent(String(payload.job_id)),{cache:"no-store"});
        const state=await poll.json().catch(()=>({}));
        if(!poll.ok||!state.ok)continue;
        const job=state.job||{};
        const p=job.progress;
        setProgress(p===null||p===undefined?Math.min(90,10+Math.floor((attempt+1)*80/60)):Math.min(99,Math.round(Number(p))));
        if(job.status==="completed"&&job.url){setProgress(100);setResultUrl(job.url);setStatus("Video selesai.");return;}
        if(job.status==="failed")throw new Error("Video belum berhasil diproses. Jika saldo terpotong, pengembalian diproses otomatis.");
      }
      setStatus("Proses masih berjalan. Buka kembali riwayat beberapa saat lagi.");
    } catch(e:any) {setError(e?.message||"Video belum berhasil diproses.");setStatus("");}
    finally {setBusy(false);}
  }

  if(authLoading)return <main className="shell"><section className="panel" style={{maxWidth:620,margin:"48px auto",textAlign:"center"}}><p className="notice">Memeriksa akun dan menyiapkan Studio...</p><button type="button" className="button secondary" onClick={()=>window.location.reload()}>Muat ulang</button></section></main>;
  return (
    <main className="shell">
      <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><nav className="nav"><Link href="/">Beranda</Link><span>{email}</span><button type="button" className="textButton" onClick={async()=>{await createSupabaseBrowserClient().auth.signOut();router.replace("/login");}}>Keluar</button></nav></header>
      <section className="hero" style={{maxWidth:900,paddingTop:48}}>
        <div className="eyebrow">KAZAMA workspace</div><h1 style={{fontSize:"clamp(38px,7vw,58px)"}}>Studio Video</h1>
        <p>Pilih satu dari 10 model. Harga yang ditampilkan adalah harga pemakaian saldo.</p>
        {error&&<p className="notice" role="alert">{error}</p>}
        <form className="panel" onSubmit={generate}>
          <label>Model video
            <select value={modelId} onChange={e=>{setModelId(e.target.value);clearFiles();}} disabled={busy||models.length===0}>
              {models.map(m=><option key={m.id} value={m.id} disabled={m.status==="offline"}>{m.name} — {rupiah(m.price_idr)}{m.status==="offline"?" · Tidak tersedia":""}</option>)}
            </select>
          </label>
          <div className="actions" style={{marginTop:0}}>
            <button type="button" className="button secondary" disabled={busy} onClick={async()=>{setError("");try{await loadModels(true);}catch(e:any){setError(e?.message||"Model belum dapat dimuat.");}}}>Muat ulang model</button>
            <button type="button" className="button secondary" disabled={busy||(!images.length&&!videos.length&&!audios.length&&!prompt)} onClick={()=>{clearFiles();setPrompt("");}}>Bersihkan formulir</button>
          </div>
          {selected&&<p className="notice">Harga: <strong>{rupiah(selected.price_idr)}</strong> · {selected.id==="kling_30_std"?"Video gerakan maks. 30 detik":selected.id==="upscale_video"?"Video sumber maks. 30 detik":`Durasi: ${selected.duration} detik`}</p>}
          {selected?.id==="sd26_720p_30s"&&<label>Mode
            <select value={mode} onChange={e=>setMode(e.target.value)}><option value="t2v">Teks ke Video</option><option value="i2v">Foto ke Video</option><option value="r2v">Referensi ke Video</option></select>
          </label>}
          {selected?.id==="wan3_ref_720p_30s"&&<label>Durasi output<select value={outputDuration} onChange={e=>setOutputDuration(e.target.value)}>{[5,10,15,20,25,30].map(value=><option key={value} value={value}>{value} detik</option>)}</select><span className="notice">Durasi output + total durasi video acuan maksimal 30 detik.</span></label>}
          {selected?.id==="happywan_480p_25s"&&<label>Rasio video
            <select value={ratio} onChange={e=>setRatio(e.target.value)}><option value="9:16">9:16 · Portrait</option><option value="16:9">16:9 · Landscape</option></select>
          </label>}
          {selected?.id==="upscale_video"&&<><p className="notice">Peningkatan otomatis 2x/4x mengikuti resolusi video sumber (maksimal 4K).</p><label>FPS<select value={fps} onChange={e=>setFps(e.target.value)}><option value="60">60 FPS · Default</option><option value="30">30 FPS</option></select></label></>}
          {selected&&selected.max_prompt_length>0&&<label>Prompt<textarea rows={5} value={prompt} onChange={e=>setPrompt(e.target.value)} maxLength={selected.max_prompt_length} placeholder="Jelaskan video yang ingin dibuat..."/><span className="notice">{prompt.length.toLocaleString("id-ID")} / {selected.max_prompt_length.toLocaleString("id-ID")} karakter</span>{selected.id==="kling4_ref_720p_15s"&&<span className="notice">Untuk merujuk media, gunakan @Image1, @Image2, @Video1, dan seterusnya.</span>}</label>}
          {selected&&selected.max_images>0&&<label>Foto referensi (maksimal {selected.max_images})<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={e=>{setImages(Array.from(e.target.files||[]).slice(0,selected.max_images));e.currentTarget.value="";}}/><span className="notice">{images.length} foto dipilih</span>{images.map((file,index)=><div key={file.name+file.size+index} className="notice" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,border:"1px solid var(--border)",borderRadius:10,padding:10}}><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={()=>setImages(current=>current.filter((_,i)=>i!==index))}>Hapus</button></div>)}</label>}
          {selected&&selected.max_videos>0&&<label>Video referensi (maksimal {selected.max_videos})<input type="file" accept="video/mp4,video/quicktime,video/webm" multiple disabled={busy} onChange={e=>{setVideos(Array.from(e.target.files||[]).slice(0,selected.max_videos));e.currentTarget.value="";}}/><span className="notice">{videos.length} video dipilih</span>{videos.map((file,index)=><div key={file.name+file.size+index} className="notice" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,border:"1px solid var(--border)",borderRadius:10,padding:10}}><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={()=>setVideos(current=>current.filter((_,i)=>i!==index))}>Hapus</button></div>)}</label>}
          {selected&&selected.max_audio>0&&<label>Audio referensi (maksimal {selected.max_audio})<input type="file" accept="audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav" multiple disabled={busy} onChange={e=>{setAudios(Array.from(e.target.files||[]).slice(0,selected.max_audio));e.currentTarget.value="";}}/><span className="notice">{audios.length} audio dipilih</span>{audios.map((file,index)=><div key={file.name+file.size+index} className="notice" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,border:"1px solid var(--border)",borderRadius:10,padding:10}}><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={()=>setAudios(current=>current.filter((_,i)=>i!==index))}>Hapus</button></div>)}</label>}
          <button className="button" type="submit" disabled={busy||!selected||selected.status==="offline"}>{busy?"Memproses...":"Mulai generate"}</button>
          <p className="notice">Tombol Muat ulang model memperbarui daftar model. Hapus mengeluarkan satu file referensi, sedangkan Bersihkan formulir mengosongkan semua input.</p>
          {status&&<p className="notice">{status} {busy&&progress>0?progress+"%":""}</p>}
          {busy&&<div style={{height:8,background:"#273449",borderRadius:99,overflow:"hidden"}}><div style={{height:"100%",width:progress+"%",background:"#8b5cf6",transition:"width .3s"}}/></div>}
          {resultUrl&&<div className="panel"><h2>Video selesai</h2><video src={resultUrl} controls playsInline style={{width:"100%",borderRadius:12}}/><p><a className="button" href={resultUrl} target="_blank" rel="noreferrer">Buka video</a></p></div>}
        </form>
      </section>
    </main>
  );
}
