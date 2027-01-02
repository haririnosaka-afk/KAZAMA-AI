"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
import { CREATOR_MODELS, getCreatorModel, qualityLabel } from "@/lib/creator-catalog";

type Model = {
  id: string; name: string; max_images: number; max_videos: number; max_audio: number;
  max_prompt_length: number; required_inputs?: string[]; modes: string[]; duration: number; price_idr: number; status?: string;
  min_images?: number; min_videos?: number; aspect_ratios?: string[]; duration_options?: number[]; fps_options?: number[];
  creator?: boolean; qualities?: Array<"480p" | "720p" | "1080p">; default_quality?: "480p" | "720p" | "1080p"; retail_price?: Record<string, number>;
};
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const safeCreatorFailure = () => "Video belum berhasil diproses oleh KAZAMA AI. Silakan coba kembali beberapa saat lagi. Jika saldo terpotong, pengembalian akan diproses otomatis.";
const rupiah = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value || 0);
const MODEL_GUIDES: Record<string,string> = {
  wan3_ref_720p_30s: "Isi prompt dan tambahkan minimal satu referensi: foto dan/atau video gerakan. Durasi hasil ditambah total durasi video referensi maksimal 30 detik.",
  kling4_ref_720p_15s: "Isi prompt dan unggah 1–10 foto. Video referensi opsional, maksimal 5 video. Untuk menunjuk file di prompt gunakan @Image1, @Video1, dan seterusnya.",
  happywan_ref_720p_30s: "Isi prompt dan unggah 1–50 foto referensi.",
  happywan_ref_480p_30s: "Isi prompt dan unggah 1–50 foto referensi.",
  happywan_ref_720p_45s: "Isi prompt dan unggah 1–50 foto referensi.",
  happywan_ref_480p_45s: "Isi prompt dan unggah 1–50 foto referensi.",
  happywan_480p_25s: "Isi prompt dan unggah 1–10 foto. Pilih rasio video yang tersedia.",
  sd26_720p_30s: "Pilih Teks ke Video, Foto ke Video, atau Referensi ke Video. Isi prompt; dua mode terakhir memerlukan 1–10 foto.",
  kling_30_std: "Unggah tepat 1 foto karakter dan 1 video gerakan. Video gerakan maksimal 30 detik. Prompt tidak diperlukan.",
  upscale_video: "Unggah 1 video sumber maksimal 30 detik. Skala peningkatan ditentukan otomatis oleh sistem. Pilih FPS 30 atau 60."
};

export default function CustomerVideoGeneratorPage() {
  const router = useRouter();
  const [models,setModels]=useState<Model[]>([]);
  const [creatorPrices,setCreatorPrices]=useState<Record<string,number>>({});
  const creatorRequestKey=useRef("");
  const [modelId,setModelId]=useState("");
  const [prompt,setPrompt]=useState("");
  const [images,setImages]=useState<File[]>([]);
  const [videos,setVideos]=useState<File[]>([]);
  const [audios,setAudios]=useState<File[]>([]);
  const [filePreviews,setFilePreviews]=useState<{images:string[];videos:string[];audios:string[]}>({images:[],videos:[],audios:[]});
  const [mode,setMode]=useState("t2v");
  const [ratio,setRatio]=useState("9:16");
  const [fps,setFps]=useState("60");
  const [outputDuration,setOutputDuration]=useState("30");
  const [creatorQuality,setCreatorQuality]=useState<"480p"|"720p"|"1080p">("720p");
  const [busy,setBusy]=useState(false);
  const [authLoading,setAuthLoading]=useState(true);
  const [status,setStatus]=useState("");
  const [progress,setProgress]=useState(0);
  const [resultUrl,setResultUrl]=useState("");
  const [error,setError]=useState("");

  useEffect(()=>{
    let active=true;
    (async()=>{
      try {
        const supabase=createSupabaseBrowserClient();
        const [auth]=await Promise.all([supabase.auth.getUser(),loadModels(active)]);
        if(!active)return;
        if(!auth.data.user){router.replace("/login?next=/studio/generator");return;}
      } catch(reason) {
        if(active)setError(reason instanceof Error?reason.message:"Studio belum dapat dibuka. Silakan coba kembali.");
      } finally {if(active)setAuthLoading(false);}
    })();
    return ()=>{active=false;};
  },[router]);

  async function loadModels(active=true) {
    const response=await fetch("/api/studio/models",{cache:"no-store"});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.ok)throw new Error("Daftar model belum berhasil dimuat. Silakan muat ulang.");
    const [visibilityResponse,priceResponse,nameResponse]=await Promise.all([
      fetch("/api/model-visibility",{cache:"no-store"}).catch(()=>null),
      fetch("/api/model-pricing",{cache:"no-store"}).catch(()=>null),
      fetch("/api/model-display-names",{cache:"no-store"}).catch(()=>null)
    ]);
    if(!visibilityResponse||!priceResponse||!nameResponse||!visibilityResponse.ok||!priceResponse.ok||!nameResponse.ok){
      throw new Error("Pengaturan model sementara tidak tersedia. Daftar model disembunyikan demi keamanan. Silakan coba lagi.");
    }
    const visibility=await visibilityResponse.json().catch(()=>({}));
    const pricing=await priceResponse.json().catch(()=>({}));
    const displayNames=await nameResponse.json().catch(()=>({}));
    if(visibility.ok!==true||pricing.ok!==true||displayNames.ok!==true||!Array.isArray(visibility.disabled)||!pricing.prices||!displayNames.names){
      throw new Error("Pengaturan model belum dapat diverifikasi. Daftar model disembunyikan demi keamanan. Silakan coba lagi.");
    }
    const disabled=new Set<string>(visibility.disabled);
    if(active){setCreatorPrices(pricing.prices);setError("");}
    if(active){
      const visible=(payload.models||[]).filter((item:Model)=>!disabled.has(item.id)).map((item:Model)=>({
        ...item,
        name:String(displayNames.names?.[item.id]||item.name).replace(/\s+\d{3,4}p\b/ig,"").trim()
      }));
      const added:Model[]=CREATOR_MODELS.filter(item=>!disabled.has("creator:"+item.id)).map(item=>({
        id:item.id,name:String(displayNames.names?.["creator:"+item.id]||(item.id==="seedance26_vip"?"Seedance 2.6":item.id==="seedance25_flash_vip"?"Seedance 2.5 Flash":item.label)),max_images:item.maxImages,max_videos:item.maxVideos,max_audio:item.maxAudios,
        max_prompt_length:item.promptMax,modes:["t2v","i2v","r2v"],duration:item.defaultDuration,price_idr:Math.min(...item.qualities.map(quality=>Number(pricing.prices["creator:"+item.id+":"+quality]??item.retailPrice[quality]??Number.MAX_SAFE_INTEGER))),
        status:"online",min_images:item.minImages||0,aspect_ratios:item.aspectRatios,duration_options:item.durations,
        creator:true,qualities:item.qualities,default_quality:item.defaultQuality,retail_price:item.retailPrice
      }));
      const combined=[...visible,...added];
      const startingPrice=(item:Model)=>item.creator
        ? Math.min(...(item.qualities||Object.keys(item.retail_price||{})).map(quality=>Number(pricing.prices[`creator:${item.id}:${quality}`]??item.retail_price?.[quality]??Number.MAX_SAFE_INTEGER)))
        : Number(item.price_idr||0);
      const ordered=combined.map((item,index)=>({item,index})).sort((a,b)=>startingPrice(a.item)-startingPrice(b.item)||a.index-b.index).map(entry=>entry.item);
      setModels(ordered);
      setModelId(current=>current&&ordered.some((item:Model)=>item.id===current)?current:(ordered[0]?.id||""));
    }
  }
  useEffect(()=>{
    let active=true;
    const syncSettings=()=>{
      if(!active||document.visibilityState!=="visible")return;
      void loadModels(active).catch(()=>{
        if(active){setModels([]);setCreatorPrices({});setError("Pengaturan model belum dapat diverifikasi. Daftar model disembunyikan demi keamanan.");}
      });
    };
    const timer=window.setInterval(syncSettings,30000);
    document.addEventListener("visibilitychange",syncSettings);
    return ()=>{active=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",syncSettings);};
  },[]);
  useEffect(()=>{
    const next={images:images.map(file=>URL.createObjectURL(file)),videos:videos.map(file=>URL.createObjectURL(file)),audios:audios.map(file=>URL.createObjectURL(file))};
    setFilePreviews(next);
    return ()=>{[...next.images,...next.videos,...next.audios].forEach(url=>URL.revokeObjectURL(url));};
  },[images,videos,audios]);

  const selected=useMemo(()=>models.find(item=>item.id===modelId)||null,[models,modelId]);
  const guide=selected?(selected.creator?"Isi prompt dan pilih kualitas serta durasi. Tambahkan media referensi bila diperlukan.":MODEL_GUIDES[selected.id]||"Isi input sesuai petunjuk model yang dipilih."):"";
  const creatorModel=selected?.creator?getCreatorModel(selected.id):null;
  const displayedPrice=creatorModel?Number(creatorPrices["creator:"+creatorModel.id+":"+creatorQuality]??creatorModel.retailPrice[creatorQuality]??0):Number(selected?.price_idr||0);
  function resetForm(){
    setImages([]);setVideos([]);setAudios([]);setPrompt("");setResultUrl("");setError("");setProgress(0);setStatus("");
    setMode("t2v");setRatio("9:16");setFps("60");setOutputDuration("30");
  }
  async function upload(file:File,creator=false,modelId=""){
    const form=new FormData();form.append("file",file);form.append("model_id",modelId);
    let response:Response;
    try { response=await fetch("/api/studio/upload",{method:"POST",body:form}); }
    catch { throw new Error(creator?"Koneksi terputus saat mengunggah file referensi. Periksa internet lalu unggah kembali.":"File referensi gagal diunggah. Periksa koneksi lalu coba kembali."); }
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.ok||!payload.url)throw new Error(payload.error||"File referensi gagal diunggah. Periksa file, lalu coba kembali.");
    return String(payload.url);
  }
  async function getVideoDuration(file:File):Promise<number>{
    return await new Promise((resolve,reject)=>{
      const video=document.createElement("video"),objectUrl=URL.createObjectURL(file);
      const cleanup=()=>URL.revokeObjectURL(objectUrl);
      video.preload="metadata";
      video.onloadedmetadata=()=>{const seconds=Number(video.duration);cleanup();if(Number.isFinite(seconds)&&seconds>0)resolve(Math.ceil(seconds));else reject(new Error("Durasi video tidak dapat dibaca."));};
      video.onerror=()=>{cleanup();reject(new Error("Video referensi tidak dapat dibaca."));};
      video.src=objectUrl;
    });
  }
  async function getAudioDuration(file:File):Promise<number>{
    return await new Promise((resolve,reject)=>{
      const audio=document.createElement("audio"),objectUrl=URL.createObjectURL(file);
      const cleanup=()=>URL.revokeObjectURL(objectUrl);
      audio.preload="metadata";
      audio.onloadedmetadata=()=>{const seconds=Number(audio.duration);cleanup();if(Number.isFinite(seconds)&&seconds>0)resolve(Math.ceil(seconds));else reject(new Error("Durasi audio tidak dapat dibaca."));};
      audio.onerror=()=>{cleanup();reject(new Error("Audio referensi tidak dapat dibaca."));};
      audio.src=objectUrl;
    });
  }
  async function generate(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!selected||busy)return;
    const isCreator=selected.creator===true;
    setError("");setResultUrl("");setProgress(0);
    if(isCreator){setBusy(true);setStatus("Memeriksa input...");}
    const fail=(message:string)=>{setError(message);setStatus("");if(isCreator)setBusy(false);};
    const id=selected.id,imageMax=Number(selected.max_images||0),videoMax=Number(selected.max_videos||0),audioMax=Number(selected.max_audio||0);
    if(prompt.length>selected.max_prompt_length){return fail("Prompt melebihi batas karakter model yang dipilih.");}
    if((isCreator||selected.required_inputs?.includes("prompt"))&&!prompt.trim()){return fail("Silakan isi prompt terlebih dahulu.");}
    if(isCreator&&(!creatorModel||!creatorModel.durations.includes(Number(outputDuration))||!creatorModel.qualities.includes(creatorQuality))){return fail("Pilihan kualitas atau durasi belum sesuai.");}
    if(["wan3_ref_720p_30s","kling4_ref_720p_15s"].includes(id)&&prompt.trim().length<3){return fail("Prompt harus berisi minimal 3 karakter.");}
    if(images.length>imageMax||videos.length>videoMax||audios.length>audioMax){return fail("Jumlah file referensi melebihi batas model yang dipilih.");}
    if(id==="wan3_ref_720p_30s"&&images.length+videos.length<1){return fail("Tambahkan minimal satu foto atau video referensi.");}
    const minimumImages=id==="sd26_720p_30s"&&mode==="t2v"?0:Number(selected.min_images||0);
    const minimumVideos=Number(selected.min_videos||0);
    if(images.length<minimumImages){return fail("Model yang dipilih memerlukan minimal "+minimumImages+" foto referensi.");}
    if(videos.length<minimumVideos){return fail("Model yang dipilih memerlukan minimal "+minimumVideos+" video.");}
    if(id==="kling_30_std"&&(images.length!==1||videos.length!==1)){return fail("Motion Control memerlukan tepat 1 foto karakter dan 1 video gerakan.");}
    if(id==="upscale_video"&&videos.length!==1){return fail("Tambahkan satu video yang ingin ditingkatkan.");}
    if(id==="sd26_720p_30s"&&(!["t2v","i2v","r2v"].includes(mode)||(mode==="t2v"&&images.length>0)||(mode!=="t2v"&&(images.length<1||images.length>10)))){return fail("Jumlah foto tidak sesuai dengan mode yang dipilih.");}
    if(id==="happywan_480p_25s"&&!["9:16","16:9"].includes(ratio)){return fail("Pilih format video yang tersedia.");}
    let totalVideoDuration=0,videoReferenceDurations:number[]=[],audioReferenceDurations:number[]=[];
    try{
      if(videos.length){videoReferenceDurations=await Promise.all(videos.map(getVideoDuration));totalVideoDuration=videoReferenceDurations.reduce((sum,value)=>sum+value,0);}
      if(audios.length){audioReferenceDurations=await Promise.all(audios.map(getAudioDuration));}
    }catch(reason){return fail(reason instanceof Error?reason.message:"Durasi file referensi tidak dapat dibaca.");}
    if(["kling_30_std","upscale_video"].includes(id)&&totalVideoDuration>30){return fail("Durasi video sumber maksimal 30 detik.");}
    if(isCreator&&creatorModel?.maxVideoReferenceSecondsPerFile&&videoReferenceDurations.some(value=>value>creatorModel.maxVideoReferenceSecondsPerFile!)){return fail("Setiap video referensi maksimal "+creatorModel.maxVideoReferenceSecondsPerFile+" detik untuk model ini.");}
    if(isCreator&&creatorModel?.maxAudioReferenceSecondsPerFile&&audioReferenceDurations.some(value=>value>creatorModel.maxAudioReferenceSecondsPerFile!)){return fail("Setiap audio referensi maksimal "+creatorModel.maxAudioReferenceSecondsPerFile+" detik untuk model ini.");}
    if(isCreator&&!creatorModel?.maxVideoReferenceSecondsPerFile&&creatorModel?.maxVideoReferenceSeconds&&totalVideoDuration>creatorModel.maxVideoReferenceSeconds){return fail("Total durasi video referensi maksimal "+creatorModel.maxVideoReferenceSeconds+" detik untuk model ini.");}
    if(id==="wan3_ref_720p_30s"&&Number(outputDuration)+totalVideoDuration>30){return fail("Durasi hasil dan total durasi video referensi maksimal 30 detik.");}
    if(id==="wan3_ref_720p_30s"&&![5,10,15,20,25,30].includes(Number(outputDuration))){return fail("Pilih durasi hasil yang tersedia.");}
    if(id==="upscale_video"&&!(selected.fps_options||[30,60]).includes(Number(fps))){return fail("Pilih FPS yang tersedia.");}
    if(!isCreator)setBusy(true);
    setStatus("Mengunggah file referensi...");
    try{
      const [imageUrls,videoUrls,audioUrls]=await Promise.all([Promise.all(images.map(file=>upload(file,isCreator,id))),Promise.all(videos.map(file=>upload(file,isCreator,id))),Promise.all(audios.map(file=>upload(file,isCreator,id)))]);
      if(isCreator){
        setStatus("Memulai pembuatan video...");
        const requestKey=creatorRequestKey.current||crypto.randomUUID();
        creatorRequestKey.current=requestKey;
        let response:Response;
        try { response=await fetch("/api/studio/generate",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":requestKey},body:JSON.stringify({model:id,prompt,duration:Number(outputDuration),resolution:creatorQuality,aspect_ratio:ratio,expected_price_idr:displayedPrice,images:imageUrls,videos:videoUrls,audios:audioUrls,video_reference_durations:videoReferenceDurations,audio_reference_durations:audioReferenceDurations})}); }
        catch { throw new Error("Koneksi terputus saat mengirim permintaan. Status pembuatan video belum dapat dipastikan. Periksa menu Riwayat sebelum mencoba lagi agar tidak membuat permintaan ganda."); }
        const payload=await response.json().catch(()=>({}));
        if(!response.ok||!payload.ok){if(response.status<500)creatorRequestKey.current="";if(response.status===409)await loadModels(true);throw new Error(payload.error||"Video belum dapat dimulai.");}
        setStatus(payload.status==="submission_unknown"?"Pengiriman sedang diverifikasi. Jangan mengirim generate ulang; status akan diperbarui otomatis.":"Video sedang diproses. Mohon tunggu...");
        let pendingConfirmation=payload.status==="submission_unknown";
        for(let attempt=0;attempt<120;attempt++){
          await delay(30000);
          let poll:Response;
          try { poll=await fetch("/api/studio/generate?id="+encodeURIComponent(String(payload.job_id)),{cache:"no-store"}); }
          catch { setStatus("Koneksi sedang tidak stabil. Status video akan diperiksa kembali..."); continue; }
          const state=await poll.json().catch(()=>({}));
          if(!poll.ok||!state.ok)continue;
          const job=state.job||{},value=Number(job.progress);
          const uncertain=job.status==="submission_unknown";
          pendingConfirmation=uncertain;
          const next=job.status==="succeeded"&&job.url?100:uncertain?progress:Math.max(progress,Math.min(99,Number.isFinite(value)?value:10));
          setProgress(next);
          setStatus(uncertain?(job.status_message||"Pengiriman sedang diverifikasi. Jangan mengirim generate ulang; status akan diperbarui otomatis."):next>=99?"Menyiapkan hasil video...":"Video sedang diproses...");
          if(job.status==="succeeded"&&job.url){creatorRequestKey.current="";setProgress(100);setResultUrl(String(job.url));setStatus("Video berhasil dibuat dan siap diputar.");return;}
          if(job.status==="failed"){creatorRequestKey.current="";throw new Error(job.error||"Video belum berhasil dibuat.");}
        }
        if(pendingConfirmation){setStatus("Pengiriman masih diverifikasi. Jangan mengirim generate ulang; periksa menu Riwayat untuk pembaruan.");return;}
        setProgress(99);setStatus("Proses masih berjalan. Periksa kembali melalui menu Riwayat.");
        return;
      }
      setStatus("Mengirim permintaan pembuatan video...");
      const response=await fetch("/api/studio/generate",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({
        model:id,prompt,images:imageUrls,videos:videoUrls,audio_url:audioUrls[0]||"",mode,
        aspect_ratio:ratio,fps:Number(fps),duration:(selected.duration_options||[]).length?Number(outputDuration):selected.duration,total_video_duration:totalVideoDuration,expected_price_idr:displayedPrice
      })});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok||!payload.ok){if(response.status===409)await loadModels(true);throw new Error(payload.error||"Video belum dapat dimulai.");}
      setStatus("Video sedang dibuat. Mohon tunggu...");
      for(let attempt=0;attempt<180;attempt++){
        await delay(5000);
        const poll=await fetch("/api/studio/generate?id="+encodeURIComponent(String(payload.job_id)),{cache:"no-store"});
        const state=await poll.json().catch(()=>({}));
        if(!poll.ok||!state.ok)continue;
        const job=state.job||{},value=Number(job.progress);
        const next=(job.status==="completed"||job.status==="succeeded")&&job.url?100:Math.max(progress,Math.min(99,Number.isFinite(value)?value:10));
        setProgress(next);
        setStatus(next>=99?"Menyiapkan hasil video KAZAMA AI...":"Video sedang diproses...");
        if((job.status==="completed"||job.status==="succeeded")&&job.url){setProgress(100);setResultUrl(job.url);setStatus("Video berhasil dibuat dan siap diputar.");return;}
        if(job.status==="failed")throw new Error(job.error||"Video gagal dibuat. Pengembalian saldo diproses otomatis jika biaya telah terpotong.");
      }
      setProgress(99);setStatus("Masih diproses, mohon tunggu. Buka Riwayat untuk melihat pembaruan terbaru.");
    }catch(reason){setError(isCreator?safeCreatorFailure():"Video belum berhasil diproses.");setStatus("");}
    finally{setBusy(false);}
  }

  if(authLoading)return <main className="shell"><section className="panel" style={{maxWidth:620,margin:"48px auto",textAlign:"center"}}><p className="notice">Memeriksa akun dan menyiapkan Studio...</p></section></main>;
  return <main className="shell customer-page">
    <section className="customer-page-heading"><div className="eyebrow">STUDIO KREATIF KAZAMA AI</div><h1>Video Generator</h1><p className="notice">Pilih model, ikuti petunjuk input, lalu periksa harga sebelum memulai.</p></section>
    {error&&<p className="notice" role="alert">{error}</p>}
    <form className="panel" onSubmit={generate}>
      <label>Pilih model video
        <select value={modelId} onChange={event=>{const next=getCreatorModel(event.target.value);setModelId(event.target.value);resetForm();if(next){setCreatorQuality(next.defaultQuality);setOutputDuration(String(next.defaultDuration));setRatio(next.defaultAspect);}}} disabled={busy||models.length===0}>
          {models.map(item=><option key={item.id} value={item.id} disabled={item.status==="offline"}>{item.name} — {item.creator?"mulai "+rupiah(item.price_idr):rupiah(item.price_idr)}{item.status==="offline"?" · Tidak tersedia":""}</option>)}
        </select>
      </label>
      {selected&&<>
        {selected.creator&&creatorModel&&<div className="form-grid">
          <label>Kualitas
            <select value={creatorQuality} onChange={event=>setCreatorQuality(event.target.value as typeof creatorQuality)} disabled={busy}>
              {creatorModel.qualities.map(value=><option key={value} value={value}>{qualityLabel(value)}</option>)}
            </select>
          </label>
          <label>Durasi
            <select value={outputDuration} onChange={event=>setOutputDuration(event.target.value)} disabled={busy}>
              {creatorModel.durations.map(value=><option key={value} value={value}>{value} detik</option>)}
            </select>
          </label>
        </div>}
        <p className="notice">{"Harga: "}<strong>{rupiah(displayedPrice)}</strong> · Durasi hasil: {selected.creator?outputDuration:selected.duration} detik</p>
        <p className="notice">{guide}</p>
      </>}
      {selected&&selected.id==="sd26_720p_30s"&&<label>Mode
        <select value={mode} onChange={event=>{setMode(event.target.value);if(event.target.value==="t2v")setImages([]);}}>
          <option value="t2v">Teks ke Video</option><option value="i2v">Foto ke Video</option><option value="r2v">Referensi ke Video</option>
        </select>
      </label>}
      {selected&&selected.id==="wan3_ref_720p_30s"&&<label>Durasi video hasil
        <select value={outputDuration} onChange={event=>setOutputDuration(event.target.value)}>{[5,10,15,20,25,30].map(value=><option key={value} value={value}>{value} detik</option>)}</select>
      </label>}
      {selected&&Array.isArray(selected.aspect_ratios)&&selected.aspect_ratios.length>0&&<label>Rasio video
        <select value={selected.aspect_ratios.includes(ratio)?ratio:selected.aspect_ratios[0]} onChange={event=>setRatio(event.target.value)}>{selected.aspect_ratios.map(value=><option key={value} value={value}>{value}</option>)}</select>
      </label>}
      {selected&&selected.id==="upscale_video"&&<label>FPS video hasil
        <select value={fps} onChange={event=>setFps(event.target.value)}><option value="60">60 FPS</option><option value="30">30 FPS</option></select>
      </label>}
      {selected&&selected.max_prompt_length>0&&<label>Prompt {selected.required_inputs?.includes("prompt")||selected.creator?"":"(opsional)"}
        <textarea rows={5} value={prompt} onChange={event=>setPrompt(event.target.value)} maxLength={selected.max_prompt_length} placeholder="Ceritakan video yang ingin dibuat: subjek, suasana, gerakan, dan gaya visual."/>
        <span className="notice">{prompt.length.toLocaleString("id-ID")} / {selected.max_prompt_length.toLocaleString("id-ID")} karakter</span>
        {selected.id==="kling4_ref_720p_15s"&&<span className="notice">Gunakan @Image1, @Image2, @Video1, dan seterusnya untuk menunjuk file referensi.</span>}
      </label>}
      {selected&&selected.max_images>0&&!(selected.id==="sd26_720p_30s"&&mode==="t2v")&&<section className="customer-upload-group">
        <div className="customer-upload-title">{selected.id==="kling_30_std"?"Foto karakter (tepat 1)":selected.id==="wan3_ref_720p_30s"?"Foto referensi (opsional, maksimal 9)":selected.id==="happywan_480p_25s"?"Foto referensi (1–10)":selected.id==="kling4_ref_720p_15s"?"Foto referensi (1–10)":"Foto referensi (1–"+selected.max_images+")"}</div>
        <div className="customer-upload-grid">
          {images.map((file,index)=><div key={file.name+file.size+index} className="customer-upload-item">
            <img className="customer-upload-thumb" src={filePreviews.images[index]} alt={file.name}/>
            <button type="button" className="customer-upload-remove" aria-label={"Hapus "+file.name} disabled={busy} onClick={()=>setImages(current=>current.filter((_,i)=>i!==index))}>×</button>
            <span className="customer-upload-filename">{file.name}</span>
          </div>)}
          {images.length<selected.max_images&&<label className="customer-upload-add" htmlFor="generator-image-upload"><span className="customer-upload-plus">+</span><span>Tambah Foto</span></label>}
        </div>
        <input id="generator-image-upload" className="customer-upload-native" type="file" accept="image/jpeg,image/png,image/webp" multiple={selected.max_images>1} disabled={busy||images.length>=selected.max_images} onChange={event=>{const incoming=Array.from(event.target.files||[]);setImages(current=>[...current,...incoming].slice(0,selected.max_images));event.currentTarget.value="";}}/>
        <span className="notice">{images.length} / {selected.max_images} foto dipilih</span>
      </section>}
      {selected&&selected.max_videos>0&&<section className="customer-upload-group">
        <div className="customer-upload-title">{selected.id==="kling_30_std"?"Video gerakan (tepat 1)":selected.id==="upscale_video"?"Video sumber (wajib 1)":"Video referensi (maksimal "+selected.max_videos+")"}</div>
        <div className="customer-upload-grid">
          {videos.map((file,index)=><div key={file.name+file.size+index} className="customer-upload-item customer-upload-video">
            <video className="customer-upload-thumb" src={filePreviews.videos[index]} muted playsInline preload="metadata"/>
            <span className="customer-upload-play" aria-hidden="true">▶</span>
            <button type="button" className="customer-upload-remove" aria-label={"Hapus "+file.name} disabled={busy} onClick={()=>setVideos(current=>current.filter((_,i)=>i!==index))}>×</button>
            <span className="customer-upload-filename">{file.name}</span>
          </div>)}
          {videos.length<selected.max_videos&&<label className="customer-upload-add" htmlFor="generator-video-upload"><span className="customer-upload-plus">+</span><span>Tambah Video</span></label>}
        </div>
        <input id="generator-video-upload" className="customer-upload-native" type="file" accept="video/mp4,video/quicktime,video/webm" multiple={selected.max_videos>1} disabled={busy||videos.length>=selected.max_videos} onChange={event=>{const incoming=Array.from(event.target.files||[]);setVideos(current=>[...current,...incoming].slice(0,selected.max_videos));event.currentTarget.value="";}}/>
        <span className="notice">{videos.length} / {selected.max_videos} video dipilih</span>
      </section>}
      {selected&&selected.max_audio>0&&<section className="customer-upload-group">
        <div className="customer-upload-title">Audio referensi (maksimal {selected.max_audio})</div>
        <div className="customer-upload-grid">
          {audios.map((file,index)=><div key={file.name+file.size+index} className="customer-upload-item customer-upload-audio">
            <div className="customer-upload-audio-icon">♫</div>
            <span className="customer-upload-filename">{file.name}</span>
            <button type="button" className="customer-upload-remove" aria-label={"Hapus "+file.name} disabled={busy} onClick={()=>setAudios(current=>current.filter((_,i)=>i!==index))}>×</button>
          </div>)}
          {audios.length<selected.max_audio&&<label className="customer-upload-add" htmlFor="generator-audio-upload"><span className="customer-upload-plus">+</span><span>Tambah Audio</span></label>}
        </div>
        <input id="generator-audio-upload" className="customer-upload-native" type="file" accept="audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav" multiple={selected.max_audio>1} disabled={busy||audios.length>=selected.max_audio} onChange={event=>{const incoming=Array.from(event.target.files||[]);setAudios(current=>[...current,...incoming].slice(0,selected.max_audio));event.currentTarget.value="";}}/>
        <span className="notice">{audios.length} / {selected.max_audio} audio dipilih</span>
      </section>}
      <div className="actions">
        <button className="button" type="submit" disabled={busy||!selected||selected.status==="offline"}>{busy?"Sedang memproses...":"Buat Video"}</button>
        <button className="button secondary" type="button" disabled={busy||(!images.length&&!videos.length&&!audios.length&&!prompt)} onClick={resetForm}>Kosongkan formulir</button>
      </div>
      {status&&<p className="notice">{status} {busy&&progress>0?progress+"%":""}</p>}
      {busy&&<div style={{height:8,background:"#273449",borderRadius:99,overflow:"hidden"}}><div style={{height:"100%",width:progress+"%",background:"#2879d8",transition:"width .3s"}}/></div>}
      {resultUrl&&<div className="panel"><h2>Video berhasil dibuat</h2><video src={resultUrl} controls playsInline style={{width:"100%",borderRadius:12}}/><p className="notice">Video diputar langsung di KAZAMA AI.</p><a className="button secondary" href={resultUrl} target="_blank" rel="noreferrer" download>Download Video</a></div>}
    </form>
  </main>;
}