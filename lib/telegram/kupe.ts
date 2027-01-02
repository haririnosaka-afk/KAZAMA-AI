import { getCreatorModel } from "@/lib/creator-catalog";
import { createSmlVideoShareToken } from "@/lib/sml-video-share-token";
import { createVideoShareToken } from "@/lib/video-share-token";
import { storeSylnInput } from "@/lib/video-result-storage";
import { issueUniverseUploadToken } from "@/lib/universeai-upload-token";
import { callbackMessageContext, customerSafeTelegramError, dbAdmin, sendSmlTelegramVideo, telegram, telegramFile, telegramProgressBar } from "./core";
import { readFlow, rememberTelegramProgressMessage, saveFlow, telegramAccount, telegramUserId } from "./session";
import { say, sayVideoGenerator } from "./messaging";
import { currentDisplayName, currentSmlPrice, isModelVisible, smlQualityLabel } from "./catalog";

export async function uploadKupeTelegramMedia(telegramId:number,fileId:string,kind:"image"|"video"|"audio",onProgress?:(percent:number,status:string)=>void) {
 const file=await telegramFile(fileId,kind,onProgress);
 onProgress?.(94,"Menyimpan file...");
 if(file.bytes.length>20*1024*1024)throw new Error("Ukuran file Telegram maksimal 20 MB. Untuk file lebih besar, gunakan unggah melalui website.");
 const extByType:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","image/bmp":"bmp","image/x-ms-bmp":"bmp","image/avif":"avif","video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm","audio/mpeg":"mp3","audio/mp4":"m4a","audio/aac":"aac","audio/ogg":"ogg","audio/wav":"wav"};
 const ext=extByType[file.contentType];if(!ext)throw new Error("Format file tidak didukung model.");
 const userId=await telegramUserId(telegramId);
 const fileName=crypto.randomUUID()+"."+ext;
 const bytes=file.bytes.buffer.slice(file.bytes.byteOffset,file.bytes.byteOffset+file.bytes.byteLength) as ArrayBuffer;
 const saved=await storeSylnInput(userId,"kupe-sml",fileName,bytes,file.contentType);
 const access=issueUniverseUploadToken(userId,saved.path,"kupe-sml");
 return { url:"https://kazamaai.my.id/api/media/input?kind=kupe-sml&key="+encodeURIComponent(saved.path)+"&access="+encodeURIComponent(access), durationSeconds:file.durationSeconds||0 };
}
export async function showKupeModelCard(chatId:number,id:string){
 const m=getCreatorModel(id);if(!m)throw new Error("Model tidak ditemukan.");
 if(!(await isModelVisible("sml:"+id)))throw new Error("Model ini sedang tidak tersedia.");
 const fixedPromo=id==="seedance26_vip"||id==="seedance25_flash_vip";
 const prices=fixedPromo?[]:await Promise.all(Object.entries(m.retailPrice).map(async ([q,value])=>smlQualityLabel(q)+" Rp"+(await currentSmlPrice(id,q,Number(value))).toLocaleString("id-ID")));
 const priceText=fixedPromo?"Harga promo: Rp"+(await currentSmlPrice(id,m.defaultQuality,Number(m.retailPrice[m.defaultQuality]||0))).toLocaleString("id-ID"):"Pilihan kualitas dan harga:\n"+prices.join("\n");
 const displayName=await currentDisplayName("sml:"+id,m.label);
 await sayVideoGenerator(chatId,"KAZAMA AI · DETAIL MODEL\n\n"+displayName+"\n\n"+priceText+"\n\nDurasi: "+m.durations.join(", ")+" detik\nFoto maks.: "+m.maxImages+" · Video maks.: "+m.maxVideos+" · Audio maks.: "+m.maxAudios+"\n\nTekan Mulai untuk menyiapkan referensi dan prompt.",{inline_keyboard:[[{text:"▶ MULAI",callback_data:"kupe_start:"+id}],[{text:"← KEMBALI KE MODEL",callback_data:"open_video"}]]});
}
export async function startKupeFlow(chatId:number,telegramId:number,id:string){
 const m=getCreatorModel(id);if(!m)throw new Error("Model tidak ditemukan.");
 if(!(await isModelVisible("sml:"+id)))throw new Error("Model ini sedang tidak tersedia.");
 const account=await telegramAccount(telegramId);
 const displayName=await currentDisplayName("sml:"+id,m.label);
 const fixedPromo=id==="seedance26_vip"||id==="seedance25_flash_vip";
 const defaultQuality=m.defaultQuality;
 const defaultPrice=fixedPromo?await currentSmlPrice(id,defaultQuality,Number(m.retailPrice[defaultQuality]||0)):0;
 const flow:any={provider:"kupe_sml",step:fixedPromo?"refs":"quality",model_id:id,label:displayName,price:defaultPrice,prompt_max:m.promptMax,duration:m.defaultDuration,quality:fixedPromo?defaultQuality:"",aspect:m.defaultAspect,refs:{images:[],videos:[],audios:[]},video_reference_durations:[],request_idempotency_key:crypto.randomUUID(),last_activity_at:Date.now(),is_admin:account.isAdmin===true};
 await saveFlow(telegramId,chatId,flow);
 if(fixedPromo){await sayVideoGenerator(chatId,"✦ REFERENSI VIDEO\n\n"+displayName+"\nFoto: maksimal "+m.maxImages+"\nVideo: maksimal "+m.maxVideos+"\nAudio: maksimal "+m.maxAudios+"\n\nKirim file referensi jika diperlukan. Kamu juga bisa langsung lanjut tanpa referensi.",{inline_keyboard:[[{text:"Lanjut ke Prompt",callback_data:"kupe_refs_done"}],[{text:"Batalkan",callback_data:"kupe_cancel"}],[{text:"← KEMBALI",callback_data:"open_video"}]]});return;}
 const qualityRows=await Promise.all(m.qualities.map(async q=>[{text:smlQualityLabel(q)+" · Rp"+(await currentSmlPrice(id,q,Number(m.retailPrice[q]||0))).toLocaleString("id-ID"),callback_data:"kupe_quality:"+q}]));
 await sayVideoGenerator(chatId,"PILIH RESOLUSI VIDEO\n\n"+displayName+"\nPilih kualitas sebelum melanjutkan.",{inline_keyboard:[...qualityRows,[{text:"Batalkan",callback_data:"kupe_cancel"}],[{text:"← KEMBALI",callback_data:"open_video"}]]});
}
export async function showKupeConfirmation(chatId:number,telegramId:number,flow:any) {
 const m=getCreatorModel(String(flow.model_id||""));if(!m)throw new Error("Model tidak tersedia.");
 const account=await telegramAccount(telegramId);
 const quality=String(flow.quality||m.defaultQuality);
 const latestPrice=await currentSmlPrice(m.id,quality,Number(m.retailPrice[quality]||0));
 const displayName=await currentDisplayName("sml:"+m.id,m.label);
 const cost=account.isAdmin?0:latestPrice;
 const refs=flow.refs||{};
 const prompt=String(flow.prompt||"");
 const promptInfo=!prompt?"\nPrompt: Belum diisi":flow.prompt_from_file
  ?"\nPrompt dari file: "+String(flow.prompt_file_name||"prompt.txt")+" ("+prompt.length.toLocaleString("id-ID")+" karakter)\n\nISI PROMPT\n"+(prompt.length>1200?prompt.slice(0,1200)+"…":prompt)
  :"\n\nPROMPT\n"+(prompt.length>1200?prompt.slice(0,1200)+"…":prompt);
 const message="KONFIRMASI GENERATE VIDEO\n\nModel: "+displayName+
  "\nDurasi: "+Number(flow.duration||0)+" detik\nRasio: "+String(flow.aspect||m.defaultAspect)+
  "\nHarga: "+(account.isAdmin?"Gratis untuk admin":"Rp"+cost.toLocaleString("id-ID"))+
  "\nReferensi: "+((refs.images||[]).length+(refs.videos||[]).length+(refs.audios||[]).length)+" file"+
  promptInfo+"\n\nSaldo hanya dipotong setelah menekan Buat Video.";
 await saveFlow(telegramId,chatId,{...flow,label:displayName,price:latestPrice,step:"confirm"});
 await sayVideoGenerator(chatId,message,{inline_keyboard:[
  [{text:"Buat Video",callback_data:"kupe_confirm"}],
  [{text:"Ubah Input",callback_data:"kupe_back_prompt"}],
  [{text:"Batalkan",callback_data:"kupe_cancel"}]
 ]});
}

export async function sendKupeTelegramGenerate(chatId:number,telegramId:number,origin:string,flow:any){
 const m=getCreatorModel(String(flow.model_id||""));if(!m)throw new Error("Model tidak tersedia.");
 const videoReferenceDuration=(Array.isArray(flow.video_reference_durations)?flow.video_reference_durations:[]).reduce((sum:number,value:any)=>sum+(Number(value)||0),0);
 const videoRefs=Array.isArray(flow.refs?.videos)?flow.refs.videos:[];
 const videoDurations=Array.isArray(flow.video_reference_durations)?flow.video_reference_durations.map((value:any)=>Number(value)||0):[];
 if((m.id==="seedance26_flash_vip"||m.maxVideoReferenceSecondsPerFile)&&videoRefs.length>0&&(videoDurations.length!==videoRefs.length||videoDurations.some((value:number)=>value<=0)))throw new Error("Durasi video referensi belum dapat diverifikasi. Hapus lalu kirim ulang sebagai Video Telegram, bukan Dokumen.");
 if(m.maxVideoReferenceSecondsPerFile&&videoDurations.some((value:number)=>value>m.maxVideoReferenceSecondsPerFile!))throw new Error("Setiap video referensi maksimal "+m.maxVideoReferenceSecondsPerFile+" detik untuk model ini.");
 if(!m.maxVideoReferenceSecondsPerFile&&m.maxVideoReferenceSeconds&&videoReferenceDuration>m.maxVideoReferenceSeconds)throw new Error("Total durasi video referensi maksimal "+m.maxVideoReferenceSeconds+" detik untuk model ini.");
 const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const idem=String(flow.request_idempotency_key||crypto.randomUUID());
 const headers={"Content-Type":"application/json","x-kazama-internal-secret":secret,"x-kazama-telegram-user-id":String(telegramId),"Idempotency-Key":idem};
 await sayVideoGenerator(chatId,"Permintaan diterima. KAZAMA sedang menyiapkan pekerjaan video...");
 const payload={model:m.id,prompt:String(flow.prompt||""),duration:Number(flow.duration),resolution:String(flow.quality),aspect_ratio:String(flow.aspect||m.defaultAspect),expected_price_idr:Number(flow.price||0),images:flow.refs?.images||[],videos:flow.refs?.videos||[],audios:flow.refs?.audios||[],video_reference_durations:Array.isArray(flow.video_reference_durations)?flow.video_reference_durations:[],audio_reference_durations:Array.isArray(flow.audio_reference_durations)?flow.audio_reference_durations:[],idempotency_key:idem};
 await saveFlow(telegramId,chatId,{...flow,step:"submitting",request_idempotency_key:idem});
 await sayVideoGenerator(chatId,"Permintaan diterima. KAZAMA sedang mengirim pekerjaan video...");
 const response=await fetch(origin+"/api/creator/generate",{method:"POST",headers,body:JSON.stringify(payload),cache:"no-store",signal:AbortSignal.timeout(55000)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.ok)throw new Error(String(data.error||"Video belum dapat diproses."));
 const jobId=String(data.job_id||"");
 if(!jobId)throw new Error("Status pekerjaan belum dapat dikonfirmasi. Periksa Riwayat sebelum mencoba lagi.");
 await saveFlow(telegramId,chatId,{...flow,step:"generating",job_id:jobId,request_idempotency_key:idem,monitor_started_at:Number(flow.monitor_started_at||Date.now())});
 const progressMessage=await sayVideoGenerator(chatId,"🎬 VIDEO SEDANG DIPROSES\n\n"+String(flow.label||m.label)+"\n1%\n"+telegramProgressBar(1)+"\n\nStatus provider akan diperbarui otomatis.",{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"kupe_check"}],[{text:"Pilih Model",callback_data:"open_video"}]]});
 const progressMessageId=Number(progressMessage?.result?.message_id||callbackMessageContext.getStore()?.messageId||0);
 await saveFlow(telegramId,chatId,{...flow,step:"generating",job_id:jobId,request_idempotency_key:idem,monitor_started_at:Number(flow.monitor_started_at||Date.now()),progress_message_id:progressMessageId,last_progress:1});
 if(progressMessageId)await rememberTelegramProgressMessage(telegramId,jobId,progressMessageId);
}

async function sendKupeResultLink(chatId:number,origin:string,jobId:string,userId:string){
 const db=dbAdmin();
 const {data:job,error}=await db.from("generation_jobs").select("generation_options").eq("id",jobId).eq("user_id",userId).eq("provider","kupe_sml").maybeSingle();
 if(error||!job)throw new Error("Hasil video belum dapat disiapkan.");
 const options=job.generation_options&&typeof job.generation_options==="object"&&!Array.isArray(job.generation_options)?{...job.generation_options}:{};
 if(!options.syln_result_path)throw new Error("Hasil video belum tersimpan di penyimpanan utama.");
 if(options._kazama_telegram_result_link_sent_at)return;
 const token=createSmlVideoShareToken(jobId,userId);
 const base=origin+"/api/studio/result?id="+encodeURIComponent(jobId)+"&access="+encodeURIComponent(token);
 await telegram("sendMessage",{chat_id:chatId,text:"✅ Video kamu sudah selesai dibuat. Link hasil KAZAMA AI tersedia di bawah ini untuk diputar atau diunduh.",reply_markup:{inline_keyboard:[[{text:"▶ PUTAR VIDEO",url:base}],[{text:"⬇ UNDUH VIDEO",url:base+"&download=1"}]]}});
 const next={...options,_kazama_telegram_result_link_sent_at:new Date().toISOString()};
 const {error:updateError}=await db.from("generation_jobs").update({generation_options:next}).eq("id",jobId).eq("user_id",userId).eq("provider","kupe_sml");
 if(updateError)console.warn("[KAZAMA TELEGRAM] result link delivery marker could not be saved");
}
export async function checkKupeTelegramJob(chatId:number,telegramId:number,origin:string){
 const flow=await readFlow(telegramId);
 if(!flow||flow.provider!=="kupe_sml"||!["generating","reconciliation_required"].includes(String(flow.step||""))||!flow.job_id){
  await sayVideoGenerator(chatId,"Belum ada pekerjaan video aktif untuk diperiksa.",{inline_keyboard:[[{text:"Pilih Model",callback_data:"open_video"}]]});return;
 }
 const m=getCreatorModel(String(flow.model_id||""));
 const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const headers={"x-kazama-internal-secret":secret,"x-kazama-telegram-user-id":String(telegramId)};
 for(let attempt=0;attempt<1;attempt++){
  let poll:Response;
  try{poll=await fetch(origin+"/api/creator/generate?id="+encodeURIComponent(String(flow.job_id)),{headers,cache:"no-store",signal:AbortSignal.timeout(20000)});}
  catch{
   await saveFlow(telegramId,chatId,{...flow,step:"reconciliation_required",monitor_stopped_reason:"status_check_unavailable"});
   const progressMessageId=Number(flow.progress_message_id||0);
   if(progressMessageId)await telegram("editMessageText",{chat_id:chatId,message_id:progressMessageId,text:"⚠️ STATUS VIDEO BELUM DAPAT DIPASTIKAN\n\n"+String(m?.label||"Video")+"\nPemeriksaan koneksi terputus. Pemantauan otomatis dihentikan sementara agar status lama tidak terus ditampilkan sebagai progres aktif. Tekan Periksa Status untuk pemeriksaan manual berikutnya. Jangan kirim generate ulang.",reply_markup:{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"kupe_check"}],[{text:"Pilih Model",callback_data:"open_video"}]]}}).catch(()=>{});
   return;
  }
  const state=await poll.json().catch(()=>({}));
  if(!poll.ok||!state.ok){
   await saveFlow(telegramId,chatId,{...flow,step:"reconciliation_required",monitor_stopped_reason:"status_check_unavailable"});
   const progressMessageId=Number(flow.progress_message_id||0);
   if(progressMessageId)await telegram("editMessageText",{chat_id:chatId,message_id:progressMessageId,text:"⚠️ STATUS VIDEO BELUM DAPAT DIPASTIKAN\n\n"+String(m?.label||"Video")+"\nLayanan status belum memberi konfirmasi. Pemantauan otomatis dihentikan sementara. Tekan Periksa Status untuk pemeriksaan manual berikutnya. Jangan kirim generate ulang.",reply_markup:{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"kupe_check"}],[{text:"Pilih Model",callback_data:"open_video"}]]}}).catch(()=>{});
   return;
  }
  const job=state.job||{};
  if(job.status==="failed"){
   await saveFlow(telegramId,chatId,null);
   await sayVideoGenerator(chatId,customerSafeTelegramError(job.error||"Video belum berhasil diproses."),{inline_keyboard:[[{text:"Pilih Model Lagi",callback_data:"open_video"}]]});return;
  }
  if(job.pending_confirmation&&job.service_issue){
   // Stop the automatic monitor chain for an ambiguous submission that needs
   // admin reconciliation. Manual checks remain read-only and can still resolve it.
   if(flow.step!=="reconciliation_required")await saveFlow(telegramId,chatId,{...flow,step:"reconciliation_required",monitor_stopped_reason:"submission_needs_admin_review"});
   const progressMessageId=Number(flow.progress_message_id||0);
   if(progressMessageId)await telegram("editMessageText",{chat_id:chatId,message_id:progressMessageId,text:"⚠️ PERMINTAAN VIDEO PERLU PEMERIKSAAN ADMIN\n\n"+String(m?.label||"Video")+"\n"+String(job.status_message||"Permintaan belum dapat dikonfirmasi. Admin perlu memeriksa statusnya.")+"\n\nJangan mengirim generate ulang. Pemeriksaan otomatis dihentikan agar tidak mengulang permintaan. Tekan Periksa Status untuk mengecek pembaruan.",reply_markup:{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"kupe_check"}],[{text:"Pilih Model",callback_data:"open_video"}]]}}).catch(()=>{});
   return;
  }
  if(job.service_issue){
   await saveFlow(telegramId,chatId,{...flow,step:"reconciliation_required",monitor_stopped_reason:"provider_status_unavailable"});
   const progressMessageId=Number(flow.progress_message_id||0);
   if(progressMessageId)await telegram("editMessageText",{chat_id:chatId,message_id:progressMessageId,text:"⚠️ STATUS VIDEO PERLU DIPERIKSA\n\n"+String(m?.label||"Video")+"\n"+String(job.status_message||"Provider belum memberikan status akhir yang dapat dipastikan.")+"\n\nPemantauan otomatis dihentikan sementara agar tidak terus mengulang status lama. Status belum boleh dianggap gagal tanpa konfirmasi provider. Jangan kirim generate ulang; tekan Periksa Status untuk pemeriksaan manual.",reply_markup:{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"kupe_check"}],[{text:"Pilih Model",callback_data:"open_video"}]]}}).catch(()=>{});
   return;
  }
  if(flow.step==="reconciliation_required"&&!job.pending_confirmation&&["queued","pending","submitted","processing","running"].includes(String(job.status||"").toLowerCase())){
   await saveFlow(telegramId,chatId,{...flow,step:"generating",monitor_started_at:Date.now(),monitor_stopped_reason:null});
  }
  if(job.status==="succeeded"&&job.url){
   const resultUrl=origin+"/api/studio/result?id="+encodeURIComponent(String(flow.job_id));
   const userId=await telegramUserId(telegramId);
   // The result proxy persists the file to Syln before it returns bytes.
   // Only after that succeeds may Telegram receive the file or playback link.
   const {data:deliveryMeta}=await dbAdmin().from("generation_jobs")
    .select("generation_options").eq("id",String(flow.job_id)).eq("user_id",userId).eq("provider","kupe_sml").maybeSingle();
   const deliveryOptions=deliveryMeta?.generation_options&&typeof deliveryMeta.generation_options==="object"?deliveryMeta.generation_options:{};
   let resultLinkDelivered=Boolean(deliveryOptions._kazama_telegram_result_link_sent_at);
   let fileDelivered=Boolean(deliveryOptions._kazama_telegram_video_sent_at);
   if(!fileDelivered){
    try{
     const delivery=await sendSmlTelegramVideo(chatId,resultUrl,"VIDEO SELESAI · "+String(m?.label||"KAZAMA AI")+"\nKAZAMA AI",headers);
     fileDelivered=!delivery?.largeLink;
     if(fileDelivered){
      const nextOptions={...deliveryOptions,_kazama_telegram_video_sent_at:new Date().toISOString()};
      await dbAdmin().from("generation_jobs").update({generation_options:nextOptions}).eq("id",String(flow.job_id)).eq("user_id",userId).eq("provider","kupe_sml");
     }
    }catch(deliveryError){
     console.error("[KAZAMA TELEGRAM] video file delivery failed",{errorName:deliveryError instanceof Error?deliveryError.name:"UnknownError"});
    }
   }
   if(!resultLinkDelivered){
    try{
     await sendKupeResultLink(chatId,origin,String(flow.job_id),userId);
     resultLinkDelivered=true;
    }catch(linkError){
     console.error("[KAZAMA TELEGRAM] KAZAMA result link delivery deferred",{errorName:linkError instanceof Error?linkError.name:"UnknownError"});
    }
   }
   if(resultLinkDelivered){
    await saveFlow(telegramId,chatId,null);
    const completionText=fileDelivered
     ?"VIDEO SELESAI · 100%\nVideo berhasil dikirim. Link putar dan unduh KAZAMA juga sudah dikirim."
     :"VIDEO SELESAI · 100%\nLink putar dan unduh sudah dikirim. File video Telegram belum tersedia; gunakan link tersebut untuk mengambil hasil.";
    await sayVideoGenerator(chatId,completionText,{inline_keyboard:[[{text:"🔁 Buat Lagi",callback_data:"kupe_start:"+String(flow.model_id)}],[{text:"Pilih Model Lain",callback_data:"open_video"}]]});
   }else{
    // Keep the succeeded job in the active flow so the automatic monitor and
    // manual status button can retry delivery without starting a paid render.
    await sayVideoGenerator(chatId,"VIDEO SELESAI · 100%\nRender berhasil. Pengiriman hasil sedang dicoba kembali; jangan mulai render baru. Tekan Periksa Status jika pesan hasil belum muncul.",{inline_keyboard:[[{text:"🔄 Coba Kirim Hasil",callback_data:"kupe_check"}],[{text:"Buka Riwayat",callback_data:"kupe_history"}]]});
   }
   return;
  }
  const pct=Math.max(Number(flow.last_progress||1),Math.max(1,Math.min(99,Number(job.progress)||1)));
  const progressMessageId=Number(flow.progress_message_id||0);
  const progressText="🎬 VIDEO SEDANG DIPROSES\\n\\n"+String(m?.label||"Video")+"\\n"+pct+"%\\n"+telegramProgressBar(pct)+"\\n\\n"+(pct>=99?"Menunggu hasil video atau tautan.":"Status diperbarui otomatis oleh provider.");
  const progressMarkup={inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"kupe_check"}],[{text:"Pilih Model",callback_data:"open_video"}]]};
  if(progressMessageId){
   await telegram("editMessageText",{chat_id:chatId,message_id:progressMessageId,text:progressText,reply_markup:progressMarkup}).catch(()=>{});
  }else{
   const progressMessage=await sayVideoGenerator(chatId,progressText,progressMarkup);
   const nextMessageId=Number(progressMessage?.result?.message_id||callbackMessageContext.getStore()?.messageId||0);
   if(nextMessageId)await saveFlow(telegramId,chatId,{...flow,progress_message_id:nextMessageId,last_progress:pct});
  }
  if(pct!==Number(flow.last_progress||1))await saveFlow(telegramId,chatId,{...flow,last_progress:pct});
  if(attempt<8)await new Promise(resolve=>setTimeout(resolve,10000));
 }
}

export async function showSmlVideoHistory(chatId:number,telegramId:number,origin:string){
 const userId=await telegramUserId(telegramId);
 const {data,error}=await dbAdmin().from("generation_jobs")
  .select("id,provider,model,status,created_at,result_url,result_storage_path,generation_options,duration_seconds")
  .eq("user_id",userId).in("provider",["kupe_sml","posbot","universeai","seedanceoflegends","nexabot","sunnyside-telegram"])
  .order("created_at",{ascending:false}).limit(15);
 if(error)throw new Error("Riwayat video belum dapat dimuat.");
 const jobs=data||[];
 if(!jobs.length){await say(chatId,"Belum ada aktivitas video di akun ini. Hasil generate dari website maupun Telegram akan tercatat di riwayat yang sama.");return;}
 const rows:any[]=[];
 const notes:string[]=[];
 for(const job of jobs){
  const label=String(job.model||"Video KAZAMA AI").slice(0,42);
  const state=String(job.status||"").toLowerCase();
  const options=job.generation_options&&typeof job.generation_options==="object"?job.generation_options:{};
  const provider=String(job.provider||"");
  const sourceUnavailable=options.persistence_terminal===true&&!options.syln_result_path&&!job.result_storage_path;
  const supported=provider==="kupe_sml"||provider==="posbot"||provider==="universeai"||provider==="seedanceoflegends";
  const hasResult=Boolean(job.result_url||job.result_storage_path||options.syln_result_path);
  const createdAt=Date.parse(String(job.created_at||""));
  const staleLegacy=!["kupe_sml","posbot"].includes(provider)&&["queued","submitted","submission_unknown","processing","running","pending"].includes(state)&&Number.isFinite(createdAt)&&Date.now()-createdAt>=24*60*60*1000;
  if(state==="succeeded"&&hasResult&&!sourceUnavailable&&supported){
   const isSml=provider==="kupe_sml";
   const isPosbot=provider==="posbot";
   const token=isSml?createSmlVideoShareToken(String(job.id),userId):createVideoShareToken(String(job.id),userId);
   const route=isSml?"/api/creator/result":isPosbot?"/api/video/result":"/api/studio/result";
   const url=origin+route+"?id="+encodeURIComponent(String(job.id))+"&access="+encodeURIComponent(token);
   rows.push([{text:"▶ "+label,url},{text:"⬇ Unduh",url:url+"&download=1"}]);
   notes.push("✅ "+label+" — selesai");
  }else if(sourceUnavailable){
   notes.push("⚠️ "+label+" — sumber hasil sudah tidak tersedia; pemulihan otomatis dihentikan");
  }else if(staleLegacy||state==="succeeded"&&!supported||state==="succeeded"&&!hasResult){
   notes.push("⚠️ "+label+" — perlu pemeriksaan admin");
  }else if(state==="failed"){
   notes.push("❌ "+label+" — gagal");
  }else{
   notes.push("⏳ "+label+" — sedang diproses");
  }
 }
 await say(chatId,"RIWAYAT VIDEO · WEBSITE + TELEGRAM\n\n"+notes.join("\n")+"\n\nPilih hasil yang tersedia untuk diputar atau diunduh melalui KAZAMA AI.",rows.length?{inline_keyboard:rows}:undefined);
}
