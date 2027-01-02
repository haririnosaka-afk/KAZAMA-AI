import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { getCreatorModel } from "@/lib/creator-catalog";
import { telegramFile, telegramProgressBar, updateTelegramUploadProgress } from "./core";
import { readFlow, saveFlow } from "./session";
import { removeTrackedGeneratorMessage, say, sayVideoGenerator } from "./messaging";
import { showPosbotConfirmation, uploadPosbotTelegramMedia } from "./posbot";
import { showKupeConfirmation, uploadKupeTelegramMedia } from "./kupe";

export async function handlePromptTextFile(chatId: number, telegramId: number, origin: string, message: any) {
  const document = message.document || {};
  const fileName = String(document.file_name || "");
  if (!/\.txt$/i.test(fileName) || !document.file_id) return false;
  const flow = await readFlow(telegramId);
  const kupeConfirmTxt=flow?.provider==="kupe_sml"&&flow.step==="confirm";
  if (!flow || (flow.step !== "prompt" && !kupeConfirmTxt) || !["seedance", "universeai", "posbot", "kupe_sml"].includes(String(flow.provider || ""))) {
    await say(chatId, "📄 FILE PROMPT BELUM BISA DIPROSES\n\nUrutannya: buka /video → pilih model → selesaikan pilihan dan referensi → tekan Lanjut ke Prompt.\n\nSetelah bot menampilkan instruksi KIRIM PROMPT, baru lampirkan file .txt sebagai Dokumen. Jangan kirim /start untuk melanjutkan sesi yang sedang berjalan.");
    return true;
  }
  const file = await telegramFile(String(document.file_id));
  if (file.bytes.length > 128 * 1024) throw new Error("File prompt .txt maksimal 128 KB.");
  let prompt: string;
  try {
    prompt = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes).replace(/^\uFEFF/, "").trim();
  } catch {
    throw new Error("File .txt harus menggunakan format teks UTF-8. Simpan ulang sebagai UTF-8 lalu kirim kembali.");
  }
  if (!prompt) throw new Error("File .txt kosong. Isi prompt terlebih dahulu lalu kirim ulang.");
  const maxChars = Number(flow.prompt_max || (flow.provider === "universeai" ? 5000 : 7000));
  if (prompt.length > maxChars) throw new Error("Prompt dalam file melebihi batas model, yaitu " + maxChars.toLocaleString("id-ID") + " karakter.");
  if(kupeConfirmTxt){
    const next={...flow,prompt,prompt_from_file:true,prompt_file_name:fileName,last_activity_at:Date.now()};
    await saveFlow(telegramId,chatId,next);
    await removeTrackedGeneratorMessage(chatId);
    await showKupeConfirmation(chatId,telegramId,next);
  } else {
    await saveFlow(telegramId, chatId, { ...flow, prompt_from_file: true, prompt_file_name: fileName });
    if(flow.provider==="kupe_sml")await removeTrackedGeneratorMessage(chatId);
    await processText(chatId, telegramId, origin, prompt);
  }
  return true;
}

function createUploadProgress(chatId: number, progressId: number, label: string) {
  let lastProgressAt = 0;
  let lastProgressPercent = 0;
  return (percent: number, status: string) => {
    const now = Date.now();
    if (progressId && (percent === 88 || percent === 94 || percent - lastProgressPercent >= 3 || now - lastProgressAt >= 900)) {
      lastProgressAt = now;
      lastProgressPercent = percent;
      updateTelegramUploadProgress(chatId, progressId, percent, label, status);
    }
  };
}

const posbotMediaQueues = new Map<number, Promise<unknown>>();
export function serializePosbotMedia<T>(telegramId:number, task:()=>Promise<T>):Promise<T>{
 const previous=posbotMediaQueues.get(telegramId)||Promise.resolve();
 const current=previous.catch(()=>undefined).then(task);
 posbotMediaQueues.set(telegramId,current);
 return current.finally(()=>{if(posbotMediaQueues.get(telegramId)===current)posbotMediaQueues.delete(telegramId);});
}
type PosbotMediaAlbum = { messages:any[]; timer:ReturnType<typeof setTimeout>; promise:Promise<void>; resolve:()=>void };
const posbotMediaAlbums = new Map<string,PosbotMediaAlbum>();
export function enqueuePosbotMediaAlbum(chatId:number,telegramId:number,origin:string,message:any):Promise<void>{
 const key=String(telegramId)+":"+String(message.media_group_id||"");
 let album=posbotMediaAlbums.get(key);
 if(!album){
  let resolve!:()=>void;
  const promise=new Promise<void>(done=>{resolve=done;});
  album={messages:[],timer:setTimeout(()=>{},0),promise,resolve};
  posbotMediaAlbums.set(key,album);
 }
 album.messages.push(message);
 clearTimeout(album.timer);
 album.timer=setTimeout(()=>{
  posbotMediaAlbums.delete(key);
  const batch=album!.messages.slice().sort((a,b)=>Number(a.message_id||0)-Number(b.message_id||0));
  void serializePosbotMedia(telegramId,async()=>{
   for(const item of batch) await handleMediaMessage(chatId,telegramId,origin,item);
  }).then(()=>album!.resolve()).catch(async error=>{
   console.error("[KAZAMA TELEGRAM] media album processing failed",{errorName:error instanceof Error?error.name:"UnknownError"});
   await sayVideoGenerator(chatId,"Album belum dapat diproses sepenuhnya. Periksa file yang sudah diterima, lalu kirim ulang file yang belum masuk.");
   album!.resolve();
  });
 },800);
 return album.promise;
}

export async function handleMediaMessage(chatId: number, telegramId: number, origin: string, message: any) {
  const flow = await readFlow(telegramId);
  if (flow?.provider === "posbot_expired") { await sayVideoGenerator(chatId, "Sesi berakhir karena tidak ada aktivitas selama 30 menit.", { inline_keyboard: [[{ text: "Mulai Lagi", callback_data: "open_video" }]] }); return true; }
  if(flow?.provider==="kupe_sml"){
    if(flow.step!=="refs"){await sayVideoGenerator(chatId,"Tahap aktif: "+String(flow.step)+". Gunakan tombol yang tersedia.",{inline_keyboard:[[{text:"Batalkan",callback_data:"kupe_cancel"}]]});return true;}
    const m=getCreatorModel(String(flow.model_id||""));if(!m)throw new Error("Model tidak tersedia.");
    const photoId=message.photo?.length?String(message.photo[message.photo.length-1].file_id):"";
    const videoId=message.video?.file_id||message.video_note?.file_id||message.animation?.file_id?String(message.video?.file_id||message.video_note?.file_id||message.animation?.file_id):"";
    const audioId=message.audio?.file_id||message.voice?.file_id||(String(message.document?.mime_type||"").startsWith("audio/")?message.document?.file_id:"");
    const doc=message.document||{},documentId=String(doc.file_id||"");
    let kind:"image"|"video"|"audio"|""="",fileId="";
    if(photoId){kind="image";fileId=photoId;}else if(videoId){kind="video";fileId=videoId;}else if(audioId){kind="audio";fileId=String(audioId);}else if(documentId){const mime=String(doc.mime_type||"").toLowerCase(),name=String(doc.file_name||"").toLowerCase();if(mime.startsWith("image/")||/\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(name)){kind="image";fileId=documentId;}else if(mime.startsWith("video/")||/\.(mp4|mov|m4v|webm)$/i.test(name)){kind="video";fileId=documentId;}else if(mime.startsWith("audio/")||/\.(mp3|m4a|aac|ogg|wav|flac)$/i.test(name)){kind="audio";fileId=documentId;}}
    if(!kind||!fileId)throw new Error("Jenis file tidak didukung.");
    const field=kind==="image"?"images":kind==="video"?"videos":"audios";const max=Number(kind==="image"?m.maxImages:kind==="video"?m.maxVideos:m.maxAudios);const list=Array.isArray(flow.refs?.[field])?flow.refs[field]:[];
    if(list.length>=max)throw new Error("Batas "+kind+" sudah tercapai untuk model ini.");
    const videoDuration=kind==="video"?Number(message.video?.duration||message.video_note?.duration||message.animation?.duration||message.document?.duration||0):0;
    const audioDuration=kind==="audio"?Number(message.audio?.duration||message.voice?.duration||message.document?.duration||0):0;
    if(kind==="audio"&&m.maxAudioReferenceSecondsPerFile&&(!audioDuration||audioDuration>m.maxAudioReferenceSecondsPerFile))throw new Error("Setiap video referensi maksimal "+m.maxAudioReferenceSecondsPerFile+" detik.");
    const priorVideoDurations=Array.isArray(flow.video_reference_durations)?flow.video_reference_durations.map((value:any)=>Number(value)||0):[];
    const priorAudioDurations=Array.isArray(flow.audio_reference_durations)?flow.audio_reference_durations.map((value:any)=>Number(value)||0):[];
    await removeTrackedGeneratorMessage(chatId);
    const progress=await sayVideoGenerator(chatId,"⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+kind.toUpperCase()+"\nProgres: 5%\n"+telegramProgressBar(5)+"\n\nMenyiapkan file...");
    const progressId=Number(progress?.result?.message_id||0);
    const onUploadProgress=createUploadProgress(chatId,progressId,kind.toUpperCase());
    const uploaded:any=await uploadKupeTelegramMedia(telegramId,fileId,kind,onUploadProgress);const url=uploaded.url;
    if(progressId)updateTelegramUploadProgress(chatId,progressId,98,kind.toUpperCase(),"Memeriksa file...");
    const resolvedVideoDuration=kind==="video"?(videoDuration||Number(uploaded?.durationSeconds||0)):videoDuration;
    if(kind==="video"&&m.id==="seedance26_flash_vip"&&!resolvedVideoDuration)throw new Error("Durasi video referensi belum dapat dibaca dari file. Kirim ulang sebagai Video Telegram atau gunakan video dengan metadata durasi yang valid.");
    if(kind==="video"&&m.maxVideoReferenceSecondsPerFile&&(!resolvedVideoDuration||resolvedVideoDuration>m.maxVideoReferenceSecondsPerFile))throw new Error("Setiap video referensi maksimal "+m.maxVideoReferenceSecondsPerFile+" detik.");
    const nextVideoDuration=priorVideoDurations.reduce((sum:number,value:number)=>sum+value,0)+resolvedVideoDuration;
    if(kind==="video"&&!m.maxVideoReferenceSecondsPerFile&&m.maxVideoReferenceSeconds&&resolvedVideoDuration>0&&nextVideoDuration>m.maxVideoReferenceSeconds)throw new Error("Total durasi video referensi maksimal "+m.maxVideoReferenceSeconds+" detik untuk model ini.");
    const refs={...(flow.refs||{}),[field]:[...list,url]};const video_reference_durations=kind==="video"?[...priorVideoDurations,resolvedVideoDuration]:priorVideoDurations;const audio_reference_durations=kind==="audio"?[...priorAudioDurations,audioDuration]:priorAudioDurations;await saveFlow(telegramId,chatId,{...flow,refs,video_reference_durations,audio_reference_durations,lastRefField:field,last_activity_at:Date.now()});
    await removeTrackedGeneratorMessage(chatId);
    await sayVideoGenerator(chatId,"✅ Referensi ditambahkan.\nFoto: "+refs.images.length+"/"+m.maxImages+" · Video: "+refs.videos.length+"/"+m.maxVideos+" · Audio: "+refs.audios.length+"/"+m.maxAudios+"\n\nKirim file lain atau lanjut ke prompt.",{inline_keyboard:[[{text:"Lanjut ke Prompt",callback_data:"kupe_refs_done"}],[{text:"Hapus File Terakhir",callback_data:"kupe_remove_last"}],[{text:"Batalkan",callback_data:"kupe_cancel"}]]});return true;
  }
  if(flow?.provider==="posbot"){
    const expectedKind=flow.step==="motion_image"?"image":(["motion_video","upscale_video","videos"].includes(String(flow.step))?"video":flow.step==="refs"&&flow.model_id==="wan3_ref_720p_30s"?"refs":flow.step==="refs"?"image":"refs");
    if(!["refs","motion_image","motion_video","upscale_video","videos"].includes(String(flow.step))){await sayVideoGenerator(chatId,"Tahap aktif: "+String(flow.step)+". Gunakan tombol untuk kembali atau batalkan sesi.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    const photoId=message.photo?.length?String(message.photo[message.photo.length-1].file_id):"";
    const videoId=message.video?.file_id||message.video_note?.file_id||message.animation?.file_id?String(message.video?.file_id||message.video_note?.file_id||message.animation?.file_id):"";
    const audioId=message.audio?.file_id||message.voice?.file_id||(String(message.document?.mime_type||"").startsWith("audio/")?message.document?.file_id:"");
    const doc=message.document||{},documentId=String(doc.file_id||"");
    let kind:"image"|"video"|"audio"|""="",fileId="";
    if(photoId){kind="image";fileId=photoId;} else if(videoId){kind="video";fileId=videoId;} else if(audioId){kind="audio";fileId=String(audioId);}
    else if(documentId){const mime=String(doc.mime_type||"").toLowerCase(),name=String(doc.file_name||"").toLowerCase();if(mime.startsWith("image/")||/\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(name)){kind="image";fileId=documentId;}else if(mime.startsWith("video/")||/\.(mp4|mov|m4v|webm)$/i.test(name)){kind="video";fileId=documentId;}else if(mime.startsWith("audio/")||/\.(mp3|m4a|aac|ogg|wav)$/i.test(name)){kind="audio";fileId=documentId;}}
    if(!kind||!fileId){await sayVideoGenerator(chatId,"Jenis file belum dikenali. Kirim file yang diminta pada langkah ini.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    if(expectedKind!=="refs"&&kind!==expectedKind){await sayVideoGenerator(chatId,expectedKind==="image"?"Langkah ini meminta FOTO. Kirim gambar, bukan video.":"Langkah ini meminta VIDEO. Kirim video, bukan foto.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    const durationSeconds=Number(message.video?.duration||message.video_note?.duration||0);
    const telegramFileSize=Number(message.photo?.[message.photo.length-1]?.file_size||message.video?.file_size||message.video_note?.file_size||message.animation?.file_size||message.document?.file_size||message.audio?.file_size||message.voice?.file_size||0);
    if(telegramFileSize>20*1024*1024){await sayVideoGenerator(chatId,"File melebihi batas unduhan Telegram Bot (20 MB). Untuk video besar, buka website KAZAMA AI dan unggah melalui Studio; file akan disimpan ke Syln S3. Untuk melanjutkan di Telegram, kirim Video atau Dokumen MP4/MOV/WebM yang ukurannya tidak melebihi batas bot.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}

    const field=kind==="image"?"images":kind==="video"?"videos":"audios";
    const limit=Number(kind==="image"?flow.max_images:kind==="video"?flow.max_videos:flow.max_audio)||0;
    const current=Array.isArray(flow.refs?.[field])?flow.refs[field]:[];
    if(limit<1){await sayVideoGenerator(chatId,kind==="video"?"Model ini tidak menerima video referensi. Kirim gambar sesuai instruksi.":kind==="image"?"Model ini tidak menerima gambar referensi. Kirim video sesuai instruksi.":"Jenis file ini tidak didukung oleh model.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}if(current.length>=limit){await sayVideoGenerator(chatId,"Batas "+(kind==="image"?"gambar":kind==="video"?"video":"audio")+" sudah tercapai: "+current.length+"/"+limit+".",{inline_keyboard:[[{text:"Selesai Kirim",callback_data:flow.step==="videos"?"pb_skip_videos":"pb_refs_done"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    const label=kind==="image"?"Foto":kind==="video"?"Video":"Audio";
     await removeTrackedGeneratorMessage(chatId);
    const progress=await sayVideoGenerator(chatId,"⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+label+"\nProgres: 5%\n"+telegramProgressBar(5)+"\n\nMenyiapkan file...");
    const progressId=Number(progress?.result?.message_id||0);
    const onUploadProgress=createUploadProgress(chatId,progressId,label.toUpperCase());
    const uploaded:any=await uploadPosbotTelegramMedia(telegramId,fileId,kind,onUploadProgress);
    const url=uploaded.url;
    const resolvedDurationSeconds=kind==="video"?(durationSeconds||Number(uploaded.durationSeconds||0)):durationSeconds;
    if(kind==="video"&&["motion_video","upscale_video"].includes(String(flow.step))&&(!resolvedDurationSeconds||resolvedDurationSeconds>30)){await sayVideoGenerator(chatId,"Durasi video tidak terbaca atau melebihi 30 detik. Kirim video/dokumen dengan durasi maksimal 30 detik.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    if(kind==="video"&&flow.model_id==="wan3_ref_720p_30s"&&!resolvedDurationSeconds){await sayVideoGenerator(chatId,"Durasi video acuan tidak dapat dibaca dari file. Coba kirim sebagai Video Telegram atau file MP4 yang valid.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    if(kind==="video"&&flow.model_id==="wan3_ref_720p_30s"&&Number(flow.total_video_duration||0)+resolvedDurationSeconds>25){await sayVideoGenerator(chatId,"Total durasi video referensi terlalu panjang. Sisakan minimal 5 detik untuk durasi hasil agar jumlahnya tidak melebihi 30 detik. Hapus atau ganti video terakhir.",{inline_keyboard:[[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return true;}
    if(progressId)updateTelegramUploadProgress(chatId,progressId,100,label);
    const nextRefs={...(flow.refs||{}),[field]:[...current,url]};
    const nextDurations=kind==="video"?[...(Array.isArray(flow.video_durations)?flow.video_durations:[]),resolvedDurationSeconds]:Array.isArray(flow.video_durations)?flow.video_durations:[];
    let nextStep=flow.step;
    if(flow.step==="motion_image")nextStep="motion_video";
    else if(flow.step==="motion_video")nextStep="confirm";
    else if(flow.step==="upscale_video")nextStep="fps";
    const totalVideoDuration=nextDurations.reduce((sum:number,x:number)=>sum+Number(x||0),0);
    const nextFlow={...flow,refs:nextRefs,lastRefField:field,video_durations:nextDurations,total_video_duration:totalVideoDuration,request_idempotency_key:crypto.randomUUID(),step:nextStep};
    await saveFlow(telegramId,chatId,nextFlow);
    const counts=["images","videos","audios"].filter(k=>Number(flow[k==="images"?"max_images":k==="videos"?"max_videos":"max_audio"])>0).map(k=>(k==="images"?"Gambar":k==="videos"?"Video":"Audio")+" "+nextRefs[k].length+"/"+Number(flow[k==="images"?"max_images":k==="videos"?"max_videos":"max_audio"])).join("\n");
    if(flow.step==="motion_image"){await sayVideoGenerator(chatId,"✅ Foto karakter diterima.\n\n🎞 LANGKAH 2/2 · KIRIM VIDEO GERAKAN\nKirim 1 video gerakan, maksimal 30 detik.",{inline_keyboard:[[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return true;}
    if(flow.step==="motion_video"){await showPosbotConfirmation(chatId,telegramId,{...nextFlow,step:"confirm"});return true;}
    if(flow.step==="upscale_video"){await sayVideoGenerator(chatId,"PILIH FPS VIDEO · SKALA OTOMATIS",{inline_keyboard:[[{text:"60 FPS · DEFAULT",callback_data:"pb_fps:60"},{text:"30 FPS",callback_data:"pb_fps:30"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return true;}
    await sayVideoGenerator(chatId,"✅ "+label.toUpperCase()+" BERHASIL DITAMBAHKAN\n\n"+counts+"\nKirim file berikutnya atau tekan Selesai jika semua file sudah ditambahkan.",{inline_keyboard:flow.step==="videos"?[[{text:"Selesai Video Acuan",callback_data:"pb_skip_videos"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]:[[{text:"Selesai Kirim Gambar",callback_data:"pb_refs_done"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    return true;
  }
  return false;
}

export async function processText(chatId: number, telegramId: number, origin: string, text: string) {
  const flow = await readFlow(telegramId);
  if (flow?.provider === "posbot_expired") { await sayVideoGenerator(chatId,"Sesi berakhir karena tidak ada aktivitas selama 30 menit.",{inline_keyboard:[[{text:"Mulai Lagi",callback_data:"open_video"}]]}); return; }
  if (flow?.provider === "affiliate_withdraw") {
    if (flow.step === "amount") {
      const amountText = text.replace(/[^0-9]/g, "");
      const amount = Number(amountText);
      if (!Number.isSafeInteger(amount) || amount < 50000) throw new Error("Nominal tidak valid. Minimal penarikan Rp50.000. Kirim angka saja, contoh 50000.");
      if (amount > Number(flow.availableBalance || 0)) throw new Error("Nominal melebihi saldo affiliate yang tersedia. Kirim nominal lebih kecil.");
      await saveFlow(telegramId, chatId, { ...flow, step: "method", amountIdr: amount });
      await say(chatId, "PILIH METODE PENARIKAN\n\nNominal: Rp" + amount.toLocaleString("id-ID"), { inline_keyboard: [
        [{ text: "DANA", callback_data: "affiliate_withdraw_method:dana" }],
        [{ text: "TRANSFER BANK", callback_data: "affiliate_withdraw_method:bank" }],
        [{ text: "❌ BATALKAN", callback_data: "affiliate_withdraw_cancel" }]
      ] });
      return;
    }
    if (flow.step === "account_name") {
      const name = text.trim();
      if (name.length < 2 || name.length > 100) throw new Error("Nama pemilik rekening harus 2–100 karakter. Kirim ulang.");
      await saveFlow(telegramId, chatId, { ...flow, step: "account_number", accountName: name });
      await say(chatId, flow.method === "dana" ? "Kirim nomor HP yang terdaftar di DANA." : "Kirim nomor rekening bank tujuan.");
      return;
    }
    if (flow.step === "account_number") {
      const number = text.trim();
      if (number.length < 5 || number.length > 40) throw new Error("Nomor rekening/nomor DANA harus 5–40 karakter. Kirim ulang.");
      const next = { ...flow, accountNumber: number };
      if (flow.method === "bank") {
        await saveFlow(telegramId, chatId, { ...next, step: "bank_name" });
        await say(chatId, "Kirim nama bank tujuan, contoh BCA, BRI, Mandiri, atau BNI.");
      } else {
        const confirmed = { ...next, step: "confirm" };
        await saveFlow(telegramId, chatId, confirmed);
        await say(chatId, "🧾 KONFIRMASI PENARIKAN\n\nNominal: Rp" + Number(flow.amountIdr).toLocaleString("id-ID") + "\nMetode: DANA\nNama: " + flow.accountName + "\nNomor DANA: " + number + "\n\nPastikan data benar. Setelah dikirim, pengajuan menunggu persetujuan admin dan tidak langsung dibayar.", { inline_keyboard: [[{ text: "✅ KIRIM PENGAJUAN", callback_data: "affiliate_withdraw_confirm" }], [{ text: "❌ BATALKAN", callback_data: "affiliate_withdraw_cancel" }]] });
      }
      return;
    }
    if (flow.step === "bank_name") {
      const bank = text.trim();
      if (bank.length < 2 || bank.length > 50) throw new Error("Nama bank harus 2–50 karakter. Kirim ulang.");
      const confirmed = { ...flow, step: "confirm", bankName: bank };
      await saveFlow(telegramId, chatId, confirmed);
      await say(chatId, "🧾 KONFIRMASI PENARIKAN\n\nNominal: Rp" + Number(flow.amountIdr).toLocaleString("id-ID") + "\nMetode: TRANSFER BANK\nNama: " + flow.accountName + "\nNomor rekening: " + flow.accountNumber + "\nBank: " + bank + "\n\nPastikan data benar. Setelah dikirim, pengajuan menunggu persetujuan admin dan tidak langsung dibayar.", { inline_keyboard: [[{ text: "✅ KIRIM PENGAJUAN", callback_data: "affiliate_withdraw_confirm" }], [{ text: "❌ BATALKAN", callback_data: "affiliate_withdraw_cancel" }]] });
      return;
    }
    if (flow.step === "confirm" || flow.step === "submitting") {
      await say(chatId, "Gunakan tombol yang tersedia untuk mengirim atau membatalkan pengajuan.");
      return;
    }
  }
  if (!flow) {
    await say(chatId, "Gunakan /video untuk memilih model video KAZAMA AI.");
    return;
  }
  if(flow.provider==="kupe_sml"){
    if(flow.step!=="prompt"){await sayVideoGenerator(chatId,"Gunakan tombol yang tersedia untuk melanjutkan sesi.",{inline_keyboard:[[{text:"Batalkan",callback_data:"kupe_cancel"}]]});return;}
    if(!text.trim()||text.trim().length>Number(flow.prompt_max||0))throw new Error("Prompt kosong atau melebihi batas model.");
    const m=getCreatorModel(String(flow.model_id||""));if(!m)throw new Error("Model tidak tersedia.");
    const next={...flow,prompt:text.trim(),step:"duration",request_idempotency_key:crypto.randomUUID()};
    await saveFlow(telegramId,chatId,next);
    await sayVideoGenerator(chatId,"PILIH DURASI VIDEO",{inline_keyboard:m.durations.map(n=>[{text:n+" detik",callback_data:"kupe_duration:"+n}])});return;
  }
  if (flow.provider === "posbot") {
    if(flow.step!=="prompt"){await sayVideoGenerator(chatId,"Tahap aktif: "+String(flow.step)+". Gunakan tombol untuk kembali atau batalkan sesi.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}
    if(!text.trim()){await sayVideoGenerator(chatId,"Prompt masih kosong. Tulis deskripsi video lalu kirim kembali.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}
    if(text.trim().length>Number(flow.prompt_max)){await sayVideoGenerator(chatId,"Prompt terlalu panjang. Batas model ini "+Number(flow.prompt_max).toLocaleString("id-ID")+" karakter. Kurangi teks lalu kirim kembali.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}
    // Put the new confirmation below the user's just-sent prompt.
     await removeTrackedGeneratorMessage(chatId);
     const next:any={...flow,prompt:text.trim(),request_idempotency_key:crypto.randomUUID()};
    const modelConfig:any=POSBOT_MODEL_CATALOG.find(item=>item.id===String(flow.model_id||""));
    if(Array.isArray(modelConfig?.aspect_ratios)&&modelConfig.aspect_ratios.length){next.step="aspect";await saveFlow(telegramId,chatId,next);await sayVideoGenerator(chatId,"PILIH RASIO VIDEO",{inline_keyboard:[modelConfig.aspect_ratios.map((value:string)=>({text:value,callback_data:"pb_ratio:"+value})),[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_ratio_back"}]]});return;}
    if(Array.isArray(modelConfig?.duration_options)&&modelConfig.duration_options.length){const total=Number(flow.total_video_duration||0);const choices=modelConfig.duration_options.filter((x:number)=>x+total<=30);if(!choices.length)throw new Error("Durasi video acuan sudah mencapai batas 30 detik. Kurangi video acuan.");next.step="duration";await saveFlow(telegramId,chatId,next);await sayVideoGenerator(chatId,"PILIH DURASI OUTPUT\n\nTotal durasi video acuan: "+total+" detik\nBatas: durasi output + video acuan maksimal 30 detik.",{inline_keyboard:[...choices.map((x:number)=>[{text:x+" detik",callback_data:"pb_duration:"+x}]),[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;}
    next.step="confirm";await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;
  }
  await sayVideoGenerator(chatId,"Sesi Video Generator sudah tidak aktif. Silakan mulai lagi dari menu Video Generator.",{inline_keyboard:[[{text:"Buka Video Generator",callback_data:"open_video"}],[{text:"Menu Utama",callback_data:"open_menu"}]]});
  return;
}
