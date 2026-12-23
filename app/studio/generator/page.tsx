"use client";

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

  useEffect(()=>{
    let alive=true;
    const timeout=(ms:number)=>new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error("Pemeriksaan akun memerlukan waktu lebih lama. Periksa koneksi, lalu coba kembali.")),ms));
    (async()=>{
      try {
        const supabase=createSupabaseBrowserClient();
        const [result]=await Promise.all([
          Promise.race([supabase.auth.getUser(),timeout(10000)]),
          Promise.race([loadModels(alive),timeout(4000)])
        ]);
        if(!alive)return;
        if(!result.data.user){router.replace("/login");return;}
      } catch(e:any) {
        if(alive)setError(e?.message||"Studio belum dapat dibuka. Silakan coba kembali.");
      } finally {
        if(alive)setAuthLoading(false);
      }
    })();
    return ()=>{alive=false;};
  },[router]);

  async function loadModels(alive=true) {
    const response=await fetch("/api/posbot/models",{cache:"no-store"});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.ok)throw new Error("Daftar model belum berhasil dimuat. Silakan muat ulang.");
    if(alive){const allowedIds=new Set(["kling_30_std","happywan_ref_480p_30s"]);
      const sorted=(payload.models||[]).filter((m:Model)=>allowedIds.has(m.id)).map((m:Model)=>({...m,name:m.id==="happywan_ref_480p_30s"?"Seedance 2.5 R2V 30s":m.name})).sort((a:Model,b:Model)=>a.id==="kling_30_std"?-1:b.id==="kling_30_std"?1:0);
      setModels(sorted);setModelId(current=>current&&sorted.some((m:Model)=>m.id===current)?current:(sorted[0]?.id||""));}
  }
  const selected=useMemo(()=>models.find(m=>m.id===modelId)||null,[models,modelId]);
  function rupiah(n:number){return new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(n||0);}
  function clearFiles(){setImages([]);setVideos([]);setAudios([]);setResultUrl("");setError("");setProgress(0);setStatus("");}
  function modelGuide(model:Model|null){
    if(!model)return "";
    switch(model.id){
      case "wan3_ref_720p_30s": return "Wajib isi prompt. Tambahkan minimal satu referensi: 1–9 foto dan/atau 1–5 video gerakan. Durasi video hasil ditambah total durasi seluruh video referensi tidak boleh lebih dari 30 detik.";
      case "kling4_ref_720p_15s": return "Wajib isi prompt dan unggah 1–10 foto. Video referensi bersifat opsional, maksimal 5 video. Sebut file di prompt dengan penanda seperti @Image1, @Image2, @Video1, dan seterusnya.";
      case "happywan_ref_720p_30s": return "Wajib isi prompt dan unggah 1–50 foto referensi. Rasio video mengikuti media referensi, jadi tidak perlu memilih format video.";
      case "happywan_ref_720p_45s":
      case "happywan_ref_480p_45s": return "Wajib isi prompt dan unggah 1–50 foto referensi. Rasio video mengikuti media referensi, jadi tidak perlu memilih format video.";
      case "happywan_480p_25s": return "Wajib isi prompt dan unggah 1–10 foto referensi. Durasi hasil tetap 25 detik. Pilih format tegak 9:16 atau mendatar 16:9.";
      case "happywan_ref_480p_30s": return "Wajib isi prompt dan unggah 1–50 foto referensi. Durasi video hasil 30 detik; rasio mengikuti foto referensi.";
      case "sd26_720p_30s": return mode==="t2v"?"Mode Teks ke Video: cukup isi prompt, tanpa foto referensi.": "Mode "+(mode==="i2v"?"Foto ke Video":"Referensi ke Video")+": isi prompt dan unggah 1–10 foto referensi.";
      case "kling_30_std": return "Unggah tepat 1 foto karakter dan 1 video gerakan. Durasi video gerakan maksimal 30 detik. Prompt tidak diperlukan.";
      case "upscale_video": return "Unggah 1 video sumber dengan durasi maksimal 30 detik. Peningkatan otomatis 2x atau 4x mengikuti resolusi video sumber; hasil maksimal 4K. FPS tersedia 60 (default) atau 30.";
      default: return "Isi prompt dan unggah file sesuai kolom input yang tersedia.";
    }
  }

  async function upload(file:File) {
    const form=new FormData();form.append("file",file);
    const response=await fetch("/api/posbot/upload",{method:"POST",body:form});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.ok||!payload.url)throw new Error(payload.error||"File referensi gagal diunggah. Periksa file, lalu coba kembali.");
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
    if(prompt.trim().length>Number(selected.max_prompt_length||0)&&Number(selected.max_prompt_length||0)>0){setError("Prompt melebihi batas karakter model yang dipilih.");return;}
    if(Number(selected.max_prompt_length||0)>0&&!prompt.trim()){setError("Silakan isi prompt terlebih dahulu.");return;}
    if(["wan3_ref_720p_30s","kling4_ref_720p_15s"].includes(selected.id)&&prompt.trim().length<3){setError("Prompt harus berisi minimal 3 karakter.");return;}
    if(images.length>imageMax||videos.length>videoMax||audios.length>audioMax){setError("Jumlah file referensi melebihi batas model yang dipilih.");return;}
    if(selected.id==="wan3_ref_720p_30s"&&images.length+videos.length<1){setError("Tambahkan minimal satu foto atau video referensi.");return;}
    if(selected.id==="kling4_ref_720p_15s"&&images.length<1){setError("Model KLING 4 memerlukan minimal satu foto referensi.");return;}
    if(selected.id==="kling_30_std"&&(images.length!==1||videos.length!==1)){setError("Model Motion Control memerlukan tepat satu foto karakter dan satu video gerakan.");return;}
    if(selected.id==="upscale_video"&&videos.length!==1){setError("Tambahkan satu video yang ingin ditingkatkan kualitasnya.");return;}
    if(selected.id==="sd26_720p_30s"&&mode!=="t2v"&&images.length<1){setError("Mode Foto ke Video dan Referensi ke Video memerlukan minimal satu foto.");return;}
    if(!["wan3_ref_720p_30s","kling4_ref_720p_15s","kling_30_std","upscale_video","sd26_720p_30s"].includes(selected.id)&&imageMax>0&&images.length<1){setError("Model yang dipilih memerlukan minimal satu foto referensi.");return;}
    let totalVideoDuration=0;
    try {
      if(videos.length){const durations=await Promise.all(videos.map(getVideoDuration));totalVideoDuration=durations.reduce((sum,value)=>sum+value,0);}
    } catch(e:any) {setError(e?.message||"Durasi video referensi tidak dapat dibaca.");return;}
    if(["kling_30_std","upscale_video"].includes(selected.id)&&totalVideoDuration>30){setError("Durasi video sumber maksimal 30 detik.");return;}
    if(selected.id==="wan3_ref_720p_30s"&&Number(outputDuration)+totalVideoDuration>30){setError("Jumlah durasi video hasil dan seluruh video referensi maksimal 30 detik.");return;}
    setBusy(true);setStatus("Mengunggah file referensi...");
    try {
      const [imageUrls,videoUrls,audioUrls]=await Promise.all([
        Promise.all(images.map(upload)),Promise.all(videos.map(upload)),Promise.all(audios.map(upload))
      ]);
      setStatus("Mengirim permintaan pembuatan video...");
      const response=await fetch("/api/posbot/generate",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({model:selected.id,prompt,images:imageUrls,videos:videoUrls,audio_url:audioUrls[0]||"",mode:selected.modes.includes(mode)?mode:selected.modes[0],aspect_ratio:ratio,fps:Number(fps),duration:selected.id==="wan3_ref_720p_30s"?Number(outputDuration):selected.duration,total_video_duration:totalVideoDuration})});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok||!payload.ok)throw new Error(payload.error||"Video belum dapat dimulai.");
      setStatus("Video sedang dibuat. Mohon tunggu...");
      for(let attempt=0;attempt<60;attempt++){
        await delay(5000);
        const poll=await fetch("/api/posbot/generate?id="+encodeURIComponent(String(payload.job_id)),{cache:"no-store"});
        const state=await poll.json().catch(()=>({}));
        if(!poll.ok||!state.ok)continue;
        const job=state.job||{};
        const p=job.progress;
        setProgress(p===null||p===undefined?Math.min(90,10+Math.floor((attempt+1)*80/60)):Math.min(99,Math.round(Number(p))));
        if(job.status==="completed"&&job.url){setProgress(100);setResultUrl(job.url);setStatus("Video berhasil dibuat.");return;}
        if(job.status==="failed")throw new Error("Video gagal dibuat. Jika saldo terpotong, pengembalian akan diproses otomatis.");
      }
      setStatus("Video masih diproses. Silakan periksa kembali melalui riwayat beberapa saat lagi.");
    } catch(e:any) {setError(e?.message||"Video belum berhasil diproses.");setStatus("");}
    finally {setBusy(false);}
  }

  if(authLoading)return <main className="shell"><section className="panel" style={{maxWidth:620,margin:"48px auto",textAlign:"center"}}><p className="notice">Memeriksa akun dan menyiapkan Studio...</p><button type="button" className="button secondary" onClick={()=>window.location.reload()}>Muat ulang</button></section></main>;
  return (
    <main className="shell">
      
      <section className="hero" style={{maxWidth:900,paddingTop:48}}>
        <div className="eyebrow">STUDIO KREATIF KAZAMA AI</div><h1 style={{fontSize:"clamp(38px,7vw,58px)"}}>Studio Video AI</h1>
        <p>Pilih salah satu dari dua model contoh. Harga akan dipotong dari saldo saat proses dimulai.</p>
        {error&&<p className="notice" role="alert">{error}</p>}
        <form className="panel" onSubmit={generate}>
          <label>Pilih model video
            <select value={modelId} onChange={e=>{setModelId(e.target.value);clearFiles();setPrompt("");setMode("t2v");setRatio("9:16");setFps("60");setOutputDuration("30");}} disabled={busy||models.length===0}>
              {models.map(m=><option key={m.id} value={m.id} disabled={m.status==="offline"}>{m.name} — {rupiah(m.price_idr)}{m.status==="offline"?" · Tidak tersedia":""}</option>)}
            </select>
          </label>
          <div className="actions" style={{marginTop:0}}>
            <button type="button" className="button secondary" disabled={busy} onClick={async()=>{setError("");try{await loadModels(true);}catch(e:any){setError(e?.message||"Model belum dapat dimuat.");}}}>Muat ulang daftar model</button>
            <button type="button" className="button secondary" disabled={busy||(!images.length&&!videos.length&&!audios.length&&!prompt)} onClick={()=>{clearFiles();setPrompt("");}}>Kosongkan formulir</button>
          </div>
          {selected&&<><p className="notice">Harga: <strong>{rupiah(selected.price_idr)}</strong> · {selected.id==="wan3_ref_720p_30s"?"Durasi hasil: "+outputDuration+" detik":selected.id==="upscale_video"?"Durasi sumber maksimal 30 detik":selected.id==="kling_30_std"?"Durasi video gerakan maksimal 30 detik":"Durasi hasil: "+selected.duration+" detik"}</p><p className="notice">{modelGuide(selected)}</p></>}
          {selected?.id==="sd26_720p_30s"&&<label>Mode
            <select value={mode} onChange={e=>{setMode(e.target.value);if(e.target.value==="t2v")setImages([]);}}><option value="t2v">Teks ke Video</option><option value="i2v">Foto ke Video</option><option value="r2v">Referensi ke Video</option></select>
          </label>}
          {selected?.id==="wan3_ref_720p_30s"&&<label>Durasi video hasil<select value={outputDuration} onChange={e=>setOutputDuration(e.target.value)}>{[5,10,15,20,25,30].map(value=><option key={value} value={value}>{value} detik</option>)}</select><span className="notice">Durasi video hasil + total durasi video acuan maksimal 30 detik.</span></label>}
          {selected?.id==="happywan_480p_25s"&&<label>Format video
            <select value={ratio} onChange={e=>setRatio(e.target.value)}><option value="9:16">9:16 · Tegak</option><option value="16:9">16:9 · Mendatar</option></select>
          </label>}
          {selected?.id==="upscale_video"&&<label>FPS video hasil<select value={fps} onChange={e=>setFps(e.target.value)}><option value="60">60 FPS · Default</option><option value="30">30 FPS</option></select><span className="notice">Peningkatan 2x atau 4x ditentukan otomatis dari video sumber. Resolusi hasil maksimal 4K.</span></label>}
          {selected&&selected.max_prompt_length>0&&<label>Prompt<textarea rows={5} value={prompt} onChange={e=>setPrompt(e.target.value)} minLength={["wan3_ref_720p_30s","kling4_ref_720p_15s"].includes(selected.id)?3:undefined} maxLength={selected.max_prompt_length} placeholder="Ceritakan video yang ingin kamu buat: subjek, suasana, gerakan, dan gaya visual."/><span className="notice">{prompt.length.toLocaleString("id-ID")} / {selected.max_prompt_length.toLocaleString("id-ID")} karakter{["wan3_ref_720p_30s","kling4_ref_720p_15s"].includes(selected.id)?" · minimal 3":""}</span>{selected.id==="kling4_ref_720p_15s"&&<span className="notice">Untuk menyebut file referensi di dalam prompt, gunakan @Image1, @Image2, @Video1, dan seterusnya.</span>}</label>}
          {selected&&selected.max_images>0&&!(selected.id==="sd26_720p_30s"&&mode==="t2v")&&<label>{selected.id==="wan3_ref_720p_30s"?"Foto referensi (opsional, maks. 9)":selected.id==="kling4_ref_720p_15s"?"Foto referensi (wajib 1–10)":selected.id==="kling_30_std"?"Foto karakter (wajib tepat 1)":selected.id==="upscale_video"?"":"Foto referensi (wajib "+(selected.id==="sd26_720p_30s"?"1–10":selected.id==="happywan_480p_25s"?"1–10":"1–"+selected.max_images)+")"}<input type="file" accept="image/jpeg,image/png,image/webp" multiple={selected.max_images > 1} disabled={busy} onChange={e=>{setImages(Array.from(e.target.files||[]).slice(0,selected.max_images));e.currentTarget.value="";}}/><span className="notice">{images.length} foto dipilih{selected.id==="wan3_ref_720p_30s"?" · minimal 1 foto atau video":""}</span>{images.map((file,index)=><div key={file.name+file.size+index} className="notice" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,border:"1px solid var(--border)",borderRadius:10,padding:10}}><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={()=>setImages(current=>current.filter((_,i)=>i!==index))}>Hapus</button></div>)}</label>}
          {selected&&selected.max_videos>0&&<label>{selected.id==="wan3_ref_720p_30s"?"Video gerakan/referensi (opsional, maks. 5)":selected.id==="kling4_ref_720p_15s"?"Video referensi (opsional, maks. 5)":selected.id==="kling_30_std"?"Video gerakan (wajib tepat 1)":selected.id==="upscale_video"?"Video sumber (wajib 1)":"Video referensi (maks. "+selected.max_videos+")"}<input type="file" accept="video/mp4,video/quicktime,video/webm" multiple={selected.max_videos > 1} disabled={busy} onChange={e=>{setVideos(Array.from(e.target.files||[]).slice(0,selected.max_videos));e.currentTarget.value="";}}/><span className="notice">{videos.length} video dipilih</span>{videos.map((file,index)=><div key={file.name+file.size+index} className="notice" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,border:"1px solid var(--border)",borderRadius:10,padding:10}}><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={()=>setVideos(current=>current.filter((_,i)=>i!==index))}>Hapus</button></div>)}</label>}
          {selected&&selected.max_audio>0&&<label>Audio referensi (maksimal {selected.max_audio})<input type="file" accept="audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav" multiple disabled={busy} onChange={e=>{setAudios(Array.from(e.target.files||[]).slice(0,selected.max_audio));e.currentTarget.value="";}}/><span className="notice">{audios.length} audio dipilih</span>{audios.map((file,index)=><div key={file.name+file.size+index} className="notice" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,border:"1px solid var(--border)",borderRadius:10,padding:10}}><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={()=>setAudios(current=>current.filter((_,i)=>i!==index))}>Hapus</button></div>)}</label>}
          <button className="button" type="submit" disabled={busy||!selected||selected.status==="offline"}>{busy?"Sedang memproses...":"Buat Video"}</button>
          <p className="notice">Pilih model untuk melihat persyaratan inputnya. Gunakan Hapus untuk membuang satu file, atau Kosongkan formulir untuk menghapus seluruh input.</p>
          {status&&<p className="notice">{status} {busy&&progress>0?progress+"%":""}</p>}
          {busy&&<div style={{height:8,background:"#273449",borderRadius:99,overflow:"hidden"}}><div style={{height:"100%",width:progress+"%",background:"#8b5cf6",transition:"width .3s"}}/></div>}
          {resultUrl&&<div className="panel"><h2>Video berhasil dibuat</h2><video src={resultUrl} controls playsInline style={{width:"100%",borderRadius:12}}/><p><a className="button" href={resultUrl} target="_blank" rel="noreferrer">Lihat video</a></p></div>}
        </form>
      </section>
    </main>
  );
}
