import { getVideoInputSteps } from "@/lib/telegram-video-generator";
import { storeSylnInput } from "@/lib/video-result-storage";
import { issueUniverseUploadToken } from "@/lib/universeai-upload-token";
import { createVideoShareToken } from "@/lib/video-share-token";
import { callbackMessageContext, customerSafeTelegramError, telegram, telegramFile, telegramProgressBar } from "./core";
import { readFlow, rememberTelegramProgressMessage, saveFlow, telegramAccount, telegramUserId } from "./session";
import { sayVideoGenerator } from "./messaging";
import { currentDisplayName, currentPosbotPrice, isModelVisible, POSBOT_MODELS } from "./catalog";

export async function promptPosbotReferences(chatId:number,flow:any) {
 const images=Array.isArray(flow.refs?.images)?flow.refs.images.length:0;
 const videos=Array.isArray(flow.refs?.videos)?flow.refs.videos.length:0;
 const isVideoStep=String(flow.step)==="videos";
 const isWanMixed=flow.model_id==="wan3_ref_720p_30s"&&!isVideoStep;
 const max=isVideoStep?Number(flow.max_videos||0):Number(flow.max_images||0);
 const current=isVideoStep?videos:images;
 const min=isVideoStep?0:(flow.model_id==="wan3_ref_720p_30s"?0:1);
 const label=isVideoStep?"video acuan":"foto referensi";
 const rows:any[]=[];
 const canFinish=isWanMixed?images+videos>=1:current>=min;
 if(canFinish)rows.push([{text:"✅ SELESAI KIRIM",callback_data:"pb_refs_done"}]);
 if(isVideoStep&&current===0)rows.push([{text:"Lewati Video",callback_data:"pb_skip_videos"}]);
 if(images+videos>0)rows.push([{text:"↩️ HAPUS TERAKHIR",callback_data:"pb_remove_last"}]);
 rows.push([{text:"Ulangi dari Awal",callback_data:"pb_restart"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]);
 const detail=isWanMixed?"Foto: "+images+"/"+Number(flow.max_images||0)+"\\nVideo: "+videos+"/"+Number(flow.max_videos||0)+"\\nMinimal satu file foto atau video.":
  (isVideoStep?"Video: "+videos+"/"+max:"Foto: "+images+"/"+max);
 await sayVideoGenerator(chatId,"✦ FILE REFERENSI\n"+String(flow.label||"Model video")+"\\n\\n"+(isVideoStep?"🎞 VIDEO ACUAN":"🖼 FOTO REFERENSI")+
  "\\n"+detail+"\\n\\nKirim "+label+". Maksimal 20 MB per file."+(isWanMixed?" Total durasi video referensi harus menyisakan minimal 5 detik untuk hasil.":"")+
  "\\nTekan Selesai Kirim setelah semua file masuk.",{inline_keyboard:rows});
}
export async function showPosbotPrompt(chatId:number,flow:any) {
 const rows:any[]=[];
 if(flow.model_id==="kling4_ref_720p_15s")rows.push([{text:"📋 Daftar Rujukan",callback_data:"pb_refs_list"}]);
 rows.push([{text:"💡 Contoh Prompt",callback_data:"pb_prompt_example"}]);
 rows.push([{text:"⬅️ Kembali",callback_data:"pb_back"},{text:"✖️ Batalkan",callback_data:"pb_cancel"}]);
 const warning=flow.model_id==="sd26_720p_30s"?"⚠️ Catatan: foto wajah orang asli bisa ditolak pemeriksaan keamanan.\n\n":"";
 const guidance=flow.model_id==="kling4_ref_720p_15s"?"Gunakan @Image1, @Image2, dan @Video1 untuk menunjuk file referensi.":flow.model_id==="wan3_ref_720p_30s"?"Gunakan @Image1 atau @Video1 untuk menunjuk referensi. Total durasi hasil dan video acuan maksimal 30 detik.":"Jelaskan subjek, gerakan, suasana, dan gerakan kamera yang diinginkan.";
 const max=Number(flow.prompt_max||0).toLocaleString("id-ID");
 await sayVideoGenerator(chatId,"✍️ TULIS PROMPT VIDEO\n\n"+warning+guidance+"\n\nKirim prompt sebagai pesan teks.\nBatas: "+max+" karakter.",{inline_keyboard:rows});
}
export async function showPosbotModelCard(chatId:number,modelId:string) {
 const model=POSBOT_MODELS.find(x=>x.id===modelId); if(!model) throw new Error("Model tidak ditemukan.");
 const needs=model.id==="kling_30_std"?"Siapkan 1 foto karakter dan 1 video gerakan (maksimal 30 detik). Prompt tidak diperlukan.":
 model.id==="upscale_video"?"Siapkan 1 video berdurasi maksimal 30 detik. Skala peningkatan dipilih otomatis. Pilih 60 FPS atau 30 FPS.":
 model.id==="happywan_480p_25s"?"Siapkan 1–10 foto referensi dan prompt gerakan. Durasi video 25 detik; rasio 9:16 atau 16:9.":
 model.id==="kling4_ref_720p_15s"?"Siapkan 1–10 foto, opsional hingga 5 video referensi, prompt, dan pilih rasio 9:16 atau 16:9. Gunakan @Image1, @Video1, dan seterusnya untuk merujuk file.":
 model.id==="wan3_ref_720p_30s"?"Siapkan 1–9 foto dan/atau 1–5 video gerakan (minimal 1 file), prompt, dan pilih rasio 9:16 atau 16:9. Total durasi video hasil dan seluruh video referensi maksimal 30 detik.":
 model.id==="sd26_720p_30s"?"Pilih Teks ke Video, Foto ke Video, atau Referensi ke Video. Mode foto dan referensi memerlukan 1–10 foto. Pilih rasio 9:16 atau 16:9. Foto wajah orang asli dapat ditolak oleh pemeriksaan keamanan.":
 "Siapkan 1–50 foto referensi dan prompt. Format video mengikuti media referensi.";
 const minImages=model.id==="wan3_ref_720p_30s"?0:(model.max>0?1:0);
 const minVideos=["kling4_ref_720p_15s","wan3_ref_720p_30s"].includes(model.id)?0:(model.maxVideos>0?1:0);
 const inputs=[model.id==="sd26_720p_30s"?"Foto: 1–10 file untuk mode gambar/referensi":"",model.id!=="sd26_720p_30s"&&model.max>0?"Foto: "+minImages+"–"+model.max+" file":"",model.maxVideos>0?"Video: "+minVideos+"–"+model.maxVideos+" file":"",model.promptRequired?"Prompt: wajib diisi":model.prompt>0?"Prompt: opsional":"Prompt: tidak diperlukan","Ukuran maksimal setiap file: 20 MB",model.id==="sd26_720p_30s"?"Audio: sudah termasuk dalam hasil video":""].filter(Boolean).join("\n");
 const currentPrice=await currentPosbotPrice(model.id,model.price);
 const displayName=await currentDisplayName(model.id,model.name);
 await sayVideoGenerator(chatId,"KAZAMA AI · DETAIL MODEL\n\n"+displayName+"\nHarga: Rp"+currentPrice.toLocaleString("id-ID")+(model.id==="kling_30_std"?"\nDurasi video gerakan maksimal 30 detik":model.id==="upscale_video"?"\nDurasi video sumber maksimal 30 detik":"\nDurasi: "+model.duration+" detik")+"\n\nYANG PERLU DISIAPKAN\n"+inputs+"\n\nPANDUAN\n"+needs+"\n\nTekan Mulai jika semua bahan sudah siap.",{inline_keyboard:[[{text:"▶ MULAI",callback_data:"pb_start:"+model.id}],[{text:"← KEMBALI KE MODEL",callback_data:"open_video"}]]});
}
export async function startPosbotFlow(chatId:number,telegramId:number,origin:string,modelId:string) {
 const model=POSBOT_MODELS.find(x=>x.id===modelId); if(!model) throw new Error("Model tidak ditemukan.");
 if (!(await isModelVisible(model.id))) throw new Error("Model ini sedang tidak tersedia. Muat ulang daftar model.");
 const account=await telegramAccount(telegramId);
 const currentPrice=await currentPosbotPrice(model.id,model.price);
 const price=account.isAdmin?0:currentPrice;
 const displayName=await currentDisplayName(model.id,model.name);
 const id=model.id;
 const steps=getVideoInputSteps(id);
 const step=id==="sd26_720p_30s"?"mode":id==="kling_30_std"?"motion_image":id==="upscale_video"?"upscale_video":"refs";
 const flow:any={provider:"posbot",step,workflow_steps:steps,model_id:id,label:displayName,credits:currentPrice,prompt_max:model.prompt,max_images:model.max,max_videos:model.maxVideos,max_audio:model.maxAudio,refs:{images:[],videos:[],audios:[]},duration:model.duration,supports_aspect:Array.isArray((model as any).aspect_ratios)&&(model as any).aspect_ratios.length>0,ratio:"9:16",mode:"r2v",fps:60,video_durations:[],request_idempotency_key:crypto.randomUUID(),last_activity_at:Date.now()};
 await saveFlow(telegramId,chatId,flow);
 if(id==="sd26_720p_30s"){await sayVideoGenerator(chatId,"✦ PILIH CARA MEMBUAT VIDEO\n━━━━━━━━━━━━━━━━━━\n"+model.name+"\n\nPilih cara pembuatan video:",{inline_keyboard:[[{text:"✍️ TEKS → VIDEO",callback_data:"pb_mode:t2v"}],[{text:"🖼 FOTO → VIDEO",callback_data:"pb_mode:i2v"}],[{text:"🎞 REFERENSI VIDEO",callback_data:"pb_mode:r2v"}],[{text:"✕ BATAL",callback_data:"pb_cancel"}],[{text:"← KEMBALI",callback_data:"pb_back"}]]});return;}
 if(id==="kling_30_std"){await sayVideoGenerator(chatId,"✦ LANGKAH 1 · FOTO KARAKTER\n━━━━━━━━━━━━━━━━━━\n🖼 Kirim 1 foto karakter yang ingin dianimasikan.",{inline_keyboard:[[{text:"✕ BATAL",callback_data:"pb_cancel"}],[{text:"← KEMBALI",callback_data:"pb_back"}]]});return;}
 if(id==="upscale_video"){await sayVideoGenerator(chatId,"✦ LANGKAH 1 · VIDEO SUMBER\n━━━━━━━━━━━━━━━━━━\n🎞 Kirim 1 video yang ingin ditingkatkan kualitas tampilannya. Maksimal 30 detik.",{inline_keyboard:[[{text:"✕ BATAL",callback_data:"pb_cancel"}],[{text:"← KEMBALI",callback_data:"pb_back"}]]});return;}
 if(id==="happywan_480p_25s"){await promptPosbotReferences(chatId,flow);return;}
 await promptPosbotReferences(chatId,flow);
}
export async function uploadPosbotTelegramMedia(telegramId:number,fileId:string,kind:"image"|"video"|"audio",onProgress?:(percent:number,status:string)=>void) {
 const file=await telegramFile(fileId,kind,onProgress);
 onProgress?.(94,"Menyimpan file...");
 if(file.bytes.length>20*1024*1024) throw new Error("Ukuran referensi maksimal 20 MB.");
 const extByType:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","image/bmp":"bmp","image/x-ms-bmp":"bmp","image/avif":"avif","video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm","audio/mpeg":"mp3","audio/mp4":"m4a","audio/aac":"aac","audio/ogg":"ogg","audio/wav":"wav","audio/flac":"flac"};
 const ext=extByType[file.contentType]||(kind==="image"?"jpg":kind==="video"?"mp4":"mp3");
 const userId=await telegramUserId(telegramId);
 const fileName=crypto.randomUUID()+"."+ext;
 const bytes=file.bytes.buffer.slice(file.bytes.byteOffset,file.bytes.byteOffset+file.bytes.byteLength) as ArrayBuffer;
 const saved=await storeSylnInput(userId,"posbot",fileName,bytes,file.contentType);
 const access=issueUniverseUploadToken(userId,saved.path,"posbot");
 return { url:"https://kazamaai.my.id/api/media/input?kind=posbot&key="+encodeURIComponent(saved.path)+"&access="+encodeURIComponent(access), durationSeconds:file.durationSeconds||0 };
}
export async function showPosbotConfirmation(chatId:number,telegramId:number,flow:any) {
 const model=POSBOT_MODELS.find(x=>x.id===String(flow.model_id||""));
 if(!model) throw new Error("Model tidak tersedia.");
 if(!(await isModelVisible(model.id))){
  await saveFlow(telegramId,chatId,null);
  await sayVideoGenerator(chatId,"Model ini sedang tidak tersedia. Pilih model lain untuk melanjutkan.",{inline_keyboard:[[{text:"Pilih Model",callback_data:"open_video"}],[{text:"Menu Utama",callback_data:"open_menu"}]]});
  return;
 }
 const account=await telegramAccount(telegramId);
 const admin=account.isAdmin===true;
 const balance=Math.max(0,Number(account.credits||0));
 const currentPrice=await currentPosbotPrice(model.id,Number(flow.credits||model.price));
 const displayName=await currentDisplayName(model.id,model.name);
 const cost=admin?0:Math.max(0,currentPrice);
 const remaining=admin?balance:Math.max(0,balance-cost);
 const enough=admin||balance>=cost;
 const refs=flow.refs||{};
 const imageCount=Array.isArray(refs.images)?refs.images.length:0;
 const videoCount=Array.isArray(refs.videos)?refs.videos.length:0;
 const audioCount=Array.isArray(refs.audios)?refs.audios.length:0;
 const prompt=String(flow.prompt||"");
 const promptInfo=!prompt?"\nPrompt: Tidak diperlukan":flow.prompt_from_file
  ? "\nPrompt: File "+String(flow.prompt_file_name||"prompt.txt")+" ("+prompt.length.toLocaleString("id-ID")+" karakter)"
  : "\nPrompt:\n"+(prompt.length>1200?prompt.slice(0,1200)+"…":prompt);
 const ratioInfo=flow.supports_aspect?"\nRasio output: "+String(flow.ratio||"Belum dipilih"):"";
  const optionsInfo=flow.model_id==="upscale_video"?"\nSkala: Otomatis\nFPS: "+Number(flow.fps||60):"";
 const durationInfo=flow.model_id==="wan3_ref_720p_30s"?"\nDurasi video referensi: "+Number(flow.total_video_duration||0)+" detik":"";
 const message="KAZAMA AI · KONFIRMASI VIDEO\n\n"+
  "MODEL\n"+displayName+
  "\n\nBIAYA\n"+(admin?"Gratis untuk admin":"Rp"+cost.toLocaleString("id-ID"))+
  "\nSaldo saat ini: Rp"+balance.toLocaleString("id-ID")+
  "\nSisa setelah proses: Rp"+remaining.toLocaleString("id-ID")+(enough?"":"\nKekurangan: Rp"+(cost-balance).toLocaleString("id-ID"))+
  "\n\nDETAIL\n"+(flow.model_id==="kling_30_std"?"Durasi video gerakan maksimal 30 detik":flow.model_id==="upscale_video"?"Durasi video sumber maksimal 30 detik":"Durasi hasil: "+Number(flow.duration||0)+" detik")+
  durationInfo+optionsInfo+ratioInfo+
  "\nFoto: "+imageCount+" file\nVideo: "+videoCount+" file"+
  (audioCount?"\nAudio: "+audioCount+" file":"")+
  promptInfo+
  "\n\n"+(enough?"Periksa kembali detailnya. Saldo hanya dipotong setelah kamu menekan Buat Video.":"Saldo belum mencukupi. Input tetap disimpan; isi saldo untuk melanjutkan.");
 await saveFlow(telegramId,chatId,{...flow,label:displayName,credits:currentPrice,step:"confirm"});
 const buttons:any[]=[];
 if(enough)buttons.push([{text:"Buat Video",callback_data:"pb_confirm"}]);
 else buttons.push([{text:"Isi Saldo",callback_data:"menu_credits"}],[{text:"Cek Saldo & Lanjut",callback_data:"pb_check_balance"}]);
 buttons.push([{text:"✏️ UBAH INPUT",callback_data:"pb_back"}]);
 if(Number(flow.prompt_max||0)>0)buttons.push([{text:"Ubah prompt",callback_data:"pb_edit_prompt"}]);
 buttons.push([{text:"Batalkan",callback_data:"pb_cancel"}]);
 await sayVideoGenerator(chatId,message,{inline_keyboard:buttons});
}
export async function sendPosbotGenerate(chatId:number,telegramId:number,origin:string,flow:any) {
 const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const model=POSBOT_MODELS.find(x=>x.id===String(flow.model_id||""));
 if(!model) throw new Error("Model tidak tersedia.");
 if(!secret) throw new Error("Konfigurasi internal KAZAMA belum tersedia.");
 const idem=String(flow.request_idempotency_key||crypto.randomUUID());
 const images=Array.isArray(flow.refs?.images)?flow.refs.images:[];
 const videos=Array.isArray(flow.refs?.videos)?flow.refs.videos:[];
 const audios=Array.isArray(flow.refs?.audios)?flow.refs.audios:[];
 const startedAt=Date.now();
 console.info("[KAZAMA GENERATOR] submit request started", {
  telegramId, modelId:model.id, imageCount:images.length, videoCount:videos.length, audioCount:audios.length,
  hasPrompt:Boolean(String(flow.prompt||"")), hasIdempotencyKey:Boolean(idem)
 });
 let response:Response;
 try {
  response=await fetch(origin+"/api/posbot/generate",{method:"POST",headers:{"Content-Type":"application/json","x-kazama-internal-secret":secret,"x-kazama-telegram-user-id":String(telegramId),"Idempotency-Key":idem},body:JSON.stringify({model:model.id,prompt:String(flow.prompt||""),images,videos,audio_url:audios[0]||"",mode:String(flow.mode||""),fps:Number(flow.fps||60),duration:Number(flow.duration||model.duration),total_video_duration:Number(flow.total_video_duration||0),...(flow.supports_aspect&&["9:16","16:9"].includes(String(flow.ratio||""))?{aspect_ratio:String(flow.ratio)}:{}),idempotency_key:idem,expected_price_idr:Number(flow.credits??model.price)}),cache:"no-store",signal:AbortSignal.timeout(45000)});
 } catch(error) {
  console.error("[KAZAMA GENERATOR] internal submit transport failed", {
   telegramId, modelId:model.id, errorName:error instanceof Error?error.name:"UnknownError", elapsedMs:Date.now()-startedAt,
   // Keep the same idempotency key: the API may have accepted the request before the connection failed.
   submissionOutcome:"unknown"
  });
  const failure:any=new Error("Permintaan belum mendapat konfirmasi dari sistem. Gunakan Coba Lagi untuk memeriksa request yang sama; sistem akan mencegah pekerjaan ganda.");
  failure.submissionUnknown=true;
  throw failure;
 }
 const data=await response.json().catch(()=>({}));
 const jobId=String(data.job_id||"");
 console.info("[KAZAMA GENERATOR] internal submit response", {
  telegramId, modelId:model.id, httpStatus:response.status, ok:Boolean(data.ok), hasJobId:Boolean(jobId),
  duplicate:Boolean(data.duplicate), pendingConfirmation:Boolean(data.pending_confirmation), elapsedMs:Date.now()-startedAt
 });
 if(!response.ok||!data.ok) {
  const message=String(data.error||"Layanan video belum berhasil memproses permintaan. Periksa input lalu coba lagi.");
  const priceChanged=response.status===409&&/harga model berubah/i.test(message);
  const failure:any=new Error(response.status===402?"Saldo Rupiah tidak cukup. Silakan isi saldo terlebih dahulu.":message);
  // Preserve the idempotency key for every failure. The API may have created a job
  // even if its response was lost or an intermediary returned an error.
  failure.retryWithNewKey=false;
  failure.priceChanged=priceChanged;
  throw failure;
 }
 if(!jobId) {
  const failure:any=new Error("Permintaan belum mendapat ID pekerjaan. Gunakan Coba Lagi untuk memeriksa request yang sama.");
  failure.submissionUnknown=true;
  throw failure;
 }
 const progressMessage=await sayVideoGenerator(chatId,"🎬 PERMINTAAN VIDEO BERHASIL DIKIRIM\n\nModel: "+String(flow.label||model.name)+"\nStatus: Menunggu proses\n10%\n"+telegramProgressBar(10)+"\n\n⏳ Progres akan diperbarui otomatis.");
 const progressMessageId=Number(progressMessage?.result?.message_id||callbackMessageContext.getStore()?.messageId||0);
 await saveFlow(telegramId,chatId,{...flow,step:"generating",job_id:jobId,model_label:String(flow.label||model.name),progress_message_id:progressMessageId,monitor_started_at:Date.now(),last_progress:10});
 if(progressMessageId)await rememberTelegramProgressMessage(telegramId,jobId,progressMessageId);
}

export async function checkPosbotStatus(chatId:number,telegramId:number,origin:string) {
 const flow=await readFlow(telegramId);
 if(!flow||flow.provider!=="posbot"||flow.step!=="generating"||!flow.job_id)return;
 const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const response=await fetch(origin+"/api/posbot/generate?id="+encodeURIComponent(String(flow.job_id)),{headers:{"x-kazama-internal-secret":secret,"x-kazama-telegram-user-id":String(telegramId)},cache:"no-store",signal:AbortSignal.timeout(35000)});
 const state=await response.json().catch(()=>({}));
 if(!response.ok||!state.ok||!state.job)throw new Error("Status video belum dapat diperbarui. Pemantauan akan dicoba kembali.");
 const job=state.job;
 const status=String(job.status||"processing").toLowerCase();
 if(status==="failed") {
  const retryFlow:any={...flow,step:"confirm",request_idempotency_key:crypto.randomUUID()};
  delete retryFlow.job_id;
  delete retryFlow.progress_message_id;
  await saveFlow(telegramId,chatId,retryFlow);
  await sayVideoGenerator(chatId,customerSafeTelegramError(job.error),{inline_keyboard:[[{text:"Coba Lagi",callback_data:"pb_retry"}],[{text:"Pilih Model",callback_data:"open_video"}]]});
  return;
 }
 if(status==="succeeded"||status==="completed") {
  if(job.telegram_video_sent||job.telegram_result_link_sent) {
   await saveFlow(telegramId,chatId,null);
   const deliveredAsLink=!job.telegram_video_sent&&job.telegram_result_link_sent;
   const completionText=deliveredAsLink
    ?"✅ Video berhasil dibuat. Link putar dan unduh KAZAMA sudah dikirim ke Telegram."
    :"✅ Video berhasil dibuat dan sudah dikirim ke Telegram.";
   await sayVideoGenerator(chatId,completionText,{inline_keyboard:[[{text:"🔁 BUAT VIDEO LAGI",callback_data:"pb_again:"+String(flow.model_id)}],[{text:"🏠 MENU UTAMA",callback_data:"open_menu"}]]});
   return;
  }
  if(job.telegram_video_delivery_pending)return;
  const userId=await telegramUserId(telegramId);
  const token=createVideoShareToken(String(flow.job_id),userId);
  const base=origin+"/api/studio/result?id="+encodeURIComponent(String(flow.job_id))+"&access="+encodeURIComponent(token);
  await saveFlow(telegramId,chatId,null);
  await sayVideoGenerator(chatId,"✅ Video berhasil dibuat. Hasilnya sudah tersedia di Riwayat KAZAMA AI.",{inline_keyboard:[[{text:"▶ PUTAR VIDEO",url:base}],[{text:"⬇ UNDUH VIDEO",url:base+"&download=1"}],[{text:"🔁 BUAT VIDEO LAGI",callback_data:"pb_again:"+String(flow.model_id)}],[{text:"🏠 MENU UTAMA",callback_data:"open_menu"}]]});
  return;
 }
 if(job.service_issue){
  const messageId=Number(flow.progress_message_id||0);
  if(messageId)await telegram("editMessageText",{chat_id:chatId,message_id:messageId,text:"⚠️ LAYANAN VIDEO SEDANG TERGANGGU\n\n"+String(flow.model_label||"KAZAMA AI")+"\n"+String(job.status_message||"Pemeriksaan provider sedang tertunda. Pekerjaan tetap tersimpan dan akan diperiksa kembali otomatis.")+"\n\nJangan kirim generate ulang agar tidak membuat pekerjaan ganda.",reply_markup:{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"pb_check"}],[{text:"🏠 MENU UTAMA",callback_data:"open_menu"}]]}}).catch(()=>{});
  return;
 }
 if(job.pending_confirmation){
  const messageId=Number(flow.progress_message_id||0);
  if(messageId){
   const pendingText="⏳ VIDEO SEDANG DIKONFIRMASI\n\n"+String(flow.model_label||"KAZAMA AI")+"\nPermintaan sudah tercatat, tetapi ID proses belum diterima. Sistem sedang menunggu konfirmasi agar tidak mengirim generate ulang atau memotong saldo dua kali.\n\nTekan Periksa Status beberapa saat lagi.";
   await telegram("editMessageText",{chat_id:chatId,message_id:messageId,text:pendingText,reply_markup:{inline_keyboard:[[{text:"🔄 Periksa Status",callback_data:"pb_check"}],[{text:"🏠 MENU UTAMA",callback_data:"open_menu"}]]}}).catch(()=>{});
  }
  return;
 }
 const percent=Math.max(Number(flow.last_progress||10),Math.min(99,Number(job.progress)||10));
 const messageId=Number(flow.progress_message_id||0);
 if(messageId&&percent!==Number(flow.last_progress||10)) {
  const elapsed=Math.max(0,Math.floor((Date.now()-Number(flow.monitor_started_at||Date.now()))/1000));
  const clock=String(Math.floor(elapsed/60)).padStart(2,"0")+":"+String(elapsed%60).padStart(2,"0");
  const bars=Math.round(percent/10);
  await telegram("editMessageText",{chat_id:chatId,message_id:messageId,text:"⏳ "+String(flow.model_label||"KAZAMA AI")+" | "+"▓".repeat(bars)+"░".repeat(10-bars)+" "+percent+"% | "+clock+"\nVideo sedang diproses..."}).catch(()=>{});
  await saveFlow(telegramId,chatId,{...flow,last_progress:percent});
 }
}
