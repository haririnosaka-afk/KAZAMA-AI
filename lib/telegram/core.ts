import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { createClient } from "@supabase/supabase-js";

export type Flow = Record<string, any>;
export function customerSafeTelegramError(value:any){
 const raw=String(value||"");
 if(/prompt wajib|prompt tidak boleh kosong/i.test(raw))return "Prompt belum diisi. Silakan tulis prompt video terlebih dahulu.";
 if(/prompt.*(melebihi|terlalu panjang|batas)|maksimal.*karakter/i.test(raw))return "Prompt terlalu panjang untuk model yang dipilih. Kurangi teks prompt lalu kirim kembali.";
 if(/stok layanan sedang habis|insufficient[_ -]?balance|not enough balance|balance too low|insufficient credits?|no credits? left|credits? exhausted|wallet balance|quota exhausted|out of credits/i.test(raw))return "Stok layanan sedang habis. Kami sedang menyiapkan ketersediaan layanan. Silakan coba kembali beberapa saat lagi.";
 if(/saldo.*(tidak cukup|mencukupi)/i.test(raw))return "Saldo Rupiah tidak mencukupi untuk model ini. Silakan isi saldo terlebih dahulu.";
 if(/durasi video referensi belum dapat diverifikasi/i.test(raw))return "Untuk Seedance 2.6 Flash, kirim ulang video referensi sebagai Video Telegram, bukan Dokumen, agar durasinya terbaca.";
 if(/ukuran file telegram melewati batas bot 20 mb|file_size.*20.?mb|ukuran file.*20.?mb/i.test(raw))return "File referensi melebihi batas unduhan Telegram Bot (20 MB). Untuk file video berukuran besar, buka website KAZAMA AI dan unggah melalui Studio agar file masuk ke Syln S3. Di Telegram, Anda juga bisa mengirim video sebagai Video atau sebagai Dokumen (MP4/MOV/WebM) selama ukurannya masih dalam batas unduhan bot.";
 if(/foto referensi|referensi.*(tidak valid|belum)|jumlah.*foto/i.test(raw))return "Foto referensi belum sesuai persyaratan model. Periksa jumlah dan format foto, lalu coba lagi."
 if(/akun belum tertaut|akun tidak ditemukan|silakan masuk/i.test(raw))return "Akun Telegram belum terhubung dengan akun KAZAMA AI. Hubungi admin untuk bantuan.";
 if(/timeout|timed out|melewati batas waktu|aborterror/i.test(raw))return "Permintaan terlalu lama mendapat respons. Silakan coba lagi beberapa saat.";
 if(/failed to get http url content/i.test(raw))return "File hasil belum dapat diambil untuk pengiriman. Sistem akan mencoba lagi otomatis.";
 if(/moderation|content.?policy|safety.?filter|public.?figure|celebrity|artist|sensitive.?scene|face|facial|motion.?reference|reference.?motion|tokoh publik|artis|adegan sensitif|wajah|gerakan acuan|nsfw|minor|under.?age|child|children|teen|sexual|nudity|explicit|inappropriate|policy.?violation|blocked.?content|unsafe.?content|anak.?anak|di bawah umur|bawah umur|wajah ditolak|subjek terdeteksi|pemeriksaan keamanan/i.test(raw))return "Permintaan ditolak oleh pemeriksaan keamanan. Hindari nama artis atau tokoh publik, adegan sensitif, serta foto wajah atau gerakan acuan yang tidak diizinkan. Ubah prompt atau referensi, lalu coba lagi.";
 if(/maintenance|maintainance|server sedang|sedang perawatan|service unavailable|temporarily unavailable|layanan sedang tidak tersedia|http\s*503|\b503\b|overload/i.test(raw))return "Layanan video KAZAMA AI sedang mengalami gangguan sementara.";
 return "Permintaan video belum berhasil diproses oleh KAZAMA AI. Coba periksa prompt dan foto referensi, lalu ulangi. Jika tetap gagal, hubungi admin KAZAMA AI.";
}

export function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Database KAZAMA belum dikonfigurasi.");
  return createClient(url, key, { auth: { persistSession: false } });
}

function telegramApi() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  return "https://api.telegram.org/bot" + token;
}

export function isKazamaAdmin(profile: { email?: string | null; is_admin?: boolean | null } | null | undefined) {
  if (profile?.is_admin === true) return true;
  const adminEmail = process.env.KAZAMA_ADMIN_EMAIL;
  return Boolean(adminEmail && profile?.email && String(profile.email).toLowerCase() === adminEmail.toLowerCase());
}

export function updateTelegramUploadProgress(chatId:number,messageId:number,percent:number,kind:string,status="Mengunggah file..."){
 const safe=Math.max(0,Math.min(100,Math.round(percent)));
 const text="⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+kind+"\nProgres: "+safe+"%\n"+telegramProgressBar(safe)+"\n\n"+status;
 void telegram("editMessageText",{chat_id:chatId,message_id:messageId,text}).catch(()=>{});
}
export function telegramProgressBar(percent:number|null,width=10){if(percent===null)return "░".repeat(width);const filled=Math.max(0,Math.min(width,Math.round(percent/100*width)));return "▓".repeat(filled)+"░".repeat(width-filled);}
function normalizeTelegramText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return value.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\\r/g, "\n");
}

export async function telegram(method: string, payload: Record<string, unknown>) {
  const cleanPayload = { ...payload };
  if ("text" in cleanPayload) cleanPayload.text = normalizeTelegramText(cleanPayload.text);
  if ("caption" in cleanPayload) cleanPayload.caption = normalizeTelegramText(cleanPayload.caption);
  const response = await fetch(telegramApi() + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cleanPayload),
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(String(data.description || "Telegram tidak dapat memproses permintaan."));
  return data;
}

export async function telegramPhoto(chatId: number, photoBytes: ArrayBuffer, caption: string, replyMarkup: unknown) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", String(normalizeTelegramText(caption) ?? ""));
  form.set("reply_markup", JSON.stringify(replyMarkup));
  form.set("photo", new Blob([photoBytes], { type: "image/png" }), "kazama-qris.png");
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendPhoto", {
    method: "POST",
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(String(data.description || "Telegram tidak dapat mengirim gambar QR."));
  return data;
}

export async function sendSmlTelegramVideo(chatId:number, videoUrl:string, caption:string, internalHeaders?:Record<string,string>) {
 const maxBytes=40*1024*1024;
 const response=await fetch(videoUrl,{headers:internalHeaders,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(180000)});
 if(!response.ok||!response.body||response.status>=300)throw new Error("Video belum dapat diambil dari KAZAMA.");
 const contentType=String(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
 if(!(contentType.startsWith("video/")||contentType==="application/octet-stream")){await response.body.cancel().catch(()=>{});throw new Error("Hasil video belum tersedia.");}
 const sendLargeLink=async()=>{
  await response.body?.cancel().catch(()=>{});
  return {largeLink:true};
 };
 const declared=Number(response.headers.get("content-length")||0);
 if(declared>maxBytes){await sendLargeLink();return {largeLink:true};}
 const reader=response.body.getReader();
 const chunks:Uint8Array[]=[];
 let total=0;
 while(true){
  const part=await reader.read();
  if(part.done)break;
  if(part.value){total+=part.value.byteLength;if(total>maxBytes){await reader.cancel().catch(()=>{});await sendLargeLink();return {largeLink:true};}chunks.push(part.value);}
 }
 if(!total)throw new Error("File video kosong.");
 const bytes=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 const form=new FormData();form.append("chat_id",String(chatId));form.append("caption",caption);form.append("supports_streaming","true");
 form.append("video",new Blob([bytes],{type:contentType.startsWith("video/")?contentType:"video/mp4"}),"kazama-video.mp4");
 const sent=await fetch(telegramApi()+"/sendVideo",{method:"POST",body:form,cache:"no-store",signal:AbortSignal.timeout(180000)});
 const data=await sent.json().catch(()=>({}));
 if(!sent.ok||!data.ok)throw new Error("Telegram belum dapat menerima video. Silakan buka hasilnya melalui Riwayat KAZAMA AI.");
 return {largeLink:false};
}

type CallbackMessageContext = { messageId: number };
export const callbackMessageContext = new AsyncLocalStorage<CallbackMessageContext>();

async function getTelegramVideoDurationSeconds(bytes:Buffer):Promise<number>{
 const binaryPath=ffmpegPath;
 if(!binaryPath||!bytes.length)return 0;
 return await new Promise<number>(resolve=>{
  let stderr="";
  let settled=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const finish=(value:number)=>{if(settled)return;settled=true;if(timer)clearTimeout(timer);resolve(value);};
  let child:any;
  try{child=spawn(binaryPath,["-hide_banner","-i","pipe:0","-frames:v","1","-f","null","-"],{stdio:["pipe","ignore","pipe"]});}
  catch{return finish(0);}
  timer=setTimeout(()=>{try{child.kill("SIGKILL");}catch{}finish(0);},12000);
  child.stderr.on("data",(chunk:Buffer)=>{stderr=(stderr+chunk.toString("utf8")).slice(-24000);});
  child.on("error",()=>finish(0));
  child.on("close",()=>{
   const match=stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/i);
   if(!match)return finish(0);
   const seconds=Number(match[1])*3600+Number(match[2])*60+Number(match[3]);
   finish(Number.isFinite(seconds)&&seconds>0?seconds:0);
  });
  child.stdin.on("error",()=>finish(0));
  child.stdin.end(bytes);
 });
}
export async function telegramFile(fileId: string, expectedKind?: "image" | "video" | "audio", onProgress?: (percent:number,status:string)=>void) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  let infoResponse: Response;
  try {
    console.info("[KAZAMA TELEGRAM] reference stage started", { stage: "telegram_get_file", kind: expectedKind || "unknown" });
    infoResponse = await fetch(telegramApi() + "/getFile?file_id=" + encodeURIComponent(fileId), { cache: "no-store", signal: AbortSignal.timeout(20000) });
  } catch (error) {
    throw new Error("Tahap Telegram getFile: " + (error instanceof Error ? error.message : "gagal menghubungi Telegram"));
  }
  const info = await infoResponse.json().catch(() => ({}));
  if (!infoResponse.ok || !info.ok || !info.result?.file_path) throw new Error("Tahap Telegram getFile: file tidak dapat dibaca.");
  if (Number(info.result.file_size || 0) > 20 * 1024 * 1024) throw new Error("Ukuran file Telegram melewati batas bot 20 MB. Kompres file lalu kirim ulang.");
  const filePath = String(info.result.file_path);
  let fileResponse: Response;
  try {
    console.info("[KAZAMA TELEGRAM] reference stage started", { stage: "telegram_download", kind: expectedKind || "unknown", bytesExpected: Number(info.result.file_size || 0) });
    fileResponse = await fetch("https://api.telegram.org/file/bot" + token + "/" + filePath, { cache: "no-store", signal: AbortSignal.timeout(120000) });
  } catch (error) {
    console.error("[KAZAMA TELEGRAM] Telegram file download failed", { kind: expectedKind || "unknown", errorName: error instanceof Error ? error.name : "UnknownError", errorMessage: error instanceof Error ? error.message : "gagal mengunduh" });
    throw new Error("Tahap unduh dari Telegram: " + (error instanceof Error ? error.message : "gagal mengunduh"));
  }
  if (!fileResponse.ok) throw new Error("Tahap unduh dari Telegram: server mengembalikan HTTP " + fileResponse.status + ".");
  let bytes: Buffer;
  try {
    const expectedBytes = Number(info.result.file_size || fileResponse.headers.get("content-length") || 0);
    if (!fileResponse.body) throw new Error("Stream file tidak tersedia.");
    const reader = fileResponse.body.getReader();
    const chunks: Buffer[] = [];
    let received = 0;
    onProgress?.(8, "Menghubungkan ke file...");
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value?.byteLength) {
        const chunk = Buffer.from(part.value);
        chunks.push(chunk);
        received += chunk.byteLength;
        if (expectedBytes > 0) onProgress?.(Math.min(85, 8 + Math.floor((received / expectedBytes) * 77)), "Mengunduh file...");
      }
    }
    bytes = Buffer.concat(chunks, received);
    onProgress?.(88, "Unduhan selesai. Menyiapkan file...");
  } catch (error) {
    console.error("[KAZAMA TELEGRAM] Telegram file read failed", { kind: expectedKind || "unknown", errorName: error instanceof Error ? error.name : "UnknownError", errorMessage: error instanceof Error ? error.message : "gagal membaca file" });
    throw new Error("Tahap membaca file Telegram: " + (error instanceof Error ? error.message : "gagal membaca file"));
  }
  console.info("[KAZAMA TELEGRAM] reference stage completed", { stage: "telegram_download", kind: expectedKind || "unknown", bytesReceived: bytes.length });
  const fileName = filePath.split("/").pop() || "reference-file";
  let contentType = String(fileResponse.headers.get("content-type") || "application/octet-stream").split(";")[0].toLowerCase();
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  const extensionTypes: Record<string,string> = {
    jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",bmp:"image/bmp",avif:"image/avif",
    mp4:"video/mp4",mov:"video/quicktime",webm:"video/webm",m4v:"video/mp4",
    mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",ogg:"audio/ogg",oga:"audio/ogg",wav:"audio/wav",flac:"audio/flac"
  };
  const extensionType = extensionTypes[extension] || "";
  if (expectedKind && !contentType.startsWith(expectedKind + "/")) {
    if (extensionType.startsWith(expectedKind + "/")) contentType = extensionType;
    else if (contentType === "application/octet-stream" || contentType === "binary/octet-stream") contentType = expectedKind === "image" ? "image/jpeg" : expectedKind === "video" ? "video/mp4" : "audio/mpeg";
  } else if ((contentType === "application/octet-stream" || contentType === "binary/octet-stream") && extensionType) contentType = extensionType;
  const durationStartedAt=Date.now();
  const durationSeconds=expectedKind==="video"?await getTelegramVideoDurationSeconds(bytes):0;
  if(expectedKind==="video")console.info("[KAZAMA TELEGRAM] reference stage completed", { stage:"video_duration_probe", durationSeconds, elapsedMs:Date.now()-durationStartedAt });
  return { bytes, contentType, fileName, durationSeconds };
}
