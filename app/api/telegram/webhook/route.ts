import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { request as httpsRequest } from "node:https";
import { once } from "node:events";
import { createClient } from "@supabase/supabase-js";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";
import { UNIVERSE_VIDEO_MODELS, getUniversePriceOptions, getUniverseModeRule, getUniverseVideoModel } from "@/lib/universeai-video-catalog";
import { getUniverseAvailability } from "@/lib/universeai-availability";
import { issueUniverseUploadToken } from "@/lib/universeai-upload-token";
import { POSBOT_MODEL_CATALOG, getPosbotModel } from "@/lib/posbot-catalog";
import { getVideoInputSteps, getVideoStepIndex, getPreviousVideoStep, isVideoSessionExpired } from "@/lib/telegram-video-generator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "syd1";

type Flow = Record<string, any>;
type SeedanceModel = Record<string, any>;
function customerSafeTelegramError(value:any){
 const raw=String(value||"");
 if(/prompt wajib|prompt tidak boleh kosong/i.test(raw))return "Prompt belum diisi. Silakan tulis prompt video terlebih dahulu.";
 if(/prompt.*(melebihi|terlalu panjang|batas)|maksimal.*karakter/i.test(raw))return "Prompt terlalu panjang untuk model yang dipilih. Kurangi teks prompt lalu kirim kembali.";
 if(/saldo.*(tidak cukup|mencukupi)|insufficient.*balance/i.test(raw))return "Saldo Rupiah tidak mencukupi untuk model ini. Silakan isi saldo terlebih dahulu.";
 if(/foto referensi|referensi.*(tidak valid|belum)|jumlah.*foto/i.test(raw))return "Foto referensi belum sesuai persyaratan model. Periksa jumlah dan format foto, lalu coba lagi.";
 if(/akun belum tertaut|akun tidak ditemukan|silakan masuk/i.test(raw))return "Akun Telegram belum terhubung dengan akun KAZAMA AI. Hubungi admin untuk bantuan.";
 if(/timeout|timed out|melewati batas waktu|aborterror/i.test(raw))return "Permintaan terlalu lama mendapat respons. Silakan coba lagi beberapa saat.";
 if(/failed to get http url content/i.test(raw))return "File hasil belum dapat diambil untuk pengiriman. Sistem akan mencoba lagi otomatis.";
 if(/moderation|content.?policy|safety.?filter|public.?figure|celebrity|artist|sensitive.?scene|face|facial|motion.?reference|reference.?motion|tokoh publik|artis|adegan sensitif|wajah|gerakan acuan|nsfw|minor|under.?age|child|children|teen|sexual|nudity|explicit|inappropriate|policy.?violation|blocked.?content|unsafe.?content|anak.?anak|di bawah umur|bawah umur|wajah ditolak|subjek terdeteksi|pemeriksaan keamanan/i.test(raw))return "Permintaan ditolak oleh pemeriksaan keamanan. Hindari nama artis atau tokoh publik, adegan sensitif, serta foto wajah atau gerakan acuan yang tidak diizinkan. Ubah prompt atau referensi, lalu coba lagi.";
 if(/maintenance|maintainance|server sedang|sedang perawatan|service unavailable|temporarily unavailable|layanan sedang tidak tersedia|http\s*503|\b503\b|overload/i.test(raw))return "Layanan video KAZAMA sedang mengalami gangguan sementara.";
 return "Permintaan PosBot belum berhasil diproses. Coba periksa prompt dan foto referensi, lalu ulangi. Jika tetap gagal, hubungi admin KAZAMA AI.";
}
function dbAdmin() {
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

async function requestBufferWithProgress(url:string,method:string,headers:Record<string,string>,body:Buffer,timeoutMs:number,onProgress?:(percent:number)=>void):Promise<{statusCode:number;body:string}>{
 return new Promise((resolve,reject)=>{
  let parsed:URL;try{parsed=new URL(url);}catch{return reject(new Error("Tautan unggah tidak valid."));}
  if(parsed.protocol!=="https:")return reject(new Error("Tautan unggah tidak aman."));
  const req=httpsRequest(parsed,{method,headers:{...headers,"Content-Length":String(body.length),"Connection":"close"}},(res)=>{
   const chunks:Buffer[]=[];let received=0;
   res.on("data",(chunk:Buffer|string)=>{const part=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);received+=part.length;if(received<=1024*1024)chunks.push(part);});
   res.on("end",()=>resolve({statusCode:Number(res.statusCode||0),body:Buffer.concat(chunks).toString("utf8")}));
   res.on("error",reject);
  });
  req.setTimeout(timeoutMs,()=>req.destroy(new Error("Pengiriman file melewati batas waktu.")));
  req.on("error",reject);
  const chunkSize=256*1024;let offset=0,lastReported=-1;
  const writeNext=()=>{
   if(offset>=body.length){req.end();return;}
   const end=Math.min(body.length,offset+chunkSize),chunk=body.subarray(offset,end);
   req.write(chunk,(error:Error|null|undefined)=>{
    if(error){req.destroy(error);return;}
    offset=end;
    const percent=body.length?Math.min(99,Math.floor(offset/body.length*100)):99;
    if(onProgress&&(percent===99||percent-lastReported>=5)){lastReported=percent;try{onProgress(percent);}catch{}}
    writeNext();
   });
  };
  writeNext();
 });
}
function updateTelegramUploadProgress(chatId:number,messageId:number,percent:number,kind:string){
 const safe=Math.max(0,Math.min(100,Math.round(percent)));
 const text="⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+kind+"\nProgres unggah: "+safe+"%\n"+telegramProgressBar(safe)+"\n\nBot sedang mengirim file. Tunggu konfirmasi selesai.";
 void telegram("editMessageText",{chat_id:chatId,message_id:messageId,text}).catch(()=>{});
}
function telegramProgressBar(percent:number|null,width=10){if(percent===null)return "░".repeat(width);const filled=Math.max(0,Math.min(width,Math.round(percent/100*width)));return "▓".repeat(filled)+"░".repeat(width-filled);}
function telegramProgressLine(status:string,progress:number|null){const state=String(status||"processing").toLowerCase();const pct=progress===null&&["queued","pending","submitted"].includes(state)?0:progress;return pct===null?"Progres: "+telegramProgressBar(null)+"\nPersentase asli belum tersedia; tahap: "+state:pct+"%\n"+telegramProgressBar(pct);}
async function telegram(method: string, payload: Record<string, unknown>) {
  const response = await fetch(telegramApi() + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(String(data.description || "Telegram tidak dapat memproses permintaan."));
  return data;
}

async function telegramPhoto(chatId: number, photoBytes: ArrayBuffer, caption: string, replyMarkup: unknown) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption);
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

async function sendUniverseAiVideo(chatId:number, videoUrl:string, caption:string) {
  const parsed = new URL(videoUrl);
  if (parsed.protocol !== "https:") throw new Error("Tautan hasil video tidak aman.");
  const media = await fetch(parsed.toString(), { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(180000) });
  if (!media.ok || !media.body) throw new Error("Video selesai dibuat, tetapi file belum dapat diambil untuk dikirim.");
  const receivedType = String(media.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (!(receivedType.startsWith("video/") || receivedType === "application/octet-stream")) throw new Error("Hasil yang diterima bukan file video.");
  const declaredLength = Number(media.headers.get("content-length") || 0);
  if (declaredLength > 50 * 1024 * 1024) throw new Error("Ukuran video melebihi batas pengiriman Telegram.");
  const bytes = await media.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 50 * 1024 * 1024) throw new Error("Ukuran video tidak dapat dikirim melalui Telegram.");
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption);
  form.append("supports_streaming", "true");
  form.append("video", new Blob([bytes], { type: receivedType.startsWith("video/") ? receivedType : "video/mp4" }), "kazama-video.mp4");
  const response = await fetch(telegramApi() + "/sendVideo", { method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(180000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error("Telegram belum dapat menerima file video. Hasil tetap tersimpan di riwayat KAZAMA.");
  return data;
}
function telegramModelLabel(value:any) {
  const raw=String(value||"KAZAMA AI").trim();
  if (/^Seedance 2\.5 (?:Omni Reference|G1|G2|S1) 30s$|^Seedance 2\.5 30s$/i.test(raw)) return raw;
  const normalized=raw.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const aliases:[RegExp,string][]=[
    [/seedance 2 5 tk 480p|seedance 2 5 prime s1 30s(?: 480p)?/,"KAZAMA Video Engine 2.5 PRIME S1 30s"],
    [/seedance 2 5 jw flash 720p|seedance 2 5 flash s1 30s(?: 720p)?/,"KAZAMA Video Engine 2.5 Flash S1 30s"],
    [/seedance 2 5 7 720p|seedance 2 5 s1 30s/,"KAZAMA Video Engine 2.5 S1 30s"],
    [/seedance 2 5 ty 480p|seedance 2 5 vip 30s(?: 480p)?/,"KAZAMA Video Engine 2.5 VIP 30s"],
    [/seedance 2 5 ty xc 480p|seedance 2 5 vip2 30s(?: 480p)?/,"KAZAMA Video Engine 2.5 VIP2 30s"],
    [/seedance 2 5 max 720p|seedance 2 5 max s1/,"KAZAMA Video Engine 2.5 MAX S1"],
    [/seedance 2 5 mo 720p|seedance 2 5 max s3/,"KAZAMA Video Engine 2.5 MAX S3"],
    [/seedance 2 5 zh 720p 2|seedance 2 5 max s4/,"KAZAMA Video Engine 2.5 MAX S4"],
    [/wan 4 0 am 480p|happywan hemat 20s/,"KAZAMA Video Engine Hemat 20s"],
    [/hj happywan 480p|happywan s1 45s/,"KAZAMA Video Engine S1 45s"],
    [/wan 4 0 plus 1 720p|happywan hd 30s|happywan 30s hd/,"KAZAMA Video Engine 30s"],
    [/hj happywan 1080p|happywan s3 45s/,"KAZAMA Video Engine S3 45s"]
  ];
  const match=aliases.find(([pattern])=>pattern.test(normalized));
  if(match)return match[1];
  const matchMuse=raw.match(/^a?-?mu1musevideo(\d+)s[-_](?:\d+p)$/i);
  if(matchMuse)return "Muse Video "+matchMuse[1]+"s";
  const clean=raw.replace(/seedance(?:\s*of\s*legends)?|happy\s*wan|muse\s*ai/ig,"KAZAMA Video Engine").replace(/nexa\s*bot|relayrouter|dola(?:\s*pool)?|agnes(?:\s*ai)?/ig,"KAZAMA Video Engine").replace(/\b\d{3,4}\s*p\b/gi,"").replace(/\b(?:SD|HD|FHD|QHD|UHD)\b/gi,"").replace(/\s*[·|:/_-]\s*/g," ").replace(/\s{2,}/g," ").trim(); 
  return clean.replace(/universe\s*ai|universeai|universal\s*ai/ig,"KAZAMA Video Engine")||"KAZAMA AI";
}

type CallbackMessageContext = { messageId: number };
const callbackMessageContext = new AsyncLocalStorage<CallbackMessageContext>();

async function rememberMenuMessage(chatId: number, messageId: number) {
  try {
    const { error } = await dbAdmin().from("telegram_menu_messages").upsert({ chat_id: chatId, message_id: messageId, updated_at: new Date().toISOString() }, { onConflict: "chat_id" });
    if (error) console.error("[KAZAMA TELEGRAM] menu tracking failed:", error.message);
  } catch (error) { console.error("[KAZAMA TELEGRAM] menu tracking unavailable:", error); }
}
async function deleteTrackedMenu(chatId: number) {
  try {
    const db = dbAdmin();
    const { data } = await db.from("telegram_menu_messages").select("message_id").eq("chat_id", chatId).maybeSingle();
    if (data?.message_id) { try { await telegram("deleteMessage", { chat_id: chatId, message_id: Number(data.message_id) }); } catch (error) { console.warn("[KAZAMA TELEGRAM] old menu cleanup:", error); } }
    await db.from("telegram_menu_messages").delete().eq("chat_id", chatId);
  } catch (error) { console.error("[KAZAMA TELEGRAM] old menu cleanup failed:", error); }
}
let requiredGroupConfigCache: { data: any; expiresAt: number } | null = null;
async function requiredGroupConfig() {
  if (requiredGroupConfigCache && Date.now() < requiredGroupConfigCache.expiresAt) return requiredGroupConfigCache.data;
  const { data, error } = await dbAdmin().from("telegram_bot_config").select("required_group_chat_id,required_group_title,required_group_invite_link,activity_group_chat_id,activity_group_title,activity_group_thread_id,monitoring_group_chat_id,monitoring_group_title,monitoring_group_thread_id").eq("id", 1).maybeSingle();
  if (error) throw error;
  requiredGroupConfigCache = { data: data || null, expiresAt: Date.now() + 20_000 };
  return requiredGroupConfigCache.data;
}
const groupMembershipCache = new Map<string, { isMember: boolean; expiresAt: number }>();
async function isRequiredGroupMember(telegramId: number, forceRefresh = false) {
  const config = await requiredGroupConfig();
  const groupId = Number(config?.required_group_chat_id || 0);
  if (!groupId) return true;
  const cacheKey = String(groupId) + ":" + String(telegramId);
  const cached = groupMembershipCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.isMember;
  try {
    const result = await telegram("getChatMember", { chat_id: groupId, user_id: telegramId });
    const member = result.result || {};
    const isMember = ["creator", "administrator", "member"].includes(String(member.status || "")) || (String(member.status || "") === "restricted" && member.is_member === true);
    groupMembershipCache.set(cacheKey, { isMember, expiresAt: Date.now() + (isMember ? 60_000 : 10_000) });
    return isMember;
  } catch (error) { console.error("[KAZAMA TELEGRAM] group membership check failed:", error); return false; }
}

function isGeneratorCallbackAction(action: string) {
  return action === "open_video" || action === "open_universe" || action === "tool_video" || action.startsWith("pb_cat:") || action === "pb_refs_done" || action === "pb_confirm" || action === "pb_cancel" || action === "pb_prompt_text" || action === "pb_prompt_file" || action === "pb_offline" || action.startsWith("pb_") ||
    action === "seed_categories" || action === "ua_categories" || action.startsWith("seed_category:") ||
    action === "cancel_flow" || action === "refs_done" || action === "remove_last_ref" ||
    action === "edit_prompt" || action === "cancel_confirmation" ||
    action === "show_confirmation" || action === "confirm_generate" || action === "wan18_accept" || action === "sdur_back" || action.startsWith("seed_offline:") ||
    /^(seed_model|sdmodel|sdur|sratio|ua_model|ua_mode|ua_duration|ua_resolution|ua_aspect):/.test(action) || action.startsWith("ua_cat:") || action.startsWith("ua_page:") || action === "mc_category" || action.startsWith("mc_page:") || action.startsWith("mc_model:");
}

async function isTelegramAdmin(telegramId: number) {
  // Group members who have not started the bot do not have a KAZAMA account yet.
  // Treat them as non-admins instead of throwing into the webhook's group reply handler.
  let userId = "";
  try {
    userId = await telegramUserId(telegramId);
  } catch (error) {
    if (error instanceof Error && error.message === "Akun Telegram belum siap. Ketik /start terlebih dahulu.") {
      return false;
    }
    throw error;
  }
  const { data: profile, error } = await dbAdmin()
    .from("profiles")
    .select("email,is_admin")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return profile?.is_admin === true ||
    (!!profile?.email && !!process.env.KAZAMA_ADMIN_EMAIL &&
      String(profile.email).toLowerCase() === process.env.KAZAMA_ADMIN_EMAIL.toLowerCase());
}

async function showJoinRequired(chatId: number) {
  const config = await requiredGroupConfig();
  await say(chatId, "✦ KAZAMA AI · AKSES MEMBER\n\nUntuk menggunakan generator, bergabunglah terlebih dahulu ke grup resmi KAZAMA AI.\n\n📣 Grup: " + String(config?.required_group_title || "KAZAMA AI INFO") + "\n\nSetelah bergabung, tekan CEK KEANGGOTAAN agar akses dibuka otomatis.",
    { inline_keyboard: [[{ text: "📣 GABUNG GRUP KAZAMA AI", url: String(config?.required_group_invite_link || "https://t.me/") }], [{ text: "✅ CEK KEANGGOTAAN", callback_data: "check_group" }]] });
}

// Keep Telegram-to-KAZAMA account resolution warm between menu taps.
const telegramUserCache = new Map<number, { userId: string; expiresAt: number }>();


function styleTelegramReplyMarkup(markup: any) {
  if (!markup || !Array.isArray(markup.inline_keyboard)) return markup;
  const inline_keyboard = markup.inline_keyboard.map((row: any[]) =>
    row.map((button: any) => {
      if (!button || typeof button !== "object" || button.style) return button;
      const action = String(button.callback_data || "");
      const label = String(button.text || "");
      const danger = /^(cancel|delete|remove|seed_offline|affiliate_withdraw_cancel)/i.test(action) ||
        /BATAL|HAPUS|TUTUP|OFFLINE|TOLAK/i.test(label);
      const categoryMenu = action === "open_menu" || action === "mc_category" ||
        action.startsWith("ua_cat:") || action.startsWith("seed_category:") ||
        action === "ua_model:seedance_pro_30s";
      const universalAi = /^(ua_|mc_|wan18_accept$)/i.test(action);
      const success = universalAi || /^(confirm_generate|refs_done|check_group|seed_model:)/i.test(action) ||
        /GENERATE SEKARANG|SAYA SETUJU|SELESAI/i.test(label);
      return { ...button, style: categoryMenu ? "primary" : danger ? "danger" : success ? "success" : "primary" };
    })
  );
  return { ...markup, inline_keyboard };
}

async function say(chatId: number, text: string, replyMarkup?: any) {
  replyMarkup = styleTelegramReplyMarkup(replyMarkup);
  const context = callbackMessageContext.getStore();
  const callbackMessageId = Number(context?.messageId || 0);

  // Keep exactly one tracked bot message per private chat. This only deletes
  // the previous bot menu/reply; messages written by the user are untouched.
  await deleteTrackedMenu(chatId);
  if (callbackMessageId) {
    context!.messageId = 0;
    // A callback can refer to a bot message that is no longer the tracked one.
    try {
      await telegram("deleteMessage", { chat_id: chatId, message_id: callbackMessageId });
    } catch (error) {
      console.warn("[KAZAMA TELEGRAM] callback message cleanup skipped:", error);
    }
  }

  const result = await telegram("sendMessage", { chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
  const messageId = Number(result?.result?.message_id || 0);
  if (messageId) {
    await rememberMenuMessage(chatId, messageId);
    if (context) context.messageId = messageId;
  }
  return result;
}

async function sayVideoGenerator(chatId:number, text:string, replyMarkup?:any) {
  const markup=styleTelegramReplyMarkup(replyMarkup);
  const flowButtons=Array.isArray(markup?.inline_keyboard)&&markup.inline_keyboard.flat().some((button:any)=>/^pb_(?!select:|start:|again:|offline$)/.test(String(button?.callback_data||"")));
  if(flowButtons){
    if(markup?.inline_keyboard&&!markup.inline_keyboard.flat().some((button:any)=>button?.callback_data==="pb_restart"))markup.inline_keyboard.push([{text:"Ulangi dari Awal",callback_data:"pb_restart"}]);
    const {data:session}=await dbAdmin().from("telegram_video_sessions").select("pending_action").eq("telegram_chat_id",chatId).maybeSingle();
    try{
      const flow=JSON.parse(String(session?.pending_action||""));
      if(flow?.provider==="posbot"&&flow.step!=="submitting"&&flow.step!=="generating"){
        const steps=getVideoInputSteps(String(flow.model_id||""),String(flow.mode||""));
        const index=getVideoStepIndex(steps,String(flow.step||""));
        const title=String(steps[index]?.title||"Input");
        text="Langkah "+(index+1)+"/"+Math.max(1,steps.length)+" - "+title+"\n\n"+text;
      }
    }catch{}
  }
  const db=dbAdmin();
  const {data}=await db.from("telegram_menu_messages").select("message_id").eq("chat_id",chatId).maybeSingle();
  const messageId=Number(data?.message_id||0);
  if(messageId){
    try{
      const result=await telegram("editMessageText",{chat_id:chatId,message_id:messageId,text,...(markup?{reply_markup:markup}:{})});
      const context=callbackMessageContext.getStore();if(context)context.messageId=messageId;
      return result;
    }catch(error){
      const message=error instanceof Error?error.message:"";
      if(/message is not modified/i.test(message))return {ok:true,result:{message_id:messageId}};
      console.warn("[KAZAMA TELEGRAM] generator menu edit fallback:",message);
    }
  }
  const result=await telegram("sendMessage",{chat_id:chatId,text,...(markup?{reply_markup:markup}:{})});
  const newId=Number(result?.result?.message_id||0);
  if(newId)await rememberMenuMessage(chatId,newId);
  const context=callbackMessageContext.getStore();if(context&&newId)context.messageId=newId;
  return result;
}

function randomPassword() {
  return randomBytes(32).toString("hex") + "Aa1!";
}

async function ensureTelegramAccount(telegramUserId: number, from: any, chatId: number, referralCode?: string) {
  const displayName = [String(from?.first_name || ""), String(from?.last_name || "")]
    .filter(Boolean).join(" ").slice(0, 120);

  // Resolve the authoritative account mapping from the database on /start.
  // A stale process cache must never send new jobs to a previous profile.
  const db = dbAdmin();
  const [linkedResult, nativeResult] = await Promise.all([
    db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle(),
    db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle()
  ]);
  if (linkedResult.error) throw linkedResult.error;
  if (nativeResult.error) throw nativeResult.error;
  const existingUserId = String(linkedResult.data?.user_id || nativeResult.data?.user_id || "");
  if (existingUserId) {
    telegramUserCache.set(telegramUserId, { userId: existingUserId, expiresAt: Date.now() + 5 * 60_000 });
    if (displayName) void db.from("profiles").update({ display_name: displayName })
      .eq("id", existingUserId).is("display_name", null);
    return existingUserId;
  }

  const email = "tg-" + telegramUserId + "@telegram.kazamaai.my.id";
  const created = await db.auth.admin.createUser({
    email,
    password: randomPassword(),
    email_confirm: true,
    user_metadata: { full_name: from?.first_name || "Telegram User", telegram_user_id: String(telegramUserId) }
  });

  let user: any = created.data?.user || null;
  if (created.error) {
    const listed = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listed.error) throw new Error("Akun Telegram gagal dibuat.");
    user = listed.data.users.find((item: any) => item.email === email) || null;
    if (!user) throw new Error("Akun Telegram gagal dibuat: " + created.error.message);
  }
  if (!user?.id) throw new Error("Profil akun Telegram tidak ditemukan.");

  const { error: insertError } = await db.from("telegram_native_accounts").upsert({
    telegram_user_id: telegramUserId,
    user_id: user.id,
    telegram_chat_id: chatId,
    telegram_username: from?.username || null
  }, { onConflict: "telegram_user_id" });
  if (insertError) throw new Error("Akun Telegram gagal disimpan.");
  if (referralCode && /^[A-F0-9]{10}$/i.test(referralCode)) {
    const code = referralCode.toUpperCase();
    const { data: referrer } = await db.from("kazama_affiliate_accounts").select("user_id").eq("source", "telegram").eq("referral_code", code).maybeSingle();
    if (referrer?.user_id && referrer.user_id !== user.id) {
      const { error: referralError } = await db.from("kazama_affiliate_referrals").insert({ source: "telegram", referrer_user_id: referrer.user_id, referred_user_id: user.id, referral_code: code });
      if (referralError && referralError.code !== "23505") throw referralError;
    }
  }
  telegramUserCache.set(telegramUserId, { userId: String(user.id), expiresAt: Date.now() + 5 * 60_000 });
  return String(user.id);
}

async function telegramUserId(telegramId: number) {
  // Always use the current database mapping. Process-local cache can point to a
  // duplicate/previous profile after account linking or a new /start.
  const db = dbAdmin();
  const [linkedResult, nativeResult] = await Promise.all([
    db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
    db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
  ]);
  if (linkedResult.error) throw linkedResult.error;
  if (nativeResult.error) throw nativeResult.error;
  const userId = String(linkedResult.data?.user_id || nativeResult.data?.user_id || "");
  if (!userId) throw new Error("Akun Telegram belum siap. Ketik /start terlebih dahulu.");
  telegramUserCache.set(telegramId, { userId, expiresAt: Date.now() + 5 * 60_000 });
  return userId;
}

async function linkTelegramAccount(chatId: number, telegramId: number, code: string, username?: string) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!/^[A-F0-9]{10}$/.test(normalized)) {
    throw new Error("Format kode tautan tidak valid. Buat kode baru dari menu Akun website KAZAMA.");
  }
  const db = dbAdmin();
  const hash = createHash("sha256").update(normalized).digest("hex");
  const { data: entry, error: codeError } = await db.from("telegram_link_codes")
    .select("user_id,expires_at").eq("code_hash", hash)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (codeError || !entry) throw new Error("Kode tautan salah atau kedaluwarsa. Buat kode baru dari website.");

  const { data: currentLink, error: currentLinkError } = await db.from("telegram_account_links")
    .select("user_id").eq("telegram_user_id", telegramId).maybeSingle();
  if (currentLinkError) throw currentLinkError;
  if (currentLink?.user_id && currentLink.user_id !== entry.user_id) {
    throw new Error("Telegram ini sudah tertaut ke akun KAZAMA lain. Hubungi admin untuk pemindahan akun.");
  }

  const { data: native, error: nativeError } = await db.from("telegram_native_accounts")
    .select("user_id").eq("telegram_user_id", telegramId).maybeSingle();
  if (nativeError) throw nativeError;
  if (native?.user_id && native.user_id !== entry.user_id) {
    const [{ data: profile }, { count: jobs }, { count: ledger }] = await Promise.all([
      db.from("profiles").select("balance").eq("id", native.user_id).maybeSingle(),
      db.from("generation_jobs").select("id", { count: "exact", head: true }).eq("user_id", native.user_id),
      db.from("token_ledger").select("id", { count: "exact", head: true }).eq("user_id", native.user_id)
    ]);
    if (Number(profile?.balance || 0) !== 0 || Number(jobs || 0) > 0 || Number(ledger || 0) > 0) {
      throw new Error("Akun Telegram sudah memiliki saldo atau riwayat sendiri. Hubungi admin agar akun digabung dengan aman.");
    }
    const { error: moveError } = await db.from("telegram_native_accounts")
      .update({ user_id: entry.user_id }).eq("telegram_user_id", telegramId);
    if (moveError) throw moveError;
  }

  const { error: upsertError } = await db.from("telegram_account_links").upsert({
    telegram_user_id: telegramId,
    user_id: entry.user_id,
    telegram_chat_id: chatId,
    telegram_username: username || null,
    linked_at: new Date().toISOString()
  }, { onConflict: "telegram_user_id" });
  if (upsertError) throw new Error("Akun website gagal ditautkan. Hubungi admin KAZAMA.");
  await db.from("telegram_link_codes").delete().eq("code_hash", hash);
  await say(chatId, "✅ Akun website berhasil ditautkan. Saldo Rupiah dan riwayat generator sekarang menggunakan akun yang sama.");
}

async function saveFlow(telegramId: number, chatId: number, flow: Flow | null) {
  const db = dbAdmin();
  if (!flow) {
    const { error } = await db.from("telegram_video_sessions").delete().eq("telegram_user_id", telegramId);
    if (error) throw error;
    return;
  }
  const { error } = await db.from("telegram_video_sessions").upsert({
    telegram_user_id: telegramId,
    telegram_chat_id: chatId,
    pending_action: JSON.stringify(flow.provider === "posbot" ? { ...flow, last_activity_at: Date.now() } : flow),
    created_at: new Date().toISOString()
  }, { onConflict: "telegram_user_id" });
  if (error) {
    console.error("[KAZAMA TELEGRAM] flow save failed:", error.message);
    throw new Error("Sesi generator gagal disimpan. Silakan mulai ulang dengan /video.");
  }
}

async function claimPosbotGeneration(telegramId: number, chatId: number): Promise<any | null> {
  const db = dbAdmin();
  const { data, error } = await db.from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) throw error;
  const raw = String(data?.pending_action || "");
  if (!raw) return null;
  let flow: any;
  try { flow = JSON.parse(raw); } catch { return null; }
  if (!flow || flow.provider !== "posbot" || flow.step !== "confirm" || isVideoSessionExpired(flow)) return null;
  const claimed = { ...flow, step: "submitting", request_idempotency_key: String(flow.request_idempotency_key || crypto.randomUUID()), last_activity_at: Date.now() };
  const { data: updated, error: updateError } = await db.from("telegram_video_sessions")
    .update({ pending_action: JSON.stringify(claimed), telegram_chat_id: chatId })
    .eq("telegram_user_id", telegramId).eq("pending_action", raw)
    .select("telegram_user_id").maybeSingle();
  if (updateError) throw updateError;
  return updated ? claimed : null;
}

async function readFlow(telegramId: number): Promise<Flow | null> {
  const { data, error } = await dbAdmin().from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) throw error;
  const raw = String(data?.pending_action || "");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.provider === "posbot" && isVideoSessionExpired(parsed)) {
      await dbAdmin().from("telegram_video_sessions").delete().eq("telegram_user_id", telegramId);
      return { provider: "posbot_expired" };
    }
    return parsed;
  } catch {
    return null;
  }
}

async function setCommands() {
  await telegram("setMyCommands", {
    commands: [
      { command: "start", description: "Buka menu utama KAZAMA AI" }
    ]
  });
}

async function telegramAccount(telegramId: number) {
  const userId = await telegramUserId(telegramId);
  const db = dbAdmin();
  const [{ data: profile, error: profileError }, { data: linked, error: linkError }, { data: ledger, error: ledgerError }] = await Promise.all([
    db.from("profiles").select("id,email,balance,created_at,is_admin").eq("id", userId).single(),
    db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
    db.from("rupiah_ledger").select("amount_idr,note,entry_type,created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(5)
  ]);
  if (profileError) throw profileError;
  if (linkError) throw linkError;
  if (ledgerError) throw ledgerError;
  return { userId, profile, linked: !!linked?.user_id, ledger: ledger || [], credits: Math.round(Number(profile.balance || 0)), isAdmin: profile.is_admin === true || (!!profile.email && !!process.env.KAZAMA_ADMIN_EMAIL && String(profile.email).toLowerCase() === process.env.KAZAMA_ADMIN_EMAIL.toLowerCase()) };
}

async function showAffiliate(chatId: number, telegramId: number, origin: string) {
  const response = await fetch(origin + "/api/affiliate", {
    headers: { "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""), "x-kazama-telegram-user-id": String(telegramId) },
    cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || "Affiliate Telegram belum dapat dimuat.");
  const recent = (data.withdrawals || []).slice(0, 5).map((item: any) =>
    "• Rp" + Number(item.amount_idr || 0).toLocaleString("id-ID") + " · " +
    String(item.payout_method || "").toUpperCase() + " · " +
    String(item.status || "pending").toUpperCase()
  ).join("\n");
  await say(chatId,
    "🎁 AFFILIATE TELEGRAM · KAZAMA AI\n\n" +
    "Link referral khusus Telegram:\n" + data.account.link + "\n\n" +
    "Kode: " + data.account.referral_code + "\n" +
    "Teman terdaftar: " + Number(data.stats.friends || 0).toLocaleString("id-ID") + "\n" +
    "Saldo komisi Telegram: Rp" + Number(data.account.balance_idr || 0).toLocaleString("id-ID") + "\n" +
    "Total komisi: Rp" + Number(data.stats.earned_idr || 0).toLocaleString("id-ID") + "\n\n" +
    "Komisi 5% dari top up pertama minimal Rp50.000 setelah teman memakai layanan minimal Rp20.000. Maksimal Rp5.000 per teman dan Rp50.000 per bulan. Minimal penarikan Rp50.000.\n\n" +
    "Penarikan tidak langsung dikirim. Setiap pengajuan menunggu pemeriksaan dan persetujuan admin terlebih dahulu.\n\n" +
    "RIWAYAT PENARIKAN\n" + (recent || "Belum ada pengajuan penarikan.") + "\n\nSaldo affiliate Telegram terpisah dari Website.",
    { inline_keyboard: [
      [{ text: "💸 AJUKAN PENARIKAN", callback_data: "affiliate_withdraw_start" }],
      [{ text: "🔄 PERBARUI STATUS", callback_data: "menu_affiliate" }],
      [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]
    ] }
  );
  if (data.admin_totals && Array.isArray(data.admin_accounts)) {
    const accounts = data.admin_accounts.slice(0, 12).map((x: any) =>
      "• " + String(x.member_name || "Member") + " · " + String(x.source || "").toUpperCase() +
      "\n  Teman: " + Number(x.friends || 0) +
      " · Saldo: Rp" + Number(x.available_balance_idr || 0).toLocaleString("id-ID") +
      " · Komisi: Rp" + Number(x.earned_idr || 0).toLocaleString("id-ID")
    ).join("\n");
    const referrals = (data.admin_referrals || []).slice(0, 12).map((x: any) =>
      "• " + String(x.referrer_name || "Pengundang") + " → " + String(x.referred_name || "Member") +
      " · " + String(x.source || "").toUpperCase() +
      " · " + String(x.status || "") +
      " · Komisi Rp" + Number(x.commission_idr || 0).toLocaleString("id-ID")
    ).join("\n");
    await say(chatId,
      "🛡️ DASHBOARD AFFILIATE ADMIN\n\n" +
      "Total affiliate: " + Number(data.admin_totals.affiliates || 0) +
      "\nTotal teman terdaftar: " + Number(data.admin_totals.friends || 0) +
      "\nTotal saldo tersedia: Rp" + Number(data.admin_totals.available_idr || 0).toLocaleString("id-ID") +
      "\nTotal komisi tercatat: Rp" + Number(data.admin_totals.earned_idr || 0).toLocaleString("id-ID") +
      "\nPenarikan menunggu: Rp" + Number(data.admin_totals.pending_withdrawal_idr || 0).toLocaleString("id-ID") +
      "\n\nDAFTAR PENGUNDANG\n" + (accounts || "Belum ada affiliate.") +
      "\n\nSIAPA MENGUNDANG SIAPA\n" + (referrals || "Belum ada referral.") +
      "\n\nMenampilkan maksimal 12 data terbaru per daftar. Detail lengkap tersedia di dashboard website."
    );
  }
}

async function showCredits(chatId: number, telegramId: number) {
  const account = await telegramAccount(telegramId);
  const packages = [
    ["STARTER", 10000, 10000], ["PRO", 25000, 25000], ["PLUS", 50000, 50000],
    ["CREATOR · PALING LARIS", 100000, 100000], ["STUDIO", 200000, 200000],
    ["BUSINESS", 500000, 500000], ["ULTIMATE", 1000000, 1000000]
  ];
  const rows = packages.map(([name, credits, price], index) => [{ text: String(name) + " · Rp" + Number(price).toLocaleString("id-ID"), callback_data: "topup_pkg:" + index }]);
  const pendingGenerator = await readFlow(telegramId);
  if (pendingGenerator?.provider === "posbot" && pendingGenerator.step === "confirm") rows.push([{ text: "↩️ Lanjutkan Generate", callback_data: "pb_check_balance" }]);
  rows.push([{ text: "🆘 Bantuan pembayaran", callback_data: "support_category:payment_issue" }]);
  rows.push([{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]);
  await say(chatId,
    "💳 SALDO & HARGA RUPIAH\n\nSaldo tersedia: Rp" + account.credits.toLocaleString("id-ID") + "\n\nPAKET ISI SALDO KAZAMA AI\n" +
    packages.map(([name, credits, price]) => "• " + name + ": Rp" + Number(price).toLocaleString("id-ID")).join("\n") +
    "\n\nIsi saldo diproses otomatis setelah pembayaran QRIS terverifikasi.",
    { inline_keyboard: rows }
  );
}

async function showAccount(chatId: number, telegramId: number, from: any = {}) {
  const account = await telegramAccount(telegramId);
  const telegramName = [String(from?.first_name || ""), String(from?.last_name || "")].filter(Boolean).join(" ").trim();
  const telegramUsername = String(from?.username || "").trim();
  const history = account.ledger.length ? account.ledger.map((item: any) => {
    const amount = Number(item.amount_idr || 0);
    return "• " + String(item.note || item.entry_type || "Transaksi") + ": " + (amount > 0 ? "+Rp" : amount < 0 ? "−Rp" : "Rp") + Math.abs(amount).toLocaleString("id-ID");
  }).join("\n") : "Belum ada transaksi Rupiah.";
  await say(chatId,
    "👤 MY ACCOUNT · KAZAMA AI\n\nJenis akun: " + (account.isAdmin ? "ADMIN" : "USER") +
    "\nNama Telegram: " + (telegramName || (telegramUsername ? "@" + telegramUsername : "Tidak tersedia")) +
    "\nUsername Telegram: " + (telegramUsername ? "@" + telegramUsername : "Belum memasang username") +
    "\nTelegram ID: " + telegramId +
    "\nMetode pendaftaran: Telegram" +
    "\nSaldo: Rp" + account.credits.toLocaleString("id-ID") +
    "\nDibuat: " + new Date(account.profile.created_at).toLocaleDateString("id-ID") +
    "\n\nRIWAYAT SALDO RUPIAH TERBARU\n" + history,
    { inline_keyboard: [
      [{ text: "💰 Refresh Saldo Rupiah", callback_data: "menu_credits" }],
      [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]
    ] }
  );
}

async function showHelp(chatId: number) {
  await say(chatId,
    "🆘 PUSAT BANTUAN · KAZAMA AI\n\nPilih kategori kendala untuk membuat laporan langsung ke tim admin.\n\n• Video gagal dibuat\n• Rupiah atau saldo bermasalah\n• Upload foto / video / audio\n• Akun Telegram\n• Pembayaran dan top up",
    { inline_keyboard: [
      [{ text: "🎬 Video gagal dibuat", callback_data: "support_category:generation_failed" }],
      [{ text: "💳 Rupiah / saldo", callback_data: "support_category:credit_issue" }],
      [{ text: "📎 Upload referensi", callback_data: "support_category:upload_issue" }],
      [{ text: "👤 Akun / login", callback_data: "support_category:account_issue" }],
      [{ text: "💰 Pembayaran / top up", callback_data: "support_category:payment_issue" }],
      [{ text: "Lainnya", callback_data: "support_category:other" }],
      [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]
    ] }
  );
}

async function showAdminPanel(chatId: number, telegramId: number, origin: string) {
  const account = await telegramAccount(telegramId);
  if (!account.isAdmin) {
    await say(chatId, "⛔ Akses Admin Panel hanya tersedia untuk akun admin KAZAMA AI.");
    return;
  }
  const db = dbAdmin();
  const [{ count: users, error: usersError }, { count: tickets, error: ticketsError }] = await Promise.all([
    db.from("profiles").select("id", { count: "exact", head: true }),
    db.from("support_tickets").select("id", { count: "exact", head: true }).in("status", ["open", "in_progress"])
  ]);
  if (usersError) throw usersError;
  if (ticketsError) throw ticketsError;
  await say(chatId,
    "🛡️ ADMIN PANEL · KAZAMA AI\n\nAkses admin terverifikasi.\nTotal akun: " + Number(users || 0).toLocaleString("id-ID") +
    "\nLaporan bantuan aktif: " + Number(tickets || 0).toLocaleString("id-ID") +
    "\nSaldo Rupiah pelanggan dikelola melalui sistem dompet KAZAMA.\n\nPilih pemeriksaan:",
    { inline_keyboard: [
      [{ text: "📨 Lihat laporan bantuan terbaru", callback_data: "admin_tickets" }],
      [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]
    ] }
  );
}

async function showMenu(chatId: number, telegramId: number, from: any = {}) {
  const userId = await telegramUserId(telegramId);
  const { data: profile, error } = await dbAdmin().from("profiles").select("email,balance,is_admin").eq("id", userId).single();
  if (error) throw error;
  const credits = Math.round(Number(profile.balance || 0));
  const isAdmin = profile.is_admin === true || (!!profile.email && !!process.env.KAZAMA_ADMIN_EMAIL &&
    String(profile.email).toLowerCase() === process.env.KAZAMA_ADMIN_EMAIL.toLowerCase());
  const displayName = [String(from?.first_name || ""), String(from?.last_name || "")].filter(Boolean).join(" ").trim()
    || (from?.username ? "@" + String(from.username) : "Pengguna Telegram");
  const rows: any[] = [
    [{ text: "🟢 🎬 VIDEO GENERATOR · 10 MODEL", callback_data: "open_video" }],
    [{ text: "🔵 💰 Saldo Saya · Rp" + credits.toLocaleString("id-ID"), callback_data: "menu_credits" }],
    [{ text: "🟡 💰 Isi Saldo Rupiah", callback_data: "menu_credits" }],
    [{ text: "🔴 🆘 Pusat Bantuan", callback_data: "menu_support" }],
    [{ text: "🔷 👤 My Account", callback_data: "menu_account" }],
    [{ text: "🟣 🎁 Affiliate Telegram", callback_data: "menu_affiliate" }],
  ];
  if (isAdmin) rows.push([{ text: "🟠 🛡️ Admin Panel", callback_data: "menu_admin" }]);
  await say(chatId,
    "✦━━━━━━━━━━━━━━━━━━━━✦\n" +
    "      K A Z A M A  A I\n" +
    "       VIDEO GENERATOR\n" +
    "✦━━━━━━━━━━━━━━━━━━━━✦\n\n" +
    "Selamat datang! 👋\n\n" +
    "Studio kreatif AI untuk mengubah ide dan referensi menjadi video.\n\n" +
    "👤 AKUN MEMBER\n" +
    "Nama: " + displayName + "\n" +
    "Telegram ID: " + telegramId + "\n" +
    "Saldo: Rp" + credits.toLocaleString("id-ID") + "\n" +
    "Status: " + (isAdmin ? "🛡️ ADMIN" : "💎 MEMBER") + "\n\n" +
    "Pilih layanan yang ingin kamu gunakan:",
    { inline_keyboard: rows }
  );
}
function extractRows(value: any, depth = 0): SeedanceModel[] {
  if (depth > 5 || value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.filter((item: any) => item && typeof item === "object" &&
      (item.id || item.model_id || item.name || item.title));
  }
  if (typeof value !== "object") return [];
  for (const key of ["data", "models", "items", "results", "result"]) {
    const rows = extractRows(value[key], depth + 1);
    if (rows.length) return rows;
  }
  return [];
}

async function seedanceCall(origin: string, telegramId: number, body?: any, query = "models") {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) throw new Error("Layanan generator belum dikonfigurasi.");
  const url = origin + "/api/seedance" + (body ? "" : "?resource=" + query);
  console.info("[KAZAMA TELEGRAM] Seedance catalog request", { method: body ? "POST" : "GET", query, origin });
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      "x-kazama-internal-secret": secret,
      "x-kazama-telegram-user-id": String(telegramId),
      ...(body ? { "Content-Type": "application/json", "Idempotency-Key": String(body.idempotency_key || crypto.randomUUID()) } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(body ? 90000 : 30000)
  });
  const data = await response.json().catch(() => ({}));
  console.info("[KAZAMA TELEGRAM] Seedance catalog response", { status: response.status, ok: response.ok, dataIsArray: Array.isArray(data?.data), dataKeys: data && typeof data === "object" ? Object.keys(data).slice(0, 12) : [] });
  if (!response.ok || data.ok === false) { console.warn("[KAZAMA TELEGRAM] video catalog request rejected", { status: response.status, detail: String(data.error || data.detail || "request rejected").slice(0, 300) }); throw new Error("Layanan video sedang tidak tersedia. Coba lagi beberapa saat."); }
  return data;
}

function seedanceInfo(model: SeedanceModel) {
  const credits = Number(model?.customer_price_idr || (Number(model?.customer_credits || 0) * 10));
  const promptCandidates=[model?.prompt_max,model?.max_prompt_length,model?.max_prompt_chars,model?.maxPromptChars,model?.maxPromptLength,model?.prompt_max_length,model?.prompt_limit,model?.promptLimit,model?.max_prompt,model?.promptMax,model?.limits?.prompt,model?.inputs?.prompt?.max,model?.inputs?.prompt?.max_length,model?.inputs?.prompt?.maxLength,model?.input_schema?.properties?.prompt?.maxLength,model?.schema?.properties?.prompt?.maxLength,model?.parameters?.properties?.prompt?.maxLength];
  const promptMax=promptCandidates.map(Number).find((value:number)=>Number.isFinite(value)&&value>0)||20000;
  const durations = Array.isArray(model?.durations)
    ? model.durations.map(Number).filter((value: number) => Number.isFinite(value) && value > 0)
    : [];
  const max = (kind: string) => {
    const value = Number(model?.inputs?.[kind]?.max || 0);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  };
  const identity = [model?.name, model?.title, model?.id, model?.model_id].filter(Boolean).join(" ");
  const isHjPromo=/^hj_happywan_(?:s1_480p|s3_1080p)$/i.test(String(model?.id||model?.model_id||""));
  const isHappyWan = isHjPromo || /happywan|wan\s*4[._ -]?0\s*(?:am|az)\s*480p|wan\s*4[._ -]?0\s*plus[ -]?1\s*720p/i.test(identity);
  return {
    id: String(model?.id || model?.model_id || ""),
    label: String(model?.name || model?.title || model?.id || "Video Model"),
    credits,
    promptMax,
    durations,
    ratios: Array.isArray(model?.aspect_ratios) ? model.aspect_ratios.map(String) : [],
    images: max("images"),
    videos: max("videos"),
    audios: max("audio"),
    isMagi: String(model?.name || "").startsWith("MAGI-2"),
    isHappyWan,isHjPromo,
    flatPrice: isHappyWan?credits:0,
    resolution:String(model?._generation_resolution||model?.resolution||""),
    pricePerSecond: 0
  };
}

let videoModelsCache: { origin: string; expiresAt: number; models: any[] } | null = null;
let videoModelsPending: Promise<any[]> | null = null;

async function getVideoModels(origin: string, telegramId: number) {
  const now = Date.now();
  if (videoModelsCache && videoModelsCache.origin === origin && videoModelsCache.expiresAt > now) {
    return videoModelsCache.models;
  }
  if (videoModelsPending) return videoModelsPending;

  videoModelsPending = (async () => {
  const catalog = await seedanceCall(origin, telegramId, undefined, "models");
  const rows = extractRows(catalog?.data || catalog);
  console.info("[KAZAMA TELEGRAM] Legacy catalogue check", { rows: rows.length });
  const approvedKazamaLabels=new Set(["KAZAMA Video Engine 2.5 PRIME S1 30s","KAZAMA Video Engine 2.5 Flash S1 30s","KAZAMA Video Engine 2.5 S1 30s","KAZAMA Video Engine 2.5 VIP 30s","KAZAMA Video Engine 2.5 VIP2 30s","KAZAMA Video Engine 2.5 MAX S1","KAZAMA Video Engine 2.5 MAX S2","KAZAMA Video Engine 2.5 MAX S3","KAZAMA Video Engine 2.5 MAX S4","KAZAMA Video Engine Hemat 20s","KAZAMA Video Engine S1 45s","KAZAMA Video Engine HD 30s","KAZAMA Video Engine S3 45s"]);
  const seedance = rows.map((model: any) => {
    const info = seedanceInfo(model);
    info.label = String(info.label||"KAZAMA Video Engine").replace(/seedance(?:\\s*of\\s*legends)?/ig,"KAZAMA Video Engine").replace(/nexa\\s*bot|relayrouter|dola(?:\\s*pool)?|agnes(?:\\s*ai)?/ig,"KAZAMA Video Engine");
    const sourceName = String(model?.name||"") + " " + info.id;
    const version = /happywan|wan\s*4[._ -]?0\s*az\s*480p|wan\s*4[._ -]?0\s*az\s*480p/i.test(sourceName) ? "happywan" : /seedance\s*2[._ -]?5/i.test(sourceName) ? "2.5" : /seedance\s*2[._ -]?0/i.test(sourceName) ? "2.0" : "";
    return { ...model, id: info.id, label: info.label, version, credits: info.credits, isHjPromo:info.isHjPromo, maxDuration: info.durations.length ? Math.max(...info.durations) : 0 };
  }).filter((model: any) => model.id && model.version && approvedKazamaLabels.has(String(model.label||"")) && (model.availability === "offline" || model.credits > 0))
    .sort((a: any, b: any) => (a.availability === "offline" ? 1 : 0) - (b.availability === "offline" ? 1 : 0) || a.credits - b.credits || String(a.label).localeCompare(String(b.label)));
  const models = seedance.map((model: any) => ({ ...model, provider: "seedance" }));
  console.info("[KAZAMA TELEGRAM] Legacy model menu prepared", { total: models.length });
  const sorted = models;
  videoModelsCache = { origin, expiresAt: Date.now() + 30_000, models: sorted };
  return sorted;
  })();

  try {
    return await videoModelsPending;
  } finally {
    videoModelsPending = null;
  }
}

async function getUniverseVideoModels() {
  const availability = await getUniverseAvailability();
  return Object.values(UNIVERSE_VIDEO_MODELS).map((model: any) => {
    const prices = getUniversePriceOptions(model);
    const price = prices.length ? Math.min(...prices.map((item: any) => Number(item.customer_price_idr || 0))) : 0;
    const duration = model.durationLabel || (model.fixedDuration ? model.fixedDuration + " detik" : (model.durationOptions || []).join(", ") + " detik");
    const resolution = model.hideResolution ? "" : (model.fixedResolution || model.defaultResolution || (model.resolutionOptions || []).join("/"));
    return {
      id: model.id, name: model.name, category: model.category,
      duration: duration ? [duration] : [], resolution: resolution ? [resolution] : [],
      price_idr: price, credits: price, availability: availability[String(model.id)] || "offline"
    };
  });
}
async function showUniverseCategories(chatId: number) {
  const motionControlIds = new Set(["kling_mc_26_std", "kling_mc_26_pro", "kling_mc_30_std", "motion_control_std"]);
  const models = (await getUniverseVideoModels()).filter((model: any) => !motionControlIds.has(String(model.id)));
  if (!models.length) throw new Error("Belum ada model video yang tersedia.");
  const categories = Array.from(new Set(models.map((model: any) => String(model.category || "Lainnya")))).sort();
  const rows: any[] = categories.map(category => [{
    text: "▣ " + category.toUpperCase() + " · " + models.filter((model: any) => String(model.category || "Lainnya") === category).length + " MODEL",
    callback_data: "ua_cat:" + category
  }]);
  rows.push([{ text: "↩️ KEMBALI", callback_data: "open_video" }]);
  await say(chatId, "▣ GENERATOR PRO\nPilih kategori model video:", { inline_keyboard: rows });
}
async function universePrice(model: any, mode: string, resolution: string, selectedDuration?: number) {
  const options = getUniversePriceOptions(model);
  const matches = (item: any, selectedMode: string) => String(item.mode || "") === selectedMode && String(item.resolution) === resolution && (!selectedDuration || Number(item.duration) === selectedDuration);
  const option = options.find((item: any) => matches(item, mode)) ||
    options.find((item: any) => matches(item, "")) || options[0];
  if (!option) throw new Error("Harga model belum tersedia.");
  return { price: Number(option.customer_price_idr), credits: Number(option.customer_price_idr), duration: Number(option.duration) };
}
async function prepareUniverseFlow(chatId: number, telegramId: number, model: any, mode: string, resolution: string, selectedAspect?: string, selectedDuration?: number) {
  const rule = getUniverseModeRule(model, mode);
  const duration = Number(selectedDuration ?? rule.fixedDuration ?? model.fixedDuration ?? model.durationOptions?.[0] ?? 15);
  const price = await universePrice(model, mode, resolution, duration);
  const videoIsOptional = Boolean(rule.videoOptional ?? model.videoOptional);
  const limits = { images: Number(rule.imagesMax ?? model.imagesMax ?? 0), videos: Number((rule.videoRequired ?? model.videoRequired) || videoIsOptional ? 1 : 0) };
  const flow: Flow = {
    provider: "universeai", step: "refs", model_id: model.id, label: model.name, mode,
    duration, resolution, hide_resolution: Boolean(model.hideResolution), aspect: String(selectedAspect || rule.defaultAspect || model.defaultAspect || "9:16"),
    credits: price.credits, customer_price_idr: price.price, refs: { images: [], videos: [] },
    limits, prompt_required: Boolean(rule.promptRequired ?? model.promptRequired),
    prompt_max: Number(rule.promptMax ?? model.promptMax ?? 5000),
    idempotency_key: "telegram-" + crypto.randomUUID(), session_nonce: crypto.randomUUID()
  };
  const needsRefs = limits.images > 0 || limits.videos > 0;
  await saveFlow(telegramId, chatId, flow);
  if (needsRefs) {
    const minImages = Number(rule.imagesMin ?? model.imagesMin ?? 0);
    const requirements = [
      limits.images ? "Foto: " + minImages + "–" + limits.images : "",
      limits.videos ? (rule.videoRequired ?? model.videoRequired) ? "Video: wajib 1 file" : "Video: opsional 1 file" : ""
    ].filter(Boolean).join("\n");
    const uploadTypes = [
      limits.images ? (minImages > 0 ? "foto " + (minImages === limits.images ? "tepat " + limits.images : minImages + "–" + limits.images) : "hingga " + limits.images + " foto (opsional)") : "",
      limits.videos ? ((rule.videoRequired ?? model.videoRequired) ? "1 video referensi" : "opsional 1 video referensi") : ""
    ].filter(Boolean);
    const uploadInstruction = "\n\nKirim " + uploadTypes.join(" dan ") +
      " sesuai batas di atas. Kirim satu per satu (maksimal 20 MB per file). Setelah semua file terkirim, tekan Selesai & lanjut.";
    await say(chatId, "📎 REFERENSI VIDEO · " + model.name + "\n\n" + requirements +
      uploadInstruction,
      { inline_keyboard: [[{ text: "Selesai & lanjut", callback_data: "refs_done" }], [{ text: "↩️ KEMBALI KE DAFTAR MODEL", callback_data: "cancel_flow" }]] });
  } else {
    flow.step = "prompt";
    await saveFlow(telegramId, chatId, flow);
    await say(chatId, "✍️ TULIS PROMPT VIDEO\n\nKirim prompt sesuai adegan. Jika prompt panjang, kirim sebagai file .txt. Jika prompt opsional, kirim SKIP untuk melanjutkan tanpa prompt.");
  }
}
async function showUniverseAspectOptions(chatId: number, telegramId: number, model: any, mode: string, resolution: string, selectedDuration?: number) {
  const rule = getUniverseModeRule(model, mode);
  const aspects = Array.isArray(rule.aspectOptions) && rule.aspectOptions.length
    ? rule.aspectOptions.map(String)
    : (Array.isArray(model.aspectOptions) ? model.aspectOptions.map(String) : []);
  if (aspects.length > 1) {
    await saveFlow(telegramId, chatId, {
      provider: "universeai", step: "aspect", model_id: model.id, label: model.name,
      mode, resolution, ...(selectedDuration ? { duration: selectedDuration } : {})
    });
    await say(chatId, "📐 PILIH RASIO VIDEO · " + telegramModelLabel(model.name), {
      inline_keyboard: aspects.map((aspect: string, index: number) => [{
        text: aspect.toUpperCase(),
        callback_data: "ua_aspect:" + index
      }]).concat([[{ text: "Batalkan", callback_data: "cancel_flow" }]])
    });
    return;
  }
  await prepareUniverseFlow(chatId, telegramId, model, mode, resolution, aspects[0] || rule.defaultAspect || model.defaultAspect || "9:16", selectedDuration);
}

async function startUniverseFlow(chatId: number, telegramId: number, modelId: string, adultConsentAccepted = false) {
  const model = getUniverseVideoModel(modelId);
  if (!model) throw new Error("Model video tidak tersedia. Buka ulang katalog.");
  const availability = await getUniverseAvailability();
  if (availability[model.id] !== "online") throw new Error("🔴 Model " + telegramModelLabel(model.name) + " sedang OFFLINE. Generate belum bisa dimulai. Silakan pilih model lain atau coba lagi nanti.");
  if (model.id === "wan30_max_spicy" && !adultConsentAccepted) {
    await saveFlow(telegramId, chatId, { provider: "universeai", step: "wan_consent", model_id: model.id, label: model.name });
    await say(chatId, "🔞 PEMBERITAHUAN KONTEN 18+\n\nSaya berusia minimal 18 tahun dan bertanggung jawab penuh atas konten yang saya buat. Saya tidak akan membuat konten yang melibatkan anak di bawah umur, wajah orang asli tanpa persetujuannya, atau konten untuk penipuan, pemerasan, dan pelanggaran hukum.\\n\\nPilih setuju untuk melanjutkan menggunakan model ini.", { inline_keyboard: [[{ text: "✅ SAYA SETUJU", callback_data: "wan18_accept" }], [{ text: "❌ BATAL", callback_data: "cancel_flow" }]] });
    return;
  }
  if (model.modeRequired && model.modes?.length) {
    await saveFlow(telegramId, chatId, { provider: "universeai", step: "mode", model_id: model.id, label: model.name });
    await say(chatId, "🎬 " + model.name + "\n\nPilih mode:", {
      inline_keyboard: model.modes.map((mode: string) => [{ text: mode === "image-to-video" || mode === "i2v" || mode === "first-end-frame" ? "Image to Video" : mode === "text-to-video" || mode === "t2v" ? "Text to Video" : mode === "video-to-video" ? "Referensi Video to Video" : mode, callback_data: "ua_mode:" + model.id + ":" + mode }]).concat([[{ text: "Batalkan", callback_data: "cancel_flow" }]])
    });
    return;
  }
  // Resolution stays internal: select the model's configured default without exposing a customer-facing choice.
  const internalResolution = String(model.fixedResolution || model.defaultResolution || model.resolutionOptions?.[0] || "720p");
  await showUniverseAspectOptions(chatId, telegramId, model, model.modes?.[0] || "", internalResolution);
}
const universeMediaLocks = new Map<number, Promise<void>>();
async function handleUniverseMediaMessage(chatId: number, telegramId: number, origin: string, flow: Flow, message: any) {
  const previous = universeMediaLocks.get(telegramId) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  universeMediaLocks.set(telegramId, current);
  await previous.catch(() => {});
  try {
    return await handleUniverseMediaMessageLocked(chatId, telegramId, origin, flow, message);
  } finally {
    release();
    if (universeMediaLocks.get(telegramId) === current) universeMediaLocks.delete(telegramId);
  }
}
async function handleUniverseMediaMessageLocked(chatId: number, telegramId: number, origin: string, flow: Flow, message: any) {
  if (flow.step === "refs_uploading") {
    // Another webhook instance may be handling the previous file. Wait for its
    // persisted state transition, then process this Telegram update instead of dropping it.
    for (let attempt = 0; attempt < 180; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      const latest = await readFlow(telegramId).catch(() => null);
      if (!latest || latest.provider !== "universeai" || latest.session_nonce !== flow.session_nonce) return true;
      if (latest.step !== "refs_uploading") return handleUniverseMediaMessageLocked(chatId, telegramId, origin, latest, message);
    }
    await say(chatId, "Unggahan sebelumnya masih diproses. File ini belum dibuang; silakan kirim ulang jika belum muncul konfirmasi.");
    return true;
  }
  if (flow.step !== "refs") { await say(chatId, "Sesi ini tidak sedang menerima referensi. Ikuti instruksi terakhir atau ketik /videoai untuk memulai ulang."); return true; }
  const photoId = message.photo?.length ? String(message.photo[message.photo.length - 1].file_id) : "";
  const videoId = message.video?.file_id ? String(message.video.file_id) : "";
  const documentId = message.document?.file_id ? String(message.document.file_id) : "";
  let kind: "image" | "video" | "" = "", fileId = "", fileName = "";
  if (photoId) { kind = "image"; fileId = photoId; fileName = "telegram-photo.jpg"; }
  else if (videoId) { kind = "video"; fileId = videoId; fileName = String(message.video.file_name || "telegram-video.mp4"); }
  else if (documentId) {
    const mime = String(message.document?.mime_type || "").toLowerCase();
    fileName = String(message.document?.file_name || "");
    if (mime.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(fileName)) kind = "image";
    else if (mime.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(fileName)) kind = "video";
    fileId = documentId;
  }
  if (!kind || !fileId) { await say(chatId, "Model video ini menerima foto JPG/PNG/WEBP atau video MP4/MOV/WEBM. Kirim file yang sesuai."); return true; }
  const model = getUniverseVideoModel(String(flow.model_id || ""));
  if (!model) throw new Error("Model sesi tidak ditemukan.");
  const limits = flow.limits || {};
  const field = kind === "image" ? "images" : "videos";
  const current = Array.isArray(flow.refs?.[field]) ? flow.refs[field] : [];
  const limit = Number(limits[field] || 0);
  if (!limit || current.length >= limit) { await say(chatId, "Batas referensi " + (kind === "image" ? "foto" : "video") + " untuk model ini sudah tercapai."); return true; }
  const initialUploadText="⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+kind+"\nProgres unggah: 0%\n"+telegramProgressBar(0)+"\n\nBot sedang menyiapkan satu file.";
  let uploadMessageId=Number(flow.ref_upload_message_id||0);
  if(uploadMessageId){try{await telegram("editMessageText",{chat_id:chatId,message_id:uploadMessageId,text:initialUploadText});}catch{uploadMessageId=0;}}
  if(!uploadMessageId){const uploadMessage=await say(chatId,initialUploadText);uploadMessageId=Number(uploadMessage?.result?.message_id||0);}
  flow.ref_upload_message_id=uploadMessageId;
  await saveFlow(telegramId,chatId,{...flow,step:"refs_uploading",ref_upload_message_id:uploadMessageId});
  let lastUploadPercent=-10;const onUploadProgress=(percent:number)=>{if(uploadMessageId&&(percent===100||percent-lastUploadPercent>=10)){lastUploadPercent=percent;updateTelegramUploadProgress(chatId,uploadMessageId,percent,kind==="image"?"Foto":"Video");}};
  let referenceStage = "telegram_download";
  try {
    const file = await telegramFile(fileId, kind);
    referenceStage = "file_validation";
    const max = kind === "image" ? 10 * 1024 * 1024 : 20 * 1024 * 1024;
    if (file.bytes.length > max) throw new Error(kind === "image" ? "Foto maksimal 10 MB." : "Video Telegram maksimal 20 MB.");
    const mime = String(file.contentType || "").toLowerCase();
    const allowed = kind === "image" ? ["image/jpeg", "image/png", "image/webp"] : ["video/mp4", "video/quicktime", "video/webm"];
    if (!allowed.includes(mime)) throw new Error("Format referensi tidak didukung. Gunakan JPG/PNG/WEBP atau MP4/MOV/WEBM.");
    const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : mime === "video/quicktime" ? "mov" : mime === "video/webm" ? "webm" : "mp4";
    const requestedName = kind === "image" ? "telegram-photo." + ext : String(fileName || "telegram-video." + ext);
    const safeName = requestedName.toLowerCase().endsWith("." + ext) ? requestedName : "telegram-video." + ext;
    // Ask the provider for a signed upload URL directly from this server.
    // This avoids a fragile server-to-self request through the public KAZAMA domain.
    referenceStage = "request_provider_upload_url";
    const providerApiKey = String(process.env.UAI_KEY || process.env.UNIVERSEAI_API_KEY || "");
    if (!providerApiKey) throw new Error("Upload provider belum dikonfigurasi.");
    let providerResponse: Response;
    try {
      providerResponse = await fetch("https://api.universeai.id/v1/uploads", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + providerApiKey,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({ filename: safeName, content_type: mime, size: file.bytes.length }),
        cache: "no-store",
        signal: AbortSignal.timeout(20000)
      });
    } catch (providerError) {
      console.error("[KAZAMA TELEGRAM] provider upload URL request network failure", {
        stage: referenceStage,
        error: providerError instanceof Error ? providerError.message.slice(0, 180) : "network_error"
      });
      throw new Error("Koneksi ke layanan penyimpanan referensi sedang gagal. Silakan coba lagi.");
    }
    const providerRaw = await providerResponse.text();
    let providerPayload: any = {};
    try { providerPayload = providerRaw ? JSON.parse(providerRaw) : {}; } catch {}
    const prepared = providerPayload?.data || providerPayload;
    if (!providerResponse.ok) {
      console.error("[KAZAMA TELEGRAM] provider rejected upload URL request", {
        status: providerResponse.status,
        code: String(prepared?.error_code || prepared?.code || prepared?.error?.code || "").slice(0, 100),
        message: String(prepared?.message || prepared?.msg || prepared?.error?.message || "").replace(/[\\r\\n\\t]+/g, " ").slice(0, 180)
      });
      throw new Error("Layanan penyimpanan belum dapat menyiapkan unggahan. Silakan coba lagi.");
    }
    const uploadUrl = String(prepared?.upload_url || "");
    const fileUrl = String(prepared?.file_url || "");
    const uploadMethod = String(prepared?.method || "PUT");
    const uploadContentType = String(prepared?.content_type || mime);
    let parsedUploadUrl: URL, parsedFileUrl: URL;
    try { parsedUploadUrl = new URL(uploadUrl); parsedFileUrl = new URL(fileUrl); }
    catch { throw new Error("Layanan penyimpanan memberikan tautan unggah yang tidak valid."); }
    if (parsedUploadUrl.protocol !== "https:" || parsedFileUrl.protocol !== "https:" || uploadMethod !== "PUT" || !fileUrl) {
      throw new Error("Layanan penyimpanan memberikan konfigurasi unggah yang tidak valid.");
    }
    const uploadDb = dbAdmin();
    const [{ data: linkedAccount, error: linkedAccountError }, { data: nativeAccount, error: nativeAccountError }] = await Promise.all([
      uploadDb.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
      uploadDb.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
    ]);
    if (linkedAccountError) throw linkedAccountError;
    if (nativeAccountError) throw nativeAccountError;
    const ownerUserId = String(linkedAccount?.user_id || nativeAccount?.user_id || "");
    if (!ownerUserId) throw new Error("Akun Telegram belum tertaut atau belum dibuat.");
    const result = {
      url: fileUrl,
      upload_token: issueUniverseUploadToken(ownerUserId, fileUrl, kind)
    };
    referenceStage = "upload_reference_direct_to_provider_storage";
    const uploaded = await requestBufferWithProgress(uploadUrl, uploadMethod, { "Content-Type": uploadContentType }, file.bytes, 90000, onUploadProgress);
    if (uploaded.statusCode < 200 || uploaded.statusCode >= 300) {
      console.error("[KAZAMA TELEGRAM] provider storage upload rejected", {
        stage: referenceStage,
        status: uploaded.statusCode,
        response: String(uploaded.body || "").slice(0, 180)
      });
      throw new Error("Referensi gagal dikirim ke penyimpanan. Silakan kirim ulang.");
    }
    if (uploadMessageId) updateTelegramUploadProgress(chatId, uploadMessageId, 100, kind === "image" ? "Foto" : "Video");
    const currentFlow = await readFlow(telegramId);
    if (!currentFlow || currentFlow.provider !== "universeai" || currentFlow.session_nonce !== flow.session_nonce) return true;
    currentFlow.refs = { ...(currentFlow.refs || {}), [field]: [...(currentFlow.refs?.[field] || []), { url: result.url, upload_token: result.upload_token }] };
    currentFlow.step = "refs";
    currentFlow.lastRefField = field;
    const modelRule = getUniverseModeRule(model, String(currentFlow.mode || ""));
    const minImages = Number(modelRule.imagesMin ?? model.imagesMin ?? 0);
    const refsReady = (currentFlow.refs.images || []).length >= minImages &&
      (!(modelRule.videoRequired ?? model.videoRequired) || (currentFlow.refs.videos || []).length > 0);
    const pendingPrompt = String(currentFlow.pending_prompt || "").trim();
    if (pendingPrompt && refsReady) {
      delete currentFlow.pending_prompt;
      currentFlow.prompt = pendingPrompt;
      await showGenerationConfirmation(chatId, telegramId, currentFlow);
      return true;
    }
    await saveFlow(telegramId, chatId, currentFlow);
    const successText="✅ Referensi berhasil disimpan.\nFoto: "+currentFlow.refs.images.length+"/"+Number(limits.images||0)+" · Video: "+currentFlow.refs.videos.length+"/"+Number(limits.videos||0)+"\n\n"+(pendingPrompt?"Prompt sudah disimpan. Kirim referensi yang masih kurang atau tekan Selesai & lanjut.":"Kirim file berikutnya atau tekan Selesai & lanjut.");
    const successMarkup={inline_keyboard:[[ {text:"Selesai & lanjut",callback_data:"refs_done"} ],[ {text:"↩️ Hapus file terakhir",callback_data:"remove_last_ref"} ],[ {text:"Batalkan",callback_data:"cancel_flow"} ]]};
    try{if(uploadMessageId)await telegram("editMessageText",{chat_id:chatId,message_id:uploadMessageId,text:successText,reply_markup:styleTelegramReplyMarkup(successMarkup)});else await say(chatId,successText,successMarkup);}catch{await say(chatId,successText,successMarkup);}
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Upload referensi gagal.";
    const safeDiagnostic = "Tahap " + referenceStage + " gagal. Periksa log server untuk detail aman.";
    console.error("[KAZAMA TELEGRAM] reference upload failed", { stage: referenceStage, kind, error: safeDiagnostic });
    await saveFlow(telegramId, chatId, null);
    await say(chatId, "❌ REFERENSI GAGAL DISIMPAN\n\n" + detail + "\n\nSesi dihentikan. Tidak ada Rupiah yang dipotong. Ketik /videoai untuk memulai ulang.");
  }
  return true;
}
async function sendUniverseGenerate(chatId: number, telegramId: number, origin: string, flow: Flow) {
  const model = getUniverseVideoModel(String(flow.model_id || ""));
  if (!model) throw new Error("Model tidak tersedia.");
  const rule = getUniverseModeRule(model, String(flow.mode || ""));
  const images = Array.isArray(flow.refs?.images) ? flow.refs.images : [];
  const video = Array.isArray(flow.refs?.videos) && flow.refs.videos.length ? flow.refs.videos[0] : null;
  if (images.length < Number(rule.imagesMin ?? model.imagesMin ?? 0)) throw new Error("Jumlah foto referensi belum memenuhi syarat model.");
  if ((rule.videoRequired ?? model.videoRequired) && !video) throw new Error("Model ini wajib menggunakan video referensi.");
  const response = await fetch(origin + "/api/universeai/generate", {
    method: "POST", headers: { "Content-Type": "application/json", "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""), "x-kazama-telegram-user-id": String(telegramId), "Idempotency-Key": String(flow.idempotency_key || "") },
    body: JSON.stringify({ model: model.id, ...(model.modes?.length ? { mode: flow.mode || (video ? "r2v" : images.length > 0 ? "i2v" : "t2v") } : {}), prompt: flow.prompt || "", images, video, duration: flow.duration, resolution: flow.resolution, aspect: flow.aspect, ...(model.id === "wan30_max_spicy" ? { adult_content_acknowledged: true } : {}), idempotency_key: flow.idempotency_key }),
    cache: "no-store", signal: AbortSignal.timeout(45000)
  });
  const rawResponse = await response.text();
  let result: any = {};
  try { result = rawResponse ? JSON.parse(rawResponse) : {}; } catch {
    console.error("[KAZAMA TELEGRAM] Universal AI endpoint returned non-JSON response", { status: response.status, body: rawResponse.slice(0, 500) });
    result = { error: "Layanan video mengembalikan respons tidak valid (HTTP " + response.status + ")." };
  }
  if (!response.ok || !result.ok) {
    if (result.job_id) {
      await saveFlow(telegramId, chatId, null);
      await say(chatId, "⚠️ TUGAS TERCATAT, PERLU PEMERIKSAAN\n\nID riwayat: " + String(result.job_id) + "\nJangan menekan generate ulang. Jangan mengirim generate ulang. Hubungi admin KAZAMA untuk pemeriksaan.");
      return;
    }
    await saveFlow(telegramId, chatId, { ...flow, step: "confirm" });
    const rawDetail = typeof result.error === "string" ? result.error : result.error && typeof result.error === "object" ? String(result.error.message || result.error.msg || result.error.detail || JSON.stringify(result.error)) : "Video belum berhasil dikirim ke antrean (HTTP " + response.status + ").";
    const detail = customerSafeTelegramError(rawDetail);
    console.error("[KAZAMA TELEGRAM] Universal AI generate request rejected", { status: response.status, detail: detail.slice(0, 600) });
    const creditNote=result.credit_refunded===true?"":result.credit_refunded===false?" Pengembalian saldo Rupiah belum terkonfirmasi; hubungi admin KAZAMA sebelum mencoba lagi.":"";throw new Error(detail+creditNote);
  }
  await saveFlow(telegramId, chatId, null);
  const initialStatus=String(result.status||"processing").toLowerCase();const initialProgress=10;
  const progressMessage = await say(chatId,
    "🎬 VIDEO SEDANG DIPROSES\n\n" +
    "Durasi: " + Number(flow.duration) + " detik\nRasio: " + String(flow.ratio) +
    "\nID riwayat: " + String(result.job_id || "-") +
    "\nStatus: " + initialStatus + "\n" + telegramProgressLine(initialStatus,initialProgress) +
    "\n\n⏳ Pesan ini diperbarui otomatis.");
  await rememberTelegramProgressMessage(telegramId, String(result.job_id || ""), Number(progressMessage?.result?.message_id || 0));
}
async function showUniverseCategory(chatId: number, category: string, offset = 0) {
  const models = await getUniverseVideoModels();
  const selected = (category === "__all__" ? models : models.filter((model: any) => model.category === category))
    .slice()
    .sort((a: any, b: any) => (a.availability === "offline" ? 1 : 0) - (b.availability === "offline" ? 1 : 0) || Number(a.price_idr || 0) - Number(b.price_idr || 0));
  if (!selected.length) throw new Error("Kategori " + category + " tidak tersedia saat ini.");
  const pageSize = 8;
  const page = Math.max(0, Math.min(Math.floor(offset / pageSize), Math.floor((selected.length - 1) / pageSize)));
  const pageOffset = page * pageSize;
  const pageModels = selected.slice(pageOffset, pageOffset + pageSize);
  const pageCount = Math.ceil(selected.length / pageSize);

  // Compact display only: keep each original model name and its existing metadata on one button.
  // Telegram limits inline button text, so shorten the display label only when necessary.
  const rows: any[] = pageModels.map((model: any) => {
    const duration = Array.isArray(model.duration) && model.duration.length
      ? model.duration.join(", ").replace(/detik/gi, "dtk").replace(/Mengikuti video\s*\(/i, "(").replace(/\(maks\.\s*/i, "maks ").replace(/\)/g, "")
      : "";
    const price = model.availability === "offline" ? "" : model.price_idr ? "Rp" + Number(model.price_idr).toLocaleString("id-ID") : "";
    const isOmniFlash = String(model.id || "").startsWith("omni_flash_");
    const details = [duration, price].filter(Boolean).join(" · ");
    const publicName = telegramModelLabel(model.name);
    const fullLabel = isOmniFlash ? publicName : [publicName, details].filter(Boolean).join(" · ");
    const label = fullLabel.length <= 64
      ? fullLabel
      : publicName.slice(0, Math.max(1, 64 - (details.length ? details.length + 3 : 0))) + (details ? " · " + details : "");
    const statusLabel = model.availability === "online" ? "🟢 " : "🔴 OFFLINE · ";
    return [{ text: (statusLabel + label).slice(0, 64), callback_data: "ua_model:" + model.id }];
  });
  // Universal AI categories stay isolated: never append PosBot models here.
  const navigation: any[] = [];
  if (page > 0) navigation.push({ text: "⬅️ Sebelumnya", callback_data: "ua_page:" + category + ":" + (pageOffset - pageSize) });
  if (page + 1 < pageCount) navigation.push({ text: "Berikutnya ➡️", callback_data: "ua_page:" + category + ":" + (pageOffset + pageSize) });
  if (navigation.length) rows.push(navigation);
  rows.push([{ text: "↩️ KEMBALI KE KATEGORI PRO", callback_data: "ua_categories" }]);
  rows.push([{ text: "🏠 MENU UTAMA", callback_data: "open_menu" }]);
  await say(chatId,
    "▣ KAZAMA AI · " + (category === "__all__" ? "MODEL" : category.toUpperCase()) +
    "\n\nPILIH MODEL VIDEO · Halaman " + (page + 1) + "/" + pageCount +
    " · Total " + selected.length + " model",
    { inline_keyboard: rows }
  );
}
async function showMotionControlCategory(chatId: number, offset = 0) {
  const selected = (await getUniverseVideoModels())
    .filter((model: any) => String(model.category || "").toLowerCase() === "motion control")
    .slice()
    .sort((a: any, b: any) => (a.availability === "offline" ? 1 : 0) - (b.availability === "offline" ? 1 : 0) || Number(a.price_idr || 0) - Number(b.price_idr || 0));
  if (!selected.length) throw new Error("Model Motion Control belum tersedia.");

  const pageSize = 8;
  const page = Math.max(0, Math.min(Math.floor(offset / pageSize), Math.floor((selected.length - 1) / pageSize)));
  const pageOffset = page * pageSize;
  const pageModels = selected.slice(pageOffset, pageOffset + pageSize);
  const pageCount = Math.ceil(selected.length / pageSize);

  const rows: any[] = pageModels.map((model: any) => {
    if (String(model.id) === "kling_mc_30_pro") {
      return [{ text: (model.availability === "online" ? "🟢 Motion Control Pro 30s Rp8.000" : "🔴 OFFLINE · Motion Control Pro 30s"), callback_data: "mc_model:" + model.id }];
    }
    const rawName = String(model.name || "Motion Control");
    const name = rawName
      .replace(/^Motion Control Standard/i, "MC Standard")
      .replace(/Kling Motion Control/gi, "Kling MC")
      .replace(/\s*[·|]\s*(?:\d+\s*(?:detik|seconds?|s)|\d{3,4}p).*$/i, "")
      .replace(/\bStandard\b/gi, "Std")
      .trim();
    const durationValue = Array.isArray(model.duration) && model.duration.length ? String(model.duration[0]) : "30s";
    const duration = /maks|mengikuti|video/i.test(durationValue)
      ? "30s"
      : durationValue.replace(/\s*detik/gi, "s").replace(/\s*seconds?/gi, "s").replace(/\s+/g, "");
    const price = model.availability === "offline" ? "" : "Rp" + Math.round(Number(model.price_idr || 0)).toLocaleString("id-ID");
    const label = name + " " + duration + " " + price;
    const statusLabel = model.availability === "online" ? "🟢 " : "🔴 OFFLINE · ";
    return [{ text: (statusLabel + label).slice(0, 64), callback_data: "mc_model:" + model.id }];
  });

  const navigation: any[] = [];
  if (page > 0) navigation.push({ text: "⬅️ Sebelumnya", callback_data: "mc_page:" + (pageOffset - pageSize) });
  if (page + 1 < pageCount) navigation.push({ text: "Berikutnya ➡️", callback_data: "mc_page:" + (pageOffset + pageSize) });
  if (navigation.length) rows.push(navigation);
  rows.push([{ text: "↩️ KEMBALI KE KATEGORI PRO", callback_data: "ua_categories" }]);
  rows.push([{ text: "🏠 MENU UTAMA", callback_data: "open_menu" }]);

  await say(chatId,
    "▣ KAZAMA AI · MOTION CONTROL\n" +
    "Pilih model yang ingin digunakan · Halaman " + (page + 1) + "/" + pageCount,
    { inline_keyboard: rows }
  );
}
async function showSeedanceCategories(chatId: number) {
  await say(chatId, "▣ PILIH VERSI VIDEO", {
    inline_keyboard: [
      [{ text: "▣ HAPPYWAN", callback_data: "seed_category:happywan" }],
      [{ text: "▣ SEEDANCE 2.5", callback_data: "seed_category:2.5" }],
            [{ text: "↩️ KEMBALI", callback_data: "open_video" }]
    ]
  });
}


function telegramVideoPublicName(name:string) {
 return String(name||"Video AI").trim();
}
const POSBOT_MODELS = POSBOT_MODEL_CATALOG.map((model) => ({
 id:model.id,name:telegramVideoPublicName(model.name),price:model.price_idr,cost:model.cost_idr,max:model.max_images,prompt:model.prompt_max,duration:model.duration,
 resolution:(String(model.name).match(/\b(480p|720p|1080p|2k|4k)\b/i)?.[1]|| (model.id==="upscale_video"?"Mengikuti video sumber":"Tidak ditentukan")),
 maxVideos:model.max_videos,maxAudio:model.max_audio,requiredInputs:[...model.required_inputs],optionalInputs:[...model.optional_inputs],modes:[...model.modes],category:model.category
}));
async function showPosbotModels(chatId:number, origin:string, category:string) {
 let data:any={};
 try { const response=await fetch(origin+"/api/posbot/models",{cache:"no-store",signal:AbortSignal.timeout(8000)});data=await response.json().catch(()=>({}));if(!response.ok||!data.ok||!Array.isArray(data.models))data={}; } catch { data={}; }
 const rows:any[]=[];
 const allowed=POSBOT_MODELS.slice().sort((a:any,b:any)=>a.price-b.price||a.cost-b.cost);
 let online=0;
 for(const def of allowed){
  const item=(data.models||[]).find((x:any)=>String(x.id||x.model_key)===def.id);
  const offline=String(item?.status||"").toLowerCase()==="offline";
  if(!offline)online++;
  const resolution=def.resolution!=="Tidak ditentukan"?" · "+def.resolution:"";
  const label="🎬 "+def.name+resolution+" — Rp"+def.price.toLocaleString("id-ID");
  rows.push([{text:(offline?"🔴 "+def.name+" · OFFLINE":label).slice(0,64),callback_data:offline?"pb_offline":"pb_select:"+def.id}]);
 }
 rows.push([{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]);
 const intro="KAZAMA AI  /  VIDEO STUDIO\n━━━━━━━━━━━━━━━━━━\n\nPilih satu model untuk memulai.\nSetiap model akan memandu kamu sesuai foto, video, dan prompt yang dibutuhkan.\n\n"+online+" model tersedia dari "+allowed.length+". Nama, resolusi, dan harga mengikuti katalog.";
 await sayVideoGenerator(chatId,intro,{inline_keyboard:rows});
}
async function promptPosbotReferences(chatId:number,flow:any) {
 const images=Array.isArray(flow.refs?.images)?flow.refs.images.length:0;
 const videos=Array.isArray(flow.refs?.videos)?flow.refs.videos.length:0;
 const isVideoStep=String(flow.step)==="videos";
 const max=isVideoStep?Number(flow.max_videos||0):Number(flow.max_images||0);
 const current=isVideoStep?videos:images;
 const min=isVideoStep?0:(flow.model_id==="wan3_ref_720p_30s"?0:1);
 const label=isVideoStep?"video acuan":"gambar";
 const lines=[String(flow.label||"Model video"),(isVideoStep?"Video":"Gambar")+" "+current+"/"+max];
 if(flow.model_id==="wan3_ref_720p_30s")lines.push("Minimal total 1 file gambar atau video.");
 const finishLabel=isVideoStep&&current===0?"Lewati":"✅ SELESAI KIRIM";
 const rows:any[]=[];
 if(current>=min)rows.push([{text:finishLabel,callback_data:isVideoStep?"pb_skip_videos":"pb_refs_done"}]);
 if(current>0)rows.push([{text:"↩️ HAPUS TERAKHIR",callback_data:"pb_remove_last"}]);
 rows.push([{text:"Ulangi dari Awal",callback_data:"pb_restart"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]);
 await sayVideoGenerator(chatId,"✦ INPUT REFERENSI\n━━━━━━━━━━━━━━━━━━\n"+String(flow.label||"Model video")+"\n\n"+(isVideoStep?"🎞 VIDEO ACUAN":"🖼 FOTO REFERENSI")+"\nProgress file: "+current+"/"+max+"\n\nKirim "+label+" satu per satu. File maksimal 20 MB. Setelah semua terkirim, tekan tombol selesai.",{inline_keyboard:rows});
}
async function showPosbotPrompt(chatId:number,flow:any) {
 const rows:any[]=[];
 if(flow.model_id==="kling4_ref_720p_15s")rows.push([{text:"📋 Lihat Daftar Rujukan",callback_data:"pb_refs_list"}]);
 rows.push([{text:"💡 Contoh Prompt",callback_data:"pb_prompt_example"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]);
 const warning=flow.model_id==="sd26_720p_30s"?"⚠️ Foto wajah orang asli dapat ditolak oleh pemeriksaan keamanan.\n\n":"";
 const guidance=flow.model_id==="kling4_ref_720p_15s"?"Gunakan @Image1, @Image2, dan @Video1 untuk menunjuk file referensi.":flow.model_id==="wan3_ref_720p_30s"?"Gunakan @Image1 atau @Video1 untuk menunjuk referensi. Durasi hasil + total durasi video referensi maksimal 30 detik.":"Jelaskan subjek, gerakan, suasana, dan gerakan kamera yang diinginkan.";
 await sayVideoGenerator(chatId,warning+"LANGKAH PROMPT\n\n"+guidance+"\n\nKetik prompt video lalu kirim sebagai pesan. Maksimal "+Number(flow.prompt_max||0).toLocaleString("id-ID")+" karakter.",{inline_keyboard:rows});
}
async function showPosbotModelCard(chatId:number,modelId:string) {
 const model=POSBOT_MODELS.find(x=>x.id===modelId); if(!model) throw new Error("Model tidak ditemukan.");
 const needs=model.id==="kling_30_std"?"1 foto karakter dan 1 video gerakan, maksimal 30 detik. Tanpa prompt.":
 model.id==="upscale_video"?"1 video maksimal 30 detik. Pilih skala 2x/4x dan FPS 60/30.":
 model.id==="happywan_480p_25s"?"1–10 foto acuan dan prompt gerakan. Durasi tetap 25 detik; rasio 9:16 atau 16:9.":
 model.id==="kling4_ref_720p_15s"?"1–10 gambar referensi, opsional 0–5 video acuan, dan prompt. Rujuk media dengan @Image1, @Video1, dan seterusnya.":
 model.id==="wan3_ref_720p_30s"?"1–9 gambar dan/atau 1–5 video gerakan, minimal 1 file, serta prompt. Durasi output + total video acuan maksimal 30 detik.":
 model.id==="sd26_720p_30s"?"Pilih mode teks, gambar, atau referensi; mode gambar/referensi memakai 1–10 gambar. Wajah orang asli ditolak filter.":
 "1–50 gambar referensi dan prompt. Rasio mengikuti media referensi.";
 const minImages=model.id==="wan3_ref_720p_30s"?0:(model.max>0?1:0);
 const minVideos=["kling4_ref_720p_15s","wan3_ref_720p_30s"].includes(model.id)?0:(model.maxVideos>0?1:0);
 const inputs=[model.max>0?"Foto: "+minImages+"–"+model.max+" file":"",model.maxVideos>0?"Video: "+minVideos+"–"+model.maxVideos+" file":"",model.prompt>0?"Prompt: diperlukan":"Prompt: tidak diperlukan","Ukuran maksimal: 20 MB per file",model.id==="sd26_720p_30s"?"Audio: termasuk dalam hasil video":""].filter(Boolean).join("\n");
 await sayVideoGenerator(chatId,"KAZAMA AI  /  DETAIL MODEL\n━━━━━━━━━━━━━━━━━━\n\n"+model.name+"\nHarga: Rp"+model.price.toLocaleString("id-ID")+"\nDurasi: "+model.duration+" detik\nResolusi: "+model.resolution+"\n\nYANG PERLU DISIAPKAN\n"+inputs+"\n\nPANDUAN\n"+needs+"\n\nTekan Mulai jika bahan sudah siap.",{inline_keyboard:[[{text:"▶ MULAI",callback_data:"pb_start:"+model.id}],[{text:"← KEMBALI KE MODEL",callback_data:"open_video"}]]});
}
async function startPosbotFlow(chatId:number,telegramId:number,origin:string,modelId:string) {
 const model=POSBOT_MODELS.find(x=>x.id===modelId); if(!model) throw new Error("Model tidak ditemukan.");
 const account=await telegramAccount(telegramId);
 const price=account.isAdmin?0:model.price;
 const id=model.id;
 const steps=getVideoInputSteps(id);
 const step=id==="sd26_720p_30s"?"mode":id==="kling_30_std"?"motion_image":id==="upscale_video"?"upscale_video":"refs";
 const flow:any={provider:"posbot",step,workflow_steps:steps,model_id:id,label:model.name,credits:model.price,prompt_max:model.prompt,max_images:model.max,max_videos:model.maxVideos,max_audio:model.maxAudio,refs:{images:[],videos:[],audios:[]},duration:model.duration,supports_aspect:id==="happywan_480p_25s",mode:"r2v",video_durations:[],request_idempotency_key:crypto.randomUUID(),last_activity_at:Date.now()};
 await saveFlow(telegramId,chatId,flow);
 if(id==="sd26_720p_30s"){await sayVideoGenerator(chatId,"✦ PILIH CARA MEMBUAT VIDEO\n━━━━━━━━━━━━━━━━━━\n"+model.name+"\n\nPilih jenis input yang akan digunakan:",{inline_keyboard:[[{text:"✍️ TEKS → VIDEO",callback_data:"pb_mode:t2v"}],[{text:"🖼 FOTO → VIDEO",callback_data:"pb_mode:i2v"}],[{text:"🎞 REFERENSI VIDEO",callback_data:"pb_mode:r2v"}],[{text:"✕ BATAL",callback_data:"pb_cancel"}],[{text:"← KEMBALI",callback_data:"pb_back"}]]});return;}
 if(id==="kling_30_std"){await sayVideoGenerator(chatId,"✦ LANGKAH 1 · FOTO KARAKTER\n━━━━━━━━━━━━━━━━━━\n🖼 Kirim 1 foto karakter yang akan dianimasikan.",{inline_keyboard:[[{text:"✕ BATAL",callback_data:"pb_cancel"}],[{text:"← KEMBALI",callback_data:"pb_back"}]]});return;}
 if(id==="upscale_video"){await sayVideoGenerator(chatId,"✦ LANGKAH 1 · VIDEO SUMBER\n━━━━━━━━━━━━━━━━━━\n🎞 Kirim 1 video yang ingin ditingkatkan kualitas tampilannya. Maksimal 30 detik.",{inline_keyboard:[[{text:"✕ BATAL",callback_data:"pb_cancel"}],[{text:"← KEMBALI",callback_data:"pb_back"}]]});return;}
 if(id==="happywan_480p_25s"){await promptPosbotReferences(chatId,flow);return;}
 await promptPosbotReferences(chatId,flow);
}
async function uploadPosbotTelegramMedia(telegramId:number,fileId:string,kind:"image"|"video"|"audio") {
 const file=await telegramFile(fileId,kind);
 if(file.bytes.length>20*1024*1024) throw new Error("Ukuran referensi maksimal 20 MB.");
 const extByType:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm","audio/mpeg":"mp3","audio/mp4":"m4a","audio/aac":"aac","audio/ogg":"ogg","audio/wav":"wav"};
 const ext=extByType[file.contentType]||(kind==="image"?"jpg":kind==="video"?"mp4":"mp3");
 const path=String(telegramId)+"/posbot/"+crypto.randomUUID()+"."+ext;
 const db=dbAdmin();
 const {error}=await db.storage.from("universeai-inputs").upload(path,file.bytes,{contentType:file.contentType,upsert:false});
 if(error) throw new Error("File referensi belum dapat disiapkan.");
 const {data,error:signError}=await db.storage.from("universeai-inputs").createSignedUrl(path,86400);
 if(signError||!data?.signedUrl) throw new Error("File referensi belum dapat disiapkan.");
 return data.signedUrl;
}
async function showPosbotConfirmation(chatId:number,telegramId:number,flow:any) {
 const model=POSBOT_MODELS.find(x=>x.id===String(flow.model_id||""));
 if(!model) throw new Error("Model tidak tersedia.");
 const account=await telegramAccount(telegramId);
 const admin=account.isAdmin===true;
 const balance=Math.max(0,Number(account.credits||0));
 const cost=admin?0:Math.max(0,Number(flow.credits||0));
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
 const ratioInfo=flow.supports_aspect?"\nRasio: "+String(flow.ratio||"Belum dipilih"):"";
 const optionsInfo=flow.model_id==="upscale_video"?"\nSkala: "+Number(flow.scale||2)+"x\nFPS: "+Number(flow.fps||60):"";
 const durationInfo=flow.model_id==="wan3_ref_720p_30s"?"\nDurasi video referensi: "+Number(flow.total_video_duration||0)+" detik":"";
 const message="KAZAMA AI  /  KONFIRMASI GENERATE\n━━━━━━━━━━━━━━━━━━\n\n"+
  "MODEL\n"+String(flow.label||"Video Generator")+
  "\nResolusi: "+String(model.resolution||"Tidak ditentukan")+
  "\n\nBIAYA\n"+(admin?"Gratis untuk admin":"Rp"+cost.toLocaleString("id-ID"))+
  "\nSaldo saat ini: Rp"+balance.toLocaleString("id-ID")+
  "\nSisa setelah proses: Rp"+remaining.toLocaleString("id-ID")+(enough?"":"\nKekurangan: Rp"+(cost-balance).toLocaleString("id-ID"))+
  "\n\nDETAIL\nDurasi hasil: "+Number(flow.duration||0)+" detik"+
  durationInfo+optionsInfo+ratioInfo+
  "\nFoto: "+imageCount+" file\nVideo: "+videoCount+" file"+
  (audioCount?"\nAudio: "+audioCount+" file":"")+
  promptInfo+
  "\n\n"+(enough?"Periksa detail di atas. Saldo baru dipotong setelah kamu menekan Generate.":"Saldo belum mencukupi. Input tetap disimpan; isi saldo untuk melanjutkan.");
 await saveFlow(telegramId,chatId,{...flow,step:"confirm"});
 const buttons:any[]=[];
 if(enough)buttons.push([{text:"Generate",callback_data:"pb_confirm"}]);
 else buttons.push([{text:"Isi Saldo",callback_data:"menu_credits"}],[{text:"Cek Saldo & Lanjut",callback_data:"pb_check_balance"}]);
 buttons.push([{text:"✏️ UBAH INPUT",callback_data:"pb_back"}]);
 if(Number(flow.prompt_max||0)>0)buttons.push([{text:"Ubah Prompt",callback_data:"pb_edit_prompt"}]);
 buttons.push([{text:"Batal",callback_data:"pb_cancel"}]);
 await sayVideoGenerator(chatId,message,{inline_keyboard:buttons});
}
async function sendPosbotGenerate(chatId:number,telegramId:number,origin:string,flow:any) {
 const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const model=POSBOT_MODELS.find(x=>x.id===String(flow.model_id||""));
 if(!model) throw new Error("Model tidak tersedia.");
 const account=await telegramAccount(telegramId);
 const idem=String(flow.request_idempotency_key||crypto.randomUUID());
 let response:Response;
 try {
  response=await fetch(origin+"/api/posbot/generate",{method:"POST",headers:{"Content-Type":"application/json","x-kazama-internal-secret":secret,"x-kazama-telegram-user-id":String(telegramId),"Idempotency-Key":idem},body:JSON.stringify({model:model.id,prompt:String(flow.prompt||""),images:Array.isArray(flow.refs?.images)?flow.refs.images:[],videos:Array.isArray(flow.refs?.videos)?flow.refs.videos:[],audio_url:Array.isArray(flow.refs?.audios)?flow.refs.audios[0]:"",mode:String(flow.mode||""),scale:Number(flow.scale||2),fps:Number(flow.fps||60),duration:Number(flow.duration||model.duration),total_video_duration:Number(flow.total_video_duration||0),...(flow.supports_aspect&&["9:16","16:9"].includes(String(flow.ratio||""))?{aspect_ratio:String(flow.ratio)}:{}),idempotency_key:idem}),cache:"no-store",signal:AbortSignal.timeout(45000)});
 } catch(error) { throw error; }
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.ok) { const failure:any=new Error(response.status===402?"Saldo Rupiah tidak cukup. Silakan isi saldo terlebih dahulu.":"Layanan video belum berhasil memproses permintaan. Periksa input lalu coba lagi."); failure.retryWithNewKey=true; throw failure; }
 await saveFlow(telegramId,chatId,{...flow,step:"generating",job_id:String(data.job_id||""),model_label:model.name});
 const progressMessage=await sayVideoGenerator(chatId,"🎬 VIDEO SEDANG DIPROSES\n\nModel: "+model.name+"\nResolusi: "+model.resolution+"\nStatus: Menyiapkan proses\n10%\n"+telegramProgressBar(10)+"\n\n⏳ Progres diperbarui otomatis. Setelah tahap persiapan, sistem akan menampilkan progres asli jika tersedia.");
 const progressMessageId=Number(progressMessage?.result?.message_id||0);
 let finished:any=null;
 for(let attempt=0;attempt<60;attempt++){
  await new Promise(resolve=>setTimeout(resolve,5000));
  const poll=await fetch(origin+"/api/posbot/generate?id="+encodeURIComponent(String(data.job_id)),{headers:{"x-kazama-internal-secret":secret,"x-kazama-telegram-user-id":String(telegramId)},cache:"no-store",signal:AbortSignal.timeout(30000)});
  const state=await poll.json().catch(()=>({}));
  if(!poll.ok||!state.ok) continue;
  const providerProgress=state.job?.progress;
  const status=String(state.job?.status||"processing").toLowerCase();
  const hasRealProgress=providerProgress!==null&&providerProgress!==undefined&&Number.isFinite(Number(providerProgress));
  const percent=hasRealProgress?Math.max(0,Math.min(status==="completed"&&state.job?.url?100:99,Math.round(Number(providerProgress)))):Math.min(90,10+Math.floor((attempt+1)*80/60));
  if(progressMessageId){
   const progressText="🎬 VIDEO SEDANG DIPROSES\n\nModel: "+model.name+"\nResolusi: "+model.resolution+"\nStatus: "+(status==="queued"?"Dalam antrean":status==="processing"?"Sedang dibuat":status==="completed"?"Menyiapkan hasil":status)+"\n"+percent+"%\n"+telegramProgressBar(percent)+"\n\n"+(hasRealProgress?"Menggunakan progres proses yang tersedia.":"Sedang menunggu hasil proses. Progres akan beralih ke data asli jika tersedia.");
   await telegram("editMessageText",{chat_id:chatId,message_id:progressMessageId,text:progressText}).catch(()=>{});
  }
  if(state.job?.status==="completed"&&state.job?.url){finished=state.job;break;}
  if(state.job?.status==="failed") { const failure:any=new Error("Video belum berhasil diproses. Pengembalian biaya sedang diproses."); failure.retryWithNewKey=true; throw failure; }
 }
 if(!finished) { await saveFlow(telegramId,chatId,null); await sayVideoGenerator(chatId,"⏳ Video masih diproses. Periksa riwayat KAZAMA AI beberapa saat lagi."); return; }
 await sendUniverseAiVideo(chatId,String(finished.url),"✅ VIDEO SELESAI · "+model.name+"\nKAZAMA AI");
 await saveFlow(telegramId,chatId,null);
 await sayVideoGenerator(chatId,"Video berhasil dibuat. Mau membuat video lagi?",{inline_keyboard:[[{text:"🔁 Generate Lagi dengan Model Ini",callback_data:"pb_again:"+model.id}],[{text:"Pilih Model Lain",callback_data:"open_video"}],[{text:"🏠 Menu Utama",callback_data:"open_menu"}]]});
}

async function showVideoModels(chatId: number, telegramId: number, origin: string) {
  await showPosbotModels(chatId, origin, "all");
}

async function showSeedanceVariants(chatId: number, telegramId: number, origin: string, version: string) {
  const models = await getVideoModels(origin, telegramId);
  const seedance = models.filter((model: any) => model.provider === "seedance");
  const variants = seedance.filter((model: any) => model.version === version);
  if (!variants.length && !(version === "happywan" && getUniverseVideoModel("wan4_promo"))) throw new Error(version === "happywan" ? "Model HappyWAN belum tersedia." : "Belum ada varian Seedance " + version + " yang tersedia.");
  const rows: Array<Array<{ text: string; callback_data: string; style?: string }>> = variants.map((model: any) => {
    const index = seedance.findIndex((item: any) => item.id === model.id);
    const offline = model.availability === "offline";
    const label = offline
      ? "🔴 " + model.label + " · OFFLINE"
      : "🟢 " + model.label + " · Rp" + Number(model.credits||0).toLocaleString("id-ID") + "/flat";
    return [{ text: label.slice(0, 60), style: offline ? "danger" : "success", callback_data: offline ? "seed_offline:" + index : "seed_model:" + index }];
  });
  // The existing HappyWAN promo is displayed in the HappyWAN menu; its existing
  // generation callback and model configuration remain unchanged.
  if (version === "happywan") {
    const promo = (await getUniverseVideoModels()).find((model: any) => model.id === "wan4_promo");
    if (promo) {
      const offline = promo.availability !== "online";
      const label = offline
        ? "🔴 " + promo.name + " · OFFLINE"
        : "🟢 " + promo.name + " · Rp" + Number(promo.price_idr || 0).toLocaleString("id-ID");
      rows.push([{ text: label.slice(0, 60), style: offline ? "danger" : "success", callback_data: "ua_model:" + promo.id }]);
    }
  }
  rows.push([{ text: "↩️ KEMBALI KE VIDEO GENERATOR", callback_data: "open_video" }]);
  await say(chatId,
    (version === "happywan" ? "🎬 HAPPYWAN" : "🎬 SEEDANCE " + version) + "\n\nPilih varian yang ingin digunakan:",
    { inline_keyboard: rows }
  );
}

async function telegramFile(fileId: string, expectedKind?: "image" | "video" | "audio") {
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
    fileResponse = await fetch("https://api.telegram.org/file/bot" + token + "/" + filePath, { cache: "no-store", signal: AbortSignal.timeout(30000) });
  } catch (error) {
    throw new Error("Tahap unduh dari Telegram: " + (error instanceof Error ? error.message : "gagal mengunduh"));
  }
  if (!fileResponse.ok) throw new Error("Tahap unduh dari Telegram: server mengembalikan HTTP " + fileResponse.status + ".");
  let bytes: Buffer;
  try {
    bytes = Buffer.from(await fileResponse.arrayBuffer());
  } catch (error) {
    throw new Error("Tahap membaca file Telegram: " + (error instanceof Error ? error.message : "gagal membaca file"));
  }
  console.info("[KAZAMA TELEGRAM] reference stage completed", { stage: "telegram_download", kind: expectedKind || "unknown", bytesReceived: bytes.length });
  const fileName = filePath.split("/").pop() || "reference-file";
  let contentType = String(fileResponse.headers.get("content-type") || "application/octet-stream").split(";")[0].toLowerCase();
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  const extensionTypes: Record<string,string> = {
    jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",bmp:"image/bmp",
    mp4:"video/mp4",mov:"video/quicktime",webm:"video/webm",m4v:"video/mp4",
    mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",ogg:"audio/ogg",oga:"audio/ogg",wav:"audio/wav",flac:"audio/flac"
  };
  const extensionType = extensionTypes[extension] || "";
  if (expectedKind && !contentType.startsWith(expectedKind + "/")) {
    if (extensionType.startsWith(expectedKind + "/")) contentType = extensionType;
    else if (contentType === "application/octet-stream" || contentType === "binary/octet-stream") {
      contentType = expectedKind === "image" ? "image/jpeg" : expectedKind === "video" ? "video/mp4" : "audio/mpeg";
    }
  } else if ((contentType === "application/octet-stream" || contentType === "binary/octet-stream") && extensionType) {
    contentType = extensionType;
  }
  return { bytes, contentType, fileName };
}

async function handlePromptTextFile(chatId: number, telegramId: number, origin: string, message: any) {
  const document = message.document || {};
  const fileName = String(document.file_name || "");
  if (!/\.txt$/i.test(fileName) || !document.file_id) return false;
  const flow = await readFlow(telegramId);
  if (!flow || flow.step !== "prompt" || !["seedance", "universeai", "posbot"].includes(String(flow.provider || ""))) {
    await say(chatId, "File .txt bisa digunakan saat bot sedang meminta prompt. Mulai atau lanjutkan generator sampai muncul instruksi TULIS PROMPT VIDEO, lalu kirim file .txt.");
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
  await saveFlow(telegramId, chatId, { ...flow, prompt_from_file: true, prompt_file_name: fileName });
  await processText(chatId, telegramId, origin, prompt);
  return true;
}
async function telegramFileDataUrl(fileId: string) {
  const file = await telegramFile(fileId);
  if (file.bytes.length > 3 * 1024 * 1024) throw new Error("File referensi maksimal 3 MB per file. Kompres file lalu kirim ulang.");
  return "data:" + file.contentType + ";base64," + file.bytes.toString("base64");
}

async function compressSeedanceVideo(bytes: Buffer, fileName: string) {
  // Small references are already quick to transfer. Skip CPU-heavy transcoding
  // so Telegram uploads of a few MB can be forwarded immediately and unchanged.
  if (bytes.length <= 8 * 1024 * 1024) {
    console.info("[KAZAMA TELEGRAM] small reference passed through without transcoding", { bytes: bytes.length });
    return { bytes, fileName, contentType: "video/mp4" };
  }
  if (typeof ffmpegPath !== "string" || !ffmpegPath) {
    console.warn("[KAZAMA TELEGRAM] ffmpeg-static binary unavailable; uploading original video");
    return { bytes, fileName, contentType: "video/mp4" };
  }
  const ffmpegBinary: string = ffmpegPath;
  const startedAt = Date.now();
  const dir = await mkdtemp(join(tmpdir(), "kazama-seedance-"));
  const inputPath = join(dir, "input-video");
  const outputPath = join(dir, "reference-720p.mp4");
  try {
    await writeFile(inputPath, bytes);
    await new Promise<void>((resolve, reject) => {
      const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", inputPath, "-vf", "scale=-2:720:force_original_aspect_ratio=decrease", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-max_muxing_queue_size", "1024", outputPath];
      const child = spawn(ffmpegBinary, args, { stdio: ["ignore", "ignore", "pipe"] });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => { if (stderr.length < 4000) stderr += chunk.toString(); });
      const timer = setTimeout(() => child.kill("SIGKILL"), 90000);
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(code === null ? "FFmpeg timeout 90 detik" : "FFmpeg berhenti dengan kode " + code + (stderr ? ": " + stderr.slice(0, 500) : ""))); });
    });
    const compressed = await readFile(outputPath);
    if (!compressed.length) throw new Error("Hasil kompresi kosong.");
    const useCompressed = compressed.length < bytes.length;
    console.info("[KAZAMA TELEGRAM] video compression completed", { originalBytes: bytes.length, outputBytes: useCompressed ? compressed.length : bytes.length, savedBytes: useCompressed ? bytes.length - compressed.length : 0, elapsedMs: Date.now() - startedAt, resolution: "max-720p", selected: useCompressed ? "compressed" : "original" });
    return { bytes: useCompressed ? compressed : bytes, fileName: useCompressed ? "kazama-reference-720p.mp4" : fileName, contentType: "video/mp4" };
  } catch (error) {
    console.warn("[KAZAMA TELEGRAM] video compression skipped; original will be uploaded", { elapsedMs: Date.now() - startedAt, detail: error instanceof Error ? error.message : "FFmpeg failed" });
    return { bytes, fileName, contentType: "video/mp4" };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
async function telegramSeedanceFileStream(fileId:string, expectedKind:"image"|"video"|"audio") {
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  const infoResponse=await fetch(telegramApi()+"/getFile?file_id="+encodeURIComponent(fileId),{cache:"no-store",signal:AbortSignal.timeout(20000)});
  const info=await infoResponse.json().catch(()=>({}));
  if(!infoResponse.ok||!info.ok||!info.result?.file_path) throw new Error("File Telegram tidak dapat dibaca.");
  const size=Number(info.result.file_size||0);
  if(!size||size>20*1024*1024) throw new Error("Ukuran file referensi maksimal 20 MB.");
  const filePath=String(info.result.file_path);
  const response=await fetch("https://api.telegram.org/file/bot"+token+"/"+filePath,{cache:"no-store",signal:AbortSignal.timeout(300000)});
  if(!response.ok||!response.body) throw new Error("File Telegram gagal diunduh.");
  const fileName=filePath.split("/").pop()||"reference-file";
  const extension=fileName.toLowerCase().match(/\\.([a-z0-9]+)$/)?.[1]||"";
  const types:Record<string,string>={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",mp4:"video/mp4",mov:"video/quicktime",webm:"video/webm",m4v:"video/mp4",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",ogg:"audio/ogg",wav:"audio/wav",flac:"audio/flac"};
  let contentType=String(response.headers.get("content-type")||types[extension]||"application/octet-stream").split(";")[0].toLowerCase();
  if(!contentType.startsWith(expectedKind+"/")) contentType=types[extension]||(expectedKind==="image"?"image/jpeg":expectedKind==="video"?"video/mp4":"audio/mpeg");
  return {body:response.body,fileName,contentType,size};
}
async function requestSeedanceStream(url:string,headers:Record<string,string>,head:Buffer,source:ReadableStream<Uint8Array>,tail:Buffer,fileBytes:number,timeoutMs:number,onProgress?:(percent:number)=>void):Promise<{statusCode:number;body:string}> {
  const parsed=new URL(url);
  if(parsed.protocol!=="https:") throw new Error("Tautan unggah tidak aman.");
  const contentLength=head.length+fileBytes+tail.length;
  return await new Promise((resolve,reject)=>{
    let settled=false;
    const req=httpsRequest(parsed,{method:"POST",headers:{...headers,"Content-Length":String(contentLength),"Connection":"close"}},res=>{
      const chunks:Buffer[]=[];
      res.on("data",(chunk:Buffer|string)=>{const part=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);if(chunks.reduce((n,b)=>n+b.length,0)<1024*1024)chunks.push(part);});
      res.on("end",()=>{if(settled)return;settled=true;resolve({statusCode:Number(res.statusCode||0),body:Buffer.concat(chunks).toString("utf8")});});
      res.on("error",finishError);
    });
    const finishError=(error:Error)=>{if(settled)return;settled=true;req.destroy();reject(error);};
    req.setTimeout(timeoutMs,()=>finishError(new Error("Pengiriman file melewati batas waktu.")));
    req.on("error",finishError);
    void (async()=>{
      try{
        if(!req.write(head)) await once(req,"drain");
        const reader=source.getReader();let sent=0,lastReported=-1;
        try{
          while(true){
            const item=await reader.read();if(item.done)break;
            const chunk=Buffer.from(item.value);sent+=chunk.length;
            if(sent>fileBytes) throw new Error("Ukuran file tidak sesuai.");
            if(!req.write(chunk)) await once(req,"drain");
            const percent=Math.min(99,Math.floor(sent/Math.max(1,fileBytes)*100));
            if(onProgress&&(percent===99||percent-lastReported>=5)){lastReported=percent;try{onProgress(percent);}catch{}}
          }
        } finally {reader.releaseLock();}
        if(sent!==fileBytes) throw new Error("File yang diterima tidak lengkap.");
        if(!req.write(tail)) await once(req,"drain");
        req.end();
      }catch(error){finishError(error instanceof Error?error:new Error("Pengiriman file gagal."));}
    })();
  });
}
async function uploadSeedanceReference(origin:string,telegramId:number,chatId:number,uploadMessageId:number,fileId:string,kind:"image"|"video"|"audio",directUpload=false,onProgress?:(percent:number)=>void) {
  const secret=process.env.ACTIVITY_MONITOR_SECRET||"";
  if(!secret) throw new Error("Layanan unggah belum siap. Hubungi admin KAZAMA.");
  let endpoint:string;
  try { endpoint=new URL("/api/seedance/telegram-upload",origin).toString(); }
  catch { throw new Error("Layanan unggah belum siap. Hubungi admin KAZAMA."); }
  const response=await fetch(endpoint,{
    method:"POST",
    headers:{"Content-Type":"application/json","x-kazama-internal-secret":secret},
    body:JSON.stringify({fileId,kind,chatId,messageId:uploadMessageId}),
    cache:"no-store",
    signal:AbortSignal.timeout(240000)
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data?.ok||!data?.id) {
    throw new Error(String(data?.error||"Referensi belum berhasil dikirim. Periksa koneksi dan coba kembali."));
  }
  if(onProgress)onProgress(100);
  return String(data.id);
}
function extractCatalogModel(models: SeedanceModel[], id: string) {
  return models.find((item: any) => String(item.id || item.model_id || "") === id) || null;
}

async function showGenerationConfirmation(chatId: number, telegramId: number, flow: Flow) {
  const account = await telegramAccount(telegramId);
  const admin = account.isAdmin;
  const cost = admin ? 0 : Math.max(0, Number(flow.credits || 0));
  const balance = Number(account.credits || 0);
  const remaining = admin ? balance : Math.max(0, balance - cost);
  const enough = admin || balance >= cost;
  const isSeedance = flow.provider === "seedance";
  const model = telegramModelLabel(flow.label || (isSeedance ? flow.model : "KAZAMA AI"));
  const duration = Number(flow.duration || (flow.mode === "r2v" ? 10 : 15));
  const durationLabel = flow.mode === "r2v" ? "Mengikuti durasi video referensi" : flow.mode === "extend" ? "Extend · mengikuti batas model" : duration + " detik";
  const resolution = flow.provider === "universeai" ? String(flow.resolution || "Sesuai model") : String(flow.resolution || 720) + "p";
  const ratio = String(flow.ratio || flow.aspect || "-");
  const refs = flow.refs || {};
  const imageCount = (refs.images || []).length;
  const videoCount = (refs.videos || []).length;
  const audioCount = isSeedance ? (refs.audios || []).length : 0;
  const prompt = String(flow.prompt || "");
  const message = "🧾 KONFIRMASI GENERATE VIDEO\n\n" +
    "Model: " + model + (isSeedance ? "" : " · " + String(flow.mode || (flow.provider === "universeai" ? (videoCount > 0 ? "r2v" : imageCount > 0 ? "i2v" : "t2v") : "t2v")).toUpperCase()) +
    "\nHarga: " + (admin ? "GRATIS ADMIN" : "Rp" + cost.toLocaleString("id-ID")) +
    "\nSaldo sekarang: Rp" + balance.toLocaleString("id-ID") +
    "\nSisa setelah generate: Rp" + remaining.toLocaleString("id-ID") +
    "\nDurasi: " + durationLabel +

    "\nRasio: " + ratio +
    "\nReferensi: " + imageCount + " foto · " + videoCount + " video · " + audioCount + " audio" +
    (flow.prompt_from_file
      ? "\n\n📄 Prompt dari file: " + String(flow.prompt_file_name || "prompt.txt") + "\nSeluruh isi file berhasil dibaca (" + prompt.length.toLocaleString("id-ID") + " karakter).\nIsi prompt lengkap akan digunakan saat generate."
      : "\n\nPrompt:\n" + (prompt.length > 1800 ? prompt.slice(0, 1800) + "…" : prompt)) +
    "\n\n" + (enough ? "Video hanya akan dibuat setelah tombol konfirmasi ditekan." : "⚠️ Saldo tidak cukup. Silakan top up atau ubah pilihan model.");
  await saveFlow(telegramId, chatId, { ...flow, step: "confirm" });
  const buttons: any[] = [];
  if (enough) buttons.push([{ text: "✅ YA, GENERATE SEKARANG", callback_data: "confirm_generate" }]);
  buttons.push([{ text: "✏️ UBAH PROMPT", callback_data: "edit_prompt" }]);
  buttons.push([{ text: "❌ BATALKAN GENERATE", callback_data: "cancel_confirmation" }]);
  await say(chatId, message, { inline_keyboard: buttons });
}


async function rememberTelegramProgressMessage(telegramId:number, jobId:string, messageId:number) {
  if (!jobId || !messageId) return;
  try {
    const userId = await telegramUserId(telegramId);
    const db = dbAdmin();
    let lookup = await db.from("generation_jobs").select("id,generation_options").eq("provider_job_id", jobId).eq("user_id", userId).maybeSingle();
    if (lookup.error) throw lookup.error;
    if (!lookup.data) {
      lookup = await db.from("generation_jobs").select("id,generation_options").eq("provider_task_id", jobId).eq("user_id", userId).maybeSingle();
      if (lookup.error) throw lookup.error;
    }
    if (!lookup.data) {
      lookup = await db.from("generation_jobs").select("id,generation_options").eq("id", jobId).eq("user_id", userId).maybeSingle();
      if (lookup.error) throw lookup.error;
    }
    if (!lookup.data) { console.warn("[KAZAMA TELEGRAM] Progress message could not be linked to a task."); return; }
    const current = lookup.data.generation_options;
    const options = current && typeof current === "object" && !Array.isArray(current) ? { ...current } : {};
    options._kazama_telegram_progress_message_id = messageId;
    const saved = await db.from("generation_jobs").update({ generation_options: options }).eq("id", lookup.data.id).eq("user_id", userId).select("id").maybeSingle();
    if (saved.error || !saved.data) throw saved.error || new Error("Progress message link was not saved.");
  } catch (error) { console.warn("[KAZAMA TELEGRAM] Progress message tracking failed:", error instanceof Error ? error.message : "unknown"); }
}

async function sendSeedanceGenerate(chatId: number, telegramId: number, origin: string, flow: Flow, prompt: string) {
  if (!prompt.trim()) throw new Error("Prompt video wajib diisi.");
  const result = await seedanceCall(origin, telegramId, {
    resource: "generate",
    confirmed: true,
    model: String(flow.model),
    prompt: prompt.trim(),
    duration: Number(flow.duration),
    aspect_ratio: String(flow.ratio),
    ...(flow.is_hj_promo?{resolution:String(flow.resolution||"480p")}:{}),
    ...(flow.refs?.images?.length ? { images: flow.refs.images } : {}),
    ...(flow.refs?.videos?.length ? { videos: flow.refs.videos } : {}),
    ...(flow.refs?.audios?.length ? { audios: flow.refs.audios } : {}),
    idempotency_key: "telegram-" + crypto.randomUUID()
  });
  if (!result.id) throw new Error("Permintaan belum mendapatkan ID tugas. Periksa riwayat KAZAMA sebelum mencoba ulang.");
  await saveFlow(telegramId, chatId, null);
  const priceIdr = Number(result.customer_price_idr || flow.credits || 0);
  const initialStatus=String(result.status||"queued").toLowerCase();const initialProgress=10;
  const progressMessage = await say(chatId,
    "🎬 VIDEO SEDANG DIPROSES\n\n" +
    "Durasi: " + Number(flow.duration) + " detik\nRasio: " + String(flow.ratio) +
    "\nBiaya: Rp" + priceIdr.toLocaleString("id-ID") +
    "\nID tugas: " + String(result.id) + "\nStatus: " + initialStatus +
    "\n" + telegramProgressLine(initialStatus,initialProgress) +
    "\n\n⏳ Pesan ini diperbarui otomatis."
  );
  await rememberTelegramProgressMessage(telegramId, String(result.job_id || result.id), Number(progressMessage?.result?.message_id || 0));
}

const posbotMediaQueues = new Map<number, Promise<unknown>>();
function serializePosbotMedia<T>(telegramId:number, task:()=>Promise<T>):Promise<T>{
 const previous=posbotMediaQueues.get(telegramId)||Promise.resolve();
 const current=previous.catch(()=>undefined).then(task);
 posbotMediaQueues.set(telegramId,current);
 return current.finally(()=>{if(posbotMediaQueues.get(telegramId)===current)posbotMediaQueues.delete(telegramId);});
}

async function handleMediaMessage(chatId: number, telegramId: number, origin: string, message: any) {
  const flow = await readFlow(telegramId);
  if (flow?.provider === "posbot_expired") { await sayVideoGenerator(chatId, "Sesi berakhir karena tidak ada aktivitas selama 30 menit.", { inline_keyboard: [[{ text: "Mulai Lagi", callback_data: "open_video" }]] }); return true; }
  if (flow?.provider === "universeai") return handleUniverseMediaMessage(chatId, telegramId, origin, flow, message);
  if(flow?.provider==="posbot"){
    const expectedKind=flow.step==="motion_image"?"image":(["motion_video","upscale_video","videos"].includes(String(flow.step))?"video":flow.step==="refs"?"image":"refs");
    if(!["refs","motion_image","motion_video","upscale_video","videos"].includes(String(flow.step))){await sayVideoGenerator(chatId,"Tahap yang sedang berjalan: "+String(flow.step)+". Gunakan tombol yang tersedia untuk melanjutkan.");return true;}
    const photoId=message.photo?.length?String(message.photo[message.photo.length-1].file_id):"";
    const videoId=message.video?.file_id||message.video_note?.file_id||message.animation?.file_id?String(message.video?.file_id||message.video_note?.file_id||message.animation?.file_id):"";
    const audioId=message.audio?.file_id||message.voice?.file_id||(String(message.document?.mime_type||"").startsWith("audio/")?message.document?.file_id:"");
    const doc=message.document||{},documentId=String(doc.file_id||"");
    let kind:"image"|"video"|"audio"|""="",fileId="";
    if(photoId){kind="image";fileId=photoId;} else if(videoId){kind="video";fileId=videoId;} else if(audioId){kind="audio";fileId=String(audioId);}
    else if(documentId){const mime=String(doc.mime_type||"").toLowerCase(),name=String(doc.file_name||"").toLowerCase();if(mime.startsWith("image/")||/\.(jpe?g|png|webp)$/i.test(name)){kind="image";fileId=documentId;}else if(mime.startsWith("video/")||/\.(mp4|mov|m4v|webm)$/i.test(name)){kind="video";fileId=documentId;}else if(mime.startsWith("audio/")||/\.(mp3|m4a|aac|ogg|wav)$/i.test(name)){kind="audio";fileId=documentId;}}
    if(!kind||!fileId){await sayVideoGenerator(chatId,"Jenis file belum dikenali. Kirim file yang diminta pada langkah ini.");return true;}
    if(expectedKind!=="refs"&&kind!==expectedKind){await sayVideoGenerator(chatId,expectedKind==="image"?"❌ Langkah ini meminta FOTO. Kirim gambar, bukan video.":"❌ Langkah ini meminta VIDEO. Kirim video, bukan foto.");return true;}
    const durationSeconds=Number(message.video?.duration||message.video_note?.duration||0);
    const telegramFileSize=Number(message.photo?.[message.photo.length-1]?.file_size||message.video?.file_size||message.video_note?.file_size||message.animation?.file_size||message.document?.file_size||message.audio?.file_size||message.voice?.file_size||0);
    if(telegramFileSize>20*1024*1024){await sayVideoGenerator(chatId,"❌ Ukuran file maksimal 20 MB. Kompres file lalu kirim ulang.");return true;}
    if(kind==="video"&&["motion_video","upscale_video"].includes(String(flow.step))&&(!durationSeconds||durationSeconds>30)){await sayVideoGenerator(chatId,"❌ Durasi video tidak valid atau lebih dari 30 detik. Kirim video Telegram dengan durasi maksimal 30 detik.");return true;}
    if(kind==="video"&&flow.model_id==="wan3_ref_720p_30s"&&!durationSeconds){await sayVideoGenerator(chatId,"❌ Durasi video acuan tidak terbaca. Kirim video langsung sebagai video Telegram, bukan dokumen.");return true;}
    const field=kind==="image"?"images":kind==="video"?"videos":"audios";
    const limit=Number(kind==="image"?flow.max_images:kind==="video"?flow.max_videos:flow.max_audio)||0;
    const current=Array.isArray(flow.refs?.[field])?flow.refs[field]:[];
    if(limit<1){await sayVideoGenerator(chatId,kind==="video"?"❌ Model ini tidak menerima video referensi. Kirim gambar sesuai instruksi.":kind==="image"?"❌ Model ini tidak menerima gambar referensi. Kirim video sesuai instruksi.":"❌ Jenis file ini tidak didukung oleh model.");return true;}if(current.length>=limit){await sayVideoGenerator(chatId,"Batas "+(kind==="image"?"gambar":kind==="video"?"video":"audio")+" sudah tercapai: "+current.length+"/"+limit+".");return true;}
    const label=kind==="image"?"Foto":kind==="video"?"Video":"Audio";
    const progress=await sayVideoGenerator(chatId,"⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+label+"\nProgres unggah: 5%\n"+telegramProgressBar(5)+"\n\nBot sedang menyiapkan file.");
    const progressId=Number(progress?.result?.message_id||0);let pct=5;
    const ticker=setInterval(()=>{pct=Math.min(95,pct+5);if(progressId)updateTelegramUploadProgress(chatId,progressId,pct,label);},700);
    let url="";try{url=await uploadPosbotTelegramMedia(telegramId,fileId,kind);}finally{clearInterval(ticker);}
    if(progressId)updateTelegramUploadProgress(chatId,progressId,100,label);
    const nextRefs={...(flow.refs||{}),[field]:[...current,url]};
    const nextDurations=kind==="video"?[...(Array.isArray(flow.video_durations)?flow.video_durations:[]),durationSeconds]:Array.isArray(flow.video_durations)?flow.video_durations:[];
    let nextStep=flow.step;
    if(flow.step==="motion_image")nextStep="motion_video";
    else if(flow.step==="motion_video")nextStep="confirm";
    else if(flow.step==="upscale_video")nextStep="scale";
    const totalVideoDuration=nextDurations.reduce((sum:number,x:number)=>sum+Number(x||0),0);
    const nextFlow={...flow,refs:nextRefs,lastRefField:field,video_durations:nextDurations,total_video_duration:totalVideoDuration,request_idempotency_key:crypto.randomUUID(),step:nextStep};
    await saveFlow(telegramId,chatId,nextFlow);
    const counts=["images","videos","audios"].filter(k=>Number(flow[k==="images"?"max_images":k==="videos"?"max_videos":"max_audio"])>0).map(k=>(k==="images"?"Gambar":k==="videos"?"Video":"Audio")+" "+nextRefs[k].length+"/"+Number(flow[k==="images"?"max_images":k==="videos"?"max_videos":"max_audio"])).join("\n");
    if(flow.step==="motion_image"){await sayVideoGenerator(chatId,"✅ Foto karakter diterima.\n\n🎞 LANGKAH 2/2 · KIRIM VIDEO GERAKAN\nKirim 1 video gerakan, maksimal 30 detik.",{inline_keyboard:[[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return true;}
    if(flow.step==="motion_video"){await showPosbotConfirmation(chatId,telegramId,{...nextFlow,step:"confirm"});return true;}
    if(flow.step==="upscale_video"){await sayVideoGenerator(chatId,"PILIH SKALA VIDEO",{inline_keyboard:[[{text:"2x",callback_data:"pb_scale:2"},{text:"4x",callback_data:"pb_scale:4"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return true;}
    await sayVideoGenerator(chatId,"✅ "+label.toUpperCase()+" BERHASIL DITAMBAHKAN\n\n"+counts+"\nKirim file berikutnya atau tekan selesai.",{inline_keyboard:flow.step==="videos"?[[{text:"Selesai Video Acuan",callback_data:"pb_skip_videos"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]:[[{text:"Selesai Kirim Gambar",callback_data:"pb_refs_done"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    return true;
  }
  if (flow?.provider === "seedance") { await saveFlow(telegramId, chatId, null); await say(chatId, "Model tersebut sudah tidak tersedia. Ketik /video untuk memilih model yang aktif."); return true; }
  if (flow && flow.provider !== "seedance") { await saveFlow(telegramId, chatId, null); return false; }
  if (flow?.step === "refs_uploading") return true;
  if (!flow || flow.step !== "refs") return false;

  const photoId = message.photo?.length ? String(message.photo[message.photo.length - 1].file_id) : "";
  const videoId = message.video?.file_id || message.video_note?.file_id || message.animation?.file_id ? String(message.video?.file_id || message.video_note?.file_id || message.animation?.file_id) : "";
  const audioId = message.audio?.file_id || message.voice?.file_id ||
    (String(message.document?.mime_type || "").startsWith("audio/") ? message.document?.file_id : "");
  const documentId = message.document?.file_id ? String(message.document.file_id) : "";
  let kind: "image" | "video" | "audio" | "" = "";
  let fileId = "";
  if (photoId) { kind = "image"; fileId = photoId; }
  else if (videoId) { kind = "video"; fileId = videoId; }
  else if (audioId) { kind = "audio"; fileId = String(audioId); }
  else if (documentId) {
    const mime = String(message.document?.mime_type || "").toLowerCase();
    const name = String(message.document?.file_name || "").toLowerCase();
    if (mime.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(name)) { kind = "image"; fileId = documentId; }
    else if (mime.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(name)) { kind = "video"; fileId = documentId; }
    else if (mime.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|oga|wav|flac)$/i.test(name)) { kind = "audio"; fileId = documentId; }
  }
  if (flow.provider === "seedance" && kind === "video") {
    await say(chatId, "Video referensi tidak tersedia untuk model KAZAMA ini. Silakan kirim foto atau audio jika model mendukungnya.");
    return true;
  }
  if (!kind || !fileId) {
    await say(chatId, "Jenis file belum dikenali. Kirim foto atau audio sesuai batas model.");
    return true;
  }

  const limits = flow.provider === "seedance" ? flow.limits || {} : {
    images: flow.mode === "i2v" ? 3 : (flow.mode === "sfv" || flow.mode === "r2v") ? 1 : 0,
    videos: (flow.mode === "r2v" || flow.mode === "extend") ? 1 : 0,
    audios: 0
  };
  const field = kind === "image" ? "images" : kind === "video" ? "videos" : "audios";
  const current = Array.isArray(flow.refs?.[field]) ? flow.refs[field] : [];
  const limit = Number(limits[field] || 0);
  if (!limit || current.length >= limit) {
    await say(chatId, "Batas referensi " + field + " untuk model ini sudah tercapai atau jenis file tidak didukung.");
    return true;
  }

  const initialUploadText="⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+kind+"\nProgres unggah: 0%\n"+telegramProgressBar(0)+"\n\nBot sedang menyiapkan satu file.";
  let uploadMessageId=Number(flow.ref_upload_message_id||0);
  if(uploadMessageId){try{await telegram("editMessageText",{chat_id:chatId,message_id:uploadMessageId,text:initialUploadText});}catch{uploadMessageId=0;}}
  if(!uploadMessageId){const uploadMessage=await say(chatId,initialUploadText);uploadMessageId=Number(uploadMessage?.result?.message_id||0);}
  await saveFlow(telegramId,chatId,{...flow,step:"refs_uploading",ref_upload_message_id:uploadMessageId});
  let lastUploadPercent=-10;const onUploadProgress=(percent:number)=>{if(uploadMessageId&&(percent===100||percent-lastUploadPercent>=10)){lastUploadPercent=percent;updateTelegramUploadProgress(chatId,uploadMessageId,percent,kind==="image"?"Foto":kind==="video"?"Video":"Audio");}};
  let referenceId = fileId;
  try {
    if (flow.provider === "seedance") {
      referenceId = await uploadSeedanceReference(origin, telegramId, chatId, uploadMessageId, fileId, kind, Boolean(flow.direct_upload), onUploadProgress);
    }
  } catch (error) {
    const activeFlow = await readFlow(telegramId).catch(() => null);
    if (!activeFlow || activeFlow.step !== "refs_uploading" || activeFlow.session_nonce !== flow.session_nonce) {
      console.info("[KAZAMA TELEGRAM] stale reference upload ignored after session change", { kind });
      return true;
    }
    const detail = error instanceof Error ? error.message : "Upload referensi gagal.";
    console.error("[KAZAMA TELEGRAM] reference upload failed; stopping reference session", { kind, bytesExpected: Number(message.video?.file_size || message.document?.file_size || 0), detail });
    await saveFlow(telegramId, chatId, null);
    await say(chatId,
      "❌ UPLOAD REFERENSI GAGAL\n\n" + customerSafeTelegramError(detail) +
      "\n\nPROSES DIHENTIKAN. File tidak diteruskan dan tidak ada upload otomatis. Sesi referensi ditutup agar bot tidak mengulang upload. Jika ingin mencoba lagi, ketik /video untuk memulai sesi baru.",
      { inline_keyboard: [[{ text: "🎬 MULAI ULANG /video", callback_data: "open_video" }], [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]] }
    );
    return true;
  }
  const activeFlow = await readFlow(telegramId).catch(() => null);
  if (!activeFlow || activeFlow.step !== "refs_uploading" || activeFlow.session_nonce !== flow.session_nonce) {
    console.info("[KAZAMA TELEGRAM] completed upload ignored after session change", { kind });
    return true;
  }
  flow.refs = { ...(flow.refs || {}), [field]: [...current, referenceId] };
  flow.lastRefField = field;
  flow.step = "refs";
  await saveFlow(telegramId, chatId, flow);

  const counts = ["images", "videos", "audios"].map((key: string) => {
    const count = (flow.refs[key] || []).length;
    const cap = Number(limits[key] || 0);
    return cap ? key + " " + count + "/" + cap : "";
  }).filter(Boolean).join(" · ");
  const successText="✅ Referensi berhasil disiapkan.\n"+(counts||"File siap digunakan.")+"\n\nFile siap digunakan. Kirim referensi berikutnya atau lanjutkan ke Generate.";
  const successMarkup={inline_keyboard:[[ {text:"Selesai & lanjut",callback_data:"refs_done"} ],[ {text:"↩️ Hapus file terakhir",callback_data:"remove_last_ref"} ],[ {text:"Batalkan",callback_data:"cancel_flow"} ]]};
  try{if(uploadMessageId)await telegram("editMessageText",{chat_id:chatId,message_id:uploadMessageId,text:successText,reply_markup:styleTelegramReplyMarkup(successMarkup)});else await say(chatId,successText,successMarkup);}catch{await say(chatId,successText,successMarkup);}
  return true;
}

async function processText(chatId: number, telegramId: number, origin: string, text: string) {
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
  if (flow.provider === "posbot") {
    if(flow.step!=="prompt"){await sayVideoGenerator(chatId,"Tahap yang sedang berjalan: "+String(flow.step)+". Gunakan tombol yang tersedia atau kirim input sesuai instruksi.");return;}
    if(!text.trim()){await sayVideoGenerator(chatId,"⚠️ Prompt masih kosong. Tulis deskripsi video yang ingin dibuat, lalu kirim kembali.");return;}
    if(text.trim().length>Number(flow.prompt_max)){await sayVideoGenerator(chatId,"⚠️ Prompt terlalu panjang untuk model ini. Batasnya "+Number(flow.prompt_max).toLocaleString("id-ID")+" karakter. Kurangi teks prompt lalu kirim kembali.");return;}
    const next:any={...flow,prompt:text.trim(),request_idempotency_key:crypto.randomUUID()};
    if(flow.model_id==="happywan_480p_25s"){next.step="aspect";await saveFlow(telegramId,chatId,next);await sayVideoGenerator(chatId,"PILIH RASIO VIDEO",{inline_keyboard:[[{text:"9:16",callback_data:"pb_ratio:9:16"},{text:"16:9",callback_data:"pb_ratio:16:9"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_ratio_back"}]]});return;}
    if(flow.model_id==="wan3_ref_720p_30s"){const total=Number(flow.total_video_duration||0);const choices=[5,10,15,20,25,30].filter(x=>x+total<=30);if(!choices.length)throw new Error("Durasi video acuan sudah mencapai batas 30 detik. Kurangi video acuan.");next.step="duration";await saveFlow(telegramId,chatId,next);await sayVideoGenerator(chatId,"PILIH DURASI OUTPUT\n\nTotal durasi video acuan: "+total+" detik\nBatas: durasi output + video acuan maksimal 30 detik.",{inline_keyboard:[...choices.map(x=>[{text:x+" detik",callback_data:"pb_duration:"+x}]),[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;}
    next.step="confirm";await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;
  }
  if (flow.provider === "seedance") { await saveFlow(telegramId, chatId, null); await say(chatId, "Model tersebut sudah tidak tersedia. Ketik /video untuk memilih model yang aktif."); return; }
  if (flow.provider === "universeai") {
    if (flow.step === "refs_uploading") {
      if (text.length > Number(flow.prompt_max || 5000)) throw new Error("Prompt terlalu panjang untuk model ini.");
      if (!text.trim()) throw new Error("Prompt tidak boleh kosong.");
      if (flow.pending_prompt) { await say(chatId, "Prompt sudah tersimpan. Tunggu unggahan referensi selesai."); return; }
      await saveFlow(telegramId, chatId, { ...flow, pending_prompt: text.trim() });
      await say(chatId, "✍️ Prompt sudah disimpan. Tunggu sampai semua referensi selesai diunggah; konfirmasi generate akan muncul otomatis setelah persyaratan model terpenuhi.");
      return;
    }
    if (flow.step === "refs") {
      if (text.length > Number(flow.prompt_max || 5000)) throw new Error("Prompt terlalu panjang untuk model ini.");
      if (!text.trim()) throw new Error("Prompt tidak boleh kosong.");
      const model = getUniverseVideoModel(String(flow.model_id || ""));
      if (!model) throw new Error("Model sesi tidak ditemukan.");
      const rule = getUniverseModeRule(model, String(flow.mode || ""));
      const imageCount = Array.isArray(flow.refs?.images) ? flow.refs.images.length : 0;
      const videoCount = Array.isArray(flow.refs?.videos) ? flow.refs.videos.length : 0;
      const minImages = Number(rule.imagesMin ?? model.imagesMin ?? 0);
      if (imageCount < minImages) { await say(chatId, "Model ini masih membutuhkan minimal " + minImages + " foto referensi. Saat ini: " + imageCount + ". Kirim foto yang kurang terlebih dahulu."); return; }
      if ((rule.videoRequired ?? model.videoRequired) && videoCount < 1) { await say(chatId, "Model ini masih membutuhkan video referensi. Kirim video terlebih dahulu."); return; }
      flow.prompt = text.trim();
      await showGenerationConfirmation(chatId, telegramId, flow);
      return;
    }
    if (flow.step !== "prompt") {
      if (flow.step === "confirm" || flow.step === "generating") { await say(chatId, "Gunakan tombol konfirmasi yang tersedia. Pesan teks tidak akan memulai generate baru."); return; }
      await say(chatId, "Sesi model tidak dikenali. Ketik /video untuk memulai ulang."); return;
    }
    if (text.length > Number(flow.prompt_max || 5000)) throw new Error("Prompt terlalu panjang untuk model ini.");
    if (!text.trim() && flow.prompt_required) throw new Error("Prompt wajib diisi.");
    flow.prompt = /^skip$/i.test(text.trim()) && !flow.prompt_required ? "" : text.trim();
    await showGenerationConfirmation(chatId, telegramId, flow);
    return;
  }
  if (flow.provider !== "seedance") { await saveFlow(telegramId, chatId, null); throw new Error("Sesi ini sudah tidak berlaku. Mulai ulang dengan /video."); }
  if (flow.step === "prompt") {
    if (!text.trim()) throw new Error("Prompt video wajib diisi.");
    const promptMax = Number(flow.prompt_max || 7000);
    if (text.length > promptMax) throw new Error("Prompt maksimal " + promptMax.toLocaleString("id-ID") + " karakter untuk model ini. Jika lebih panjang, ringkas prompt lalu kirim ulang.");
    flow.prompt = text.trim();
    const imageRefs = Array.isArray(flow.refs?.images) ? flow.refs.images : [];
    const videoRefs = Array.isArray(flow.refs?.videos) ? flow.refs.videos : [];
    if (flow.provider === "seedance") {
      await showGenerationConfirmation(chatId, telegramId, flow);
      return;
    }
    flow.step = "refs";
    flow.refs = flow.refs || {};
    await saveFlow(telegramId, chatId, flow);
    const hint = flow.mode === "i2v" ? "Kirim 1–3 foto referensi." :
      flow.mode === "sfv" ? "Kirim tepat 1 foto sebagai frame pembuka." :
      flow.mode === "r2v" ? "Kirim 1 video referensi dan opsional 1 foto tambahan." :
      "Kirim 1 video untuk diperpanjang.";
    await say(chatId, "📎 REFERENSI VIDEO\n\n" + hint +
      "\nSetelah file terkirim, tekan Selesai & generate.");
    return;
  }
  if (flow.step === "refs") {
    await say(chatId, "Generator sedang menunggu file referensi. Kirim file terlebih dahulu atau tekan tombol Selesai.");
    return;
  }
  if (flow.step === "confirm" || flow.step === "generating") {
    await say(chatId, flow.step === "confirm"
      ? "Detail generate sudah ditampilkan. Gunakan tombol konfirmasi atau batal. Pesan teks tidak akan memulai generate."
      : "Video sedang diproses. Pesan tambahan tidak akan memulai generate baru.");
    return;
  }
  await say(chatId, "Sesi generator tidak dikenali. Ketik /video untuk memulai ulang.");
}

async function finishReferenceFlow(chatId: number, telegramId: number, origin: string) {
  const flow = await readFlow(telegramId);
  if (flow?.provider === "universeai" && flow.step === "refs") {
    const model = getUniverseVideoModel(String(flow.model_id || ""));
    if (!model) throw new Error("Model tidak ditemukan.");
    const rule = getUniverseModeRule(model, String(flow.mode || ""));
    const images = Array.isArray(flow.refs?.images) ? flow.refs.images : [];
    const videos = Array.isArray(flow.refs?.videos) ? flow.refs.videos : [];
    const minImages = Number(rule.imagesMin ?? model.imagesMin ?? 0);
    if (images.length < minImages) throw new Error("Model ini membutuhkan minimal " + minImages + " foto referensi.");
    if ((rule.videoRequired ?? model.videoRequired) && !videos.length) throw new Error("Model ini wajib menggunakan video referensi.");
    flow.step = "prompt";
    await saveFlow(telegramId, chatId, flow);
    await say(chatId, "✍️ TULIS PROMPT VIDEO\n\nKirim prompt. Jika panjang, lampirkan file .txt. " + (flow.prompt_required ? "Prompt wajib diisi." : "Prompt opsional; kirim SKIP jika tidak diperlukan."));
    return;
  }
  if(flow?.provider==="posbot"&&flow.step==="refs"){const n=Array.isArray(flow.refs?.images)?flow.refs.images.length:0;if(n<1)throw new Error("Kirim minimal satu foto referensi.");await saveFlow(telegramId,chatId,{...flow,step:"prompt"});await say(chatId,"✍️ TULIS PROMPT VIDEO. Maksimal "+Number(flow.prompt_max).toLocaleString("id-ID")+" karakter.");return;}
  if (!flow || flow.provider !== "seedance") {
    await say(chatId, "Belum ada proses referensi yang aktif. Buka Video Generator untuk memilih model kembali.", { inline_keyboard: [[{ text: "🎬 BUKA VIDEO GENERATOR", callback_data: "open_video" }]] });
    return;
  }
  if (flow.step !== "refs") {
    await say(chatId, flow.step === "prompt" ? "Referensi sudah selesai. Silakan kirim prompt video." : flow.step === "confirm" ? "Referensi dan prompt sudah tersimpan. Gunakan tombol konfirmasi yang terakhir." : "Tahap aktif saat ini: " + String(flow.step || "lanjutkan") + ". Tidak perlu mengulang referensi.");
    return;
  }
  flow.step = "prompt";
  await saveFlow(telegramId, chatId, flow);
  await say(chatId, "✍️ TULIS PROMPT VIDEO\n\nKirim deskripsi adegan, gerakan, kamera, dan gaya video. Maksimal " + Number(flow.prompt_max || 7000).toLocaleString("id-ID") + " karakter. Jika panjang, kirim sebagai file .txt.");
}

async function startSeedanceFlow(chatId: number, telegramId: number, origin: string, modelIndex: number) {
  const models = await getVideoModels(origin, telegramId);
  const seedance = models.filter((item: any) => item.provider === "seedance");
  const selected = Number.isInteger(modelIndex) && modelIndex >= 0 ? seedance[modelIndex] : null;
  if (!selected) throw new Error("Model tidak ditemukan. Buka ulang daftar model.");
  const info = seedanceInfo(selected);
  // selected already contains the complete model catalog record; do not fetch the same catalog again.
  const durations = info.durations;
  if (!durations.length) throw new Error("Pilihan durasi belum tersedia untuk model ini.");
  const options = info.isHappyWan || info.isMagi ? durations : [Math.max(...durations)];
  await saveFlow(telegramId, chatId, {
    provider: "seedance",
    step: "duration",
    model: info.id,
    model_version: selected.version,
    label: info.label,
    credits: info.isHappyWan ? info.flatPrice : info.credits,
    price_per_second: 0,
    flat_price:info.flatPrice,
    resolution:info.resolution,
    is_hj_promo:info.isHjPromo,
    direct_upload: info.isHappyWan,
    is_happywan: info.isHappyWan,
    durations: options,
    ratios: info.ratios,
    limits: { images: info.images, videos: 0, audios: info.audios },
    prompt_max: info.promptMax,
    refs: {}
  });
  const durationButtons = options.map((duration: number, index: number) => ({
    text: duration + " dtk · Rp" + Number(info.isHappyWan?info.flatPrice:info.credits).toLocaleString("id-ID"),
    callback_data: "sdur:" + index
  }));
  const durationKeyboard = info.isHappyWan
    ? Array.from({ length: Math.ceil(durationButtons.length / 2) }, (_, i) => durationButtons.slice(i * 2, i * 2 + 2))
    : durationButtons.map((button: any) => [button]);
  durationKeyboard.push([{ text: "↩️ KEMBALI PILIH MODEL", callback_data: "sdur_back" }]);
  const pricingNote = info.isHappyWan
    ? "Harga flat Rp" + info.flatPrice.toLocaleString("id-ID") + " untuk semua pilihan durasi."
    : "Harga flat Rp" + info.credits.toLocaleString("id-ID") + " per video.";
  await say(chatId,
    "🎬 " + info.label + "\n\n" + pricingNote + "\n\nPilih durasi:",
    { inline_keyboard: durationKeyboard }
  );
}

async function handleCallback(chatId: number, telegramId: number, origin: string, action: string, from: any = {}) {
  if (action === "check_group") {
    if (await isRequiredGroupMember(telegramId, true)) await showMenu(chatId, telegramId, from);
    else await showJoinRequired(chatId);
    return;
  }
  if (action === "open_menu") { await showMenu(chatId, telegramId, from); return; }
  if (action === "menu_credits") { await showCredits(chatId, telegramId); return; }
  if (action === "menu_account") { await showAccount(chatId, telegramId, from); return; }
  if (action === "menu_affiliate") { await showAffiliate(chatId, telegramId, origin); return; }
  if (action === "affiliate_withdraw_start") {
    const currentFlow = await readFlow(telegramId);
    if (currentFlow && currentFlow.provider !== "affiliate_withdraw") {
      await say(chatId, "⚠️ Kamu masih memiliki sesi generator yang aktif. Selesaikan atau batalkan sesi tersebut dengan /cancel sebelum mengajukan penarikan.");
      return;
    }
    const response = await fetch(origin + "/api/affiliate", {
      headers: { "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""), "x-kazama-telegram-user-id": String(telegramId) },
      cache: "no-store", signal: AbortSignal.timeout(15000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Saldo affiliate belum dapat diperiksa.");
    const balance = Number(data.account?.balance_idr || 0);
    if (balance < 50000) {
      await say(chatId, "⚠️ SALDO BELUM MENCUKUPI\n\nSaldo affiliate: Rp" + balance.toLocaleString("id-ID") + "\nMinimal penarikan: Rp50.000.", { inline_keyboard: [[{ text: "↩️ KEMBALI AFFILIATE", callback_data: "menu_affiliate" }]] });
      return;
    }
    await saveFlow(telegramId, chatId, { provider: "affiliate_withdraw", step: "amount", availableBalance: balance });
    await say(chatId, "💸 PENGAJUAN PENARIKAN AFFILIATE\n\nSaldo tersedia: Rp" + balance.toLocaleString("id-ID") + "\nMinimal penarikan Rp50.000.\n\nKirim nominal yang ingin ditarik, contoh: 50000. Pengajuan akan menunggu persetujuan admin sebelum transfer.", { inline_keyboard: [[{ text: "❌ BATALKAN", callback_data: "affiliate_withdraw_cancel" }]] });
    return;
  }
  if (action === "affiliate_withdraw_method:dana" || action === "affiliate_withdraw_method:bank") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.provider !== "affiliate_withdraw" || flow.step !== "method") throw new Error("Sesi penarikan sudah berakhir. Buka Affiliate lagi.");
    const method = action.endsWith(":dana") ? "dana" : "bank";
    await saveFlow(telegramId, chatId, { ...flow, step: "account_name", method });
    await say(chatId, "Kirim nama pemilik rekening/e-wallet sesuai data pencairan.");
    return;
  }
  if (action === "affiliate_withdraw_confirm") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.provider !== "affiliate_withdraw" || flow.step !== "confirm") throw new Error("Konfirmasi penarikan sudah kedaluwarsa.");
    await saveFlow(telegramId, chatId, { ...flow, step: "submitting" });
    try {
      const response = await fetch(origin + "/api/affiliate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""), "x-kazama-telegram-user-id": String(telegramId) },
        body: JSON.stringify({ action: "withdraw", amountIdr: Number(flow.amountIdr), method: flow.method, accountName: flow.accountName, accountNumber: flow.accountNumber, bankName: flow.bankName || "" }),
        cache: "no-store", signal: AbortSignal.timeout(20000)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Pengajuan penarikan gagal.");
      await saveFlow(telegramId, chatId, null);
      await say(chatId, "✅ PENGAJUAN PENARIKAN TERKIRIM\n\nNominal: Rp" + Number(flow.amountIdr).toLocaleString("id-ID") + "\nMetode: " + String(flow.method).toUpperCase() + "\nStatus: MENUNGGU KONFIRMASI ADMIN\nNomor pengajuan: " + String(result.withdrawal_id || "-") + "\n\nBelum ada uang yang dikirim. Admin akan memeriksa dan menyetujui atau menolak pengajuan terlebih dahulu. Saldo komisi tetap dikunci selama pemeriksaan.", { inline_keyboard: [[{ text: "🎁 LIHAT AFFILIATE", callback_data: "menu_affiliate" }], [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]] });
    } catch (error) {
      await saveFlow(telegramId, chatId, { ...flow, step: "confirm" });
      throw error;
    }
    return;
  }
  if (action === "affiliate_withdraw_cancel") {
    const flow = await readFlow(telegramId);
    if (flow?.provider === "affiliate_withdraw") await saveFlow(telegramId, chatId, null);
    await say(chatId, "Pengajuan penarikan dibatalkan. Tidak ada permintaan baru yang dikirim.", { inline_keyboard: [[{ text: "🎁 KEMBALI AFFILIATE", callback_data: "menu_affiliate" }]] });
    return;
  }
  if (action === "menu_support") { await showHelp(chatId); return; }
  if (action === "menu_admin") { await showAdminPanel(chatId, telegramId, origin); return; }
  if (action.startsWith("topup_pkg:")) {
    const index = Number(action.slice("topup_pkg:".length));
    const packages = [
      ["STARTER", 10000, 10000], ["PRO", 25000, 25000], ["PLUS", 50000, 50000],
      ["CREATOR · PALING LARIS", 100000, 100000], ["STUDIO", 200000, 200000],
      ["BUSINESS", 500000, 500000], ["ULTIMATE", 1000000, 1000000]
    ];
    if (!Number.isInteger(index) || !packages[index]) throw new Error("Paket isi saldo tidak ditemukan. Silakan pilih ulang.");
    const [name, credits, price] = packages[index];
    const account = await telegramAccount(telegramId);
    const email = String(account.profile.email || "Akun Telegram " + telegramId);
    const message = "Halo Admin KAZAMA AI, saya ingin mengisi saldo KAZAMA sebesar Rp" + Number(price).toLocaleString("id-ID") + ". Akun: " + email + ". Mohon informasi pembayaran.";
    const waUrl = "https://wa.me/6287790211303?text=" + encodeURIComponent(message);
    await say(chatId,
      "💳 KONFIRMASI ISI SALDO RUPIAH\n\nPaket: " + String(name) +
      "\nNominal: Rp" + Number(price).toLocaleString("id-ID") +
      
      "\nAkun: " + email +
      "\n\nUntuk melanjutkan pembayaran, hubungi admin melalui salah satu kontak resmi berikut. Pesan WhatsApp sudah disiapkan dengan detail paket ini. Kirim pesan secara manual setelah aplikasi terbuka.\n\nWhatsApp: 0877-9021-1303\nTelegram: @Renovt\n\nSaldo Rupiah akan ditambahkan setelah pembayaran terverifikasi. Proses ini tetap di Telegram; website tidak dibuka otomatis.",
      { inline_keyboard: [
        [{ text: "📷 Bayar dengan QRIS Otomatis", callback_data: "topup_qris:" + index }],
        [{ text: "🟢 Hubungi Admin via WhatsApp", url: waUrl }],
        [{ text: "✈️ Hubungi Admin via Telegram", url: "https://t.me/Renovt" }],
        [{ text: "↩️ Pilih Paket Lain", callback_data: "menu_credits" }],
        [{ text: "🏠 MENU UTAMA", callback_data: "open_menu" }]
      ] }
    );
    return;
  }
  if (action.startsWith("topup_qris:")) {
    const index = Number(action.slice("topup_qris:".length));
    if (!Number.isInteger(index) || index < 0 || index > 6) throw new Error("Paket isi saldo tidak valid.");
    const internalApiOrigin = "http://127.0.0.1:" + String(process.env.PORT || "3000");
    const response = await fetch(internalApiOrigin + "/api/casaku", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""),
        "x-kazama-telegram-user-id": String(telegramId)
      },
      body: JSON.stringify({ action: "create", packageIndex: index }),
      cache: "no-store",
      signal: AbortSignal.timeout(25000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result?.ok || !result?.order?.qrString) {
      throw new Error(String(result?.error || "QRIS belum tersedia. Silakan gunakan pembayaran manual."));
    }
    const order = result.order;
    const qrResponse = await fetch(internalApiOrigin + "/api/casaku/qr?data=" + encodeURIComponent(order.qrString), {
      cache: "no-store",
      signal: AbortSignal.timeout(15000)
    });
    if (!qrResponse.ok || !(qrResponse.headers.get("content-type") || "").toLowerCase().includes("image/png")) {
      throw new Error("Gambar QRIS belum berhasil dibuat. Silakan coba lagi.");
    }
    const qrBytes = await qrResponse.arrayBuffer();
    if (!qrBytes.byteLength || qrBytes.byteLength > 2 * 1024 * 1024) {
      throw new Error("Ukuran gambar QRIS tidak valid. Silakan coba lagi.");
    }
    await telegramPhoto(chatId, qrBytes,
      "📷 *PEMBAYARAN KAZAMA AI*\n\n" +
        "Paket: " + order.package +
        "\nJumlah pembayaran: *Rp" + Number(order.amount).toLocaleString("id-ID") + "*" +
        "\nID transaksi: " + String(order.displayTransactionId || order.transactionId) +
        "\nBatas pembayaran: " + new Date(order.expiresAt).toLocaleString("id-ID") +
        "\n\nSilakan scan QRIS di atas. Saldo akan masuk otomatis setelah pembayaran berhasil diverifikasi.",
      { inline_keyboard: [
        [{ text: "🔄 Periksa Status Pembayaran", callback_data: "topup_status:" + order.transactionId }],
        [{ text: "💬 Pembayaran Manual via Admin", callback_data: "topup_pkg:" + index }],
        [{ text: "↩️ Paket Rupiah", callback_data: "menu_credits" }]
      ] }
    );
    return;
  }
  if (action.startsWith("topup_status:")) {
    const transactionId = action.slice("topup_status:".length);
    const internalApiOrigin = "http://127.0.0.1:" + String(process.env.PORT || "3000");
    const response = await fetch(internalApiOrigin + "/api/casaku", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""),
        "x-kazama-telegram-user-id": String(telegramId)
      },
      body: JSON.stringify({ action: "status", transactionId }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result?.ok) throw new Error(String(result?.error || "Status pembayaran belum dapat diperiksa."));
    if (result.status === "paid") {
      await say(chatId, "✅ PEMBAYARAN BERHASIL\n\nSaldo Rupiah sudah masuk ke akun KAZAMA AI. Ketik /saldo untuk melihat saldo terbaru.");
    } else {
      await say(chatId, "⏳ Status pembayaran: " + String(result.status || "pending").toUpperCase() +
        "\nJika kamu sudah membayar, tunggu sebentar lalu periksa kembali. Jangan lakukan pembayaran ulang untuk transaksi yang sama.",
        { inline_keyboard: [
          [{ text: "🔄 Periksa Lagi", callback_data: "topup_status:" + transactionId }],
          [{ text: "💰 Saldo Rupiah Saya", callback_data: "menu_credits" }]
        ] }
      );
    }
    return;
  }
  if (action === "topup_info") { await showCredits(chatId, telegramId); return; }
  if (action === "link_help") { await say(chatId, "Bot KAZAMA menggunakan akun Telegram mandiri. Fitur tautan website tidak tersedia."); return; }
  if (action === "admin_tickets") {
    const account = await telegramAccount(telegramId);
    if (!account.isAdmin) throw new Error("Akses Admin Panel ditolak.");
    const db = dbAdmin();
    const { data, error } = await db.from("support_tickets").select("id,email,subject,status,created_at").in("status", ["open", "in_progress"]).order("created_at", { ascending: false }).limit(8);
    if (error) throw error;
    const summary = (data || []).map((ticket: any) => "• " + String(ticket.subject).slice(0, 90) + "\n  " + String(ticket.email || "Pengguna") + " · " + String(ticket.status)).join("\n");
    await say(chatId, "📨 LAPORAN BANTUAN AKTIF\n\n" + (summary || "Tidak ada laporan aktif."), { inline_keyboard: [[{ text: "↩️ ADMIN PANEL", callback_data: "menu_admin" }]] });
    return;
  }
  if (action.startsWith("support_category:")) {
    const category = action.slice("support_category:".length);
    if (!["generation_failed", "credit_issue", "upload_issue", "account_issue", "payment_issue", "other"].includes(category)) throw new Error("Kategori bantuan tidak valid.");
    await saveFlow(telegramId, chatId, { provider: "support", step: "support_subject", category });
    await say(chatId, "📝 BUAT LAPORAN BANTUAN\n\nKirim judul singkat masalahmu (3–120 karakter).\nContoh: Foto referensi gagal diunggah.");
    return;
  }
  if (action.startsWith("ua_") || action.startsWith("mc_") || action.startsWith("seed_") || action.startsWith("sdur:") || action.startsWith("sratio:") || action === "refs_done" || action === "edit_prompt" || action === "confirm_generate" || action === "cancel_confirmation" || action === "show_confirmation" || action === "wan18_accept") { await say(chatId, "Model lama sudah tidak tersedia. Silakan pilih salah satu dari 10 model KAZAMA AI yang aktif.", { inline_keyboard: [[{ text: "🎬 BUKA 10 MODEL", callback_data: "open_video" }]] }); return; }
  if (action === "open_video" || action === "tool_video" || action === "open_universe") { await showVideoModels(chatId, telegramId, origin); return; }
  if(action.startsWith("pb_cat:")){const key=action.slice(7);await showPosbotModels(chatId,origin,key);return;}
  if(action==="pb_offline"){await sayVideoGenerator(chatId,"🔴 Model sedang offline sementara. Silakan pilih model lain.");return;}
  if(action.startsWith("pb_select:")){await showPosbotModelCard(chatId,action.slice(9));return;}
  if(action.startsWith("pb_start:")){await startPosbotFlow(chatId,telegramId,origin,action.slice(9));return;}
  if(action.startsWith("pb_again:")){await startPosbotFlow(chatId,telegramId,origin,action.slice(9));return;}
  if(action==="pb_back"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"){await showPosbotModels(chatId,origin,"all");return;}
    const id=String(f.model_id||"");
    const step=getPreviousVideoStep(id,String(f.step||""),String(f.mode||""));
    const backRefs={...(f.refs||{})};await saveFlow(telegramId,chatId,{...f,refs:backRefs,step});
    if(step==="motion_image")await sayVideoGenerator(chatId,"📷 KIRIM 1 FOTO KARAKTER",{inline_keyboard:[[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="motion_video")await sayVideoGenerator(chatId,"🎞 KIRIM 1 VIDEO GERAKAN (maks. 30 detik)",{inline_keyboard:[[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="upscale_video")await sayVideoGenerator(chatId,"🎞 KIRIM 1 VIDEO (maks. 30 detik)",{inline_keyboard:[[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="scale")await sayVideoGenerator(chatId,"PILIH SKALA VIDEO",{inline_keyboard:[[{text:"2x",callback_data:"pb_scale:2"},{text:"4x",callback_data:"pb_scale:4"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="fps")await sayVideoGenerator(chatId,"PILIH FPS",{inline_keyboard:[[{text:"60 FPS",callback_data:"pb_fps:60"},{text:"30 FPS",callback_data:"pb_fps:30"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="refs")await promptPosbotReferences(chatId,{...f,step});
    else if(step==="videos")await promptPosbotReferences(chatId,{...f,step:"videos"});
    else if(step==="mode")await sayVideoGenerator(chatId,"PILIH MODE",{inline_keyboard:[[{text:"Teks ke Video",callback_data:"pb_mode:t2v"}],[{text:"Gambar ke Video",callback_data:"pb_mode:i2v"}],[{text:"Referensi",callback_data:"pb_mode:r2v"}],[{text:"Batal",callback_data:"pb_cancel"}]]});
    else if(step==="prompt")await showPosbotPrompt(chatId,f);
    else if(step==="duration"){const total=Number(f.total_video_duration||0),choices=[5,10,15,20,25,30].filter(x=>x+total<=30);await sayVideoGenerator(chatId,"PILIH DURASI OUTPUT",{inline_keyboard:[...choices.map(x=>[{text:x+" detik",callback_data:"pb_duration:"+x}]),[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});}
    else if(step==="aspect")await sayVideoGenerator(chatId,"PILIH RASIO VIDEO",{inline_keyboard:[[{text:"9:16",callback_data:"pb_ratio:9:16"},{text:"16:9",callback_data:"pb_ratio:16:9"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else await showPosbotModelCard(chatId,id);
    return;
  }
  if(action.startsWith("pb_mode:")){
    const f=await readFlow(telegramId),mode=action.slice(8);
    if(!f||f.provider!=="posbot"||f.step!=="mode"||!["t2v","i2v","r2v"].includes(mode))throw new Error("Pilihan mode tidak berlaku.");
    const next={...f,mode,request_idempotency_key:crypto.randomUUID(),step:mode==="t2v"?"prompt":"refs"};
    await saveFlow(telegramId,chatId,next);
    if(mode==="t2v"){await showPosbotPrompt(chatId,next);return;}
    await sayVideoGenerator(chatId,"⚠️ Wajah orang asli ditolak filter, gunakan objek, produk, lanskap, atau karakter AI.\n\n"+(mode==="i2v"?"Kirim hingga 10 gambar untuk Gambar ke Video.":"Kirim hingga 10 gambar referensi.")+"\n\n"+String(f.label||""),{inline_keyboard:[[{text:"Selesai Kirim Gambar",callback_data:"pb_refs_done"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;
  }
  if(action.startsWith("pb_ratio:")){const f=await readFlow(telegramId);const ratio=action.slice(9);if(!f||f.provider!=="posbot"||f.step!=="aspect"||!f.supports_aspect||!["9:16","16:9"].includes(ratio))throw new Error("Pilihan rasio tidak berlaku.");const next={...f,ratio,request_idempotency_key:crypto.randomUUID(),step:"confirm"};await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;}
  if(action==="pb_restart"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot")throw new Error("Sesi sudah berakhir.");await startPosbotFlow(chatId,telegramId,origin,String(f.model_id||""));return;}
  if(action==="pb_cancel"){await saveFlow(telegramId,chatId,null);await sayVideoGenerator(chatId,"Sesi Video Generator dibatalkan.",{inline_keyboard:[[{text:"🎬 Video Generator",callback_data:"open_video"}],[{text:"Menu Utama",callback_data:"open_menu"}]]});return;}
  if(action==="pb_skip_videos"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="videos")throw new Error("Tahap ini sudah berakhir.");const imageCount=Array.isArray(f.refs?.images)?f.refs.images.length:0,videoCount=Array.isArray(f.refs?.videos)?f.refs.videos.length:0;if(f.model_id==="wan3_ref_720p_30s"&&imageCount+videoCount<1){await sayVideoGenerator(chatId,"Minimal satu file referensi diperlukan. Kirim foto atau video terlebih dahulu.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batal",callback_data:"pb_cancel"}]]});return;}const next={...f,step:"prompt"};await saveFlow(telegramId,chatId,next);await showPosbotPrompt(chatId,next);return;}
  if(action==="pb_scale:2"||action==="pb_scale:4"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="scale")throw new Error("Pilihan skala tidak berlaku.");await saveFlow(telegramId,chatId,{...f,scale:Number(action.split(":")[1]),request_idempotency_key:crypto.randomUUID(),step:"fps"});await sayVideoGenerator(chatId,"PILIH FPS",{inline_keyboard:[[{text:"60 FPS",callback_data:"pb_fps:60"},{text:"30 FPS",callback_data:"pb_fps:30"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;}
  if(action==="pb_fps:60"||action==="pb_fps:30"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="fps")throw new Error("Pilihan FPS tidak berlaku.");const next={...f,fps:Number(action.split(":")[1]),request_idempotency_key:crypto.randomUUID(),step:"confirm"};await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;}
  if(action.startsWith("pb_duration:")){const f=await readFlow(telegramId);const duration=Number(action.slice(12));if(!f||f.provider!=="posbot"||f.step!=="duration"||!Number.isInteger(duration)||duration<5||duration>30||duration+Number(f.total_video_duration||0)>30)throw new Error("Durasi tidak sesuai batas video acuan.");const next={...f,duration,request_idempotency_key:crypto.randomUUID(),step:"confirm"};await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;}
  if(action==="pb_ratio_back"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot")throw new Error("Sesi tidak berlaku.");await saveFlow(telegramId,chatId,{...f,step:"prompt"});await sayVideoGenerator(chatId,"✍️ TULIS PROMPT GERAKAN",{inline_keyboard:[[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;}
  if(action==="pb_refs_done"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="refs")throw new Error("Sesi model tidak aktif.");
    const ni=Array.isArray(f.refs?.images)?f.refs.images.length:0,nv=Array.isArray(f.refs?.videos)?f.refs.videos.length:0;
    const id=String(f.model_id||"");
    if(id==="kling_30_std"||id==="upscale_video")throw new Error("Kirim file sesuai langkah yang diminta.");
    if(id==="kling4_ref_720p_15s"&&!(ni>=1&&ni<=10))throw new Error("Kirim minimal 1 dan maksimal 10 gambar referensi terlebih dahulu.");
    if(id==="wan3_ref_720p_30s"&&!(ni<=9&&nv<=5))throw new Error("Batas referensi adalah 9 gambar dan 5 video.");
    if(id!=="kling4_ref_720p_15s"&&id!=="wan3_ref_720p_30s"&&!(ni>=1&&ni<=Number(f.max_images||0)))throw new Error("Jumlah gambar belum sesuai. Saat ini "+ni+"/"+Number(f.max_images||0)+".");
    if(id==="kling4_ref_720p_15s"||id==="wan3_ref_720p_30s"){const next={...f,step:"videos"};await saveFlow(telegramId,chatId,next);await promptPosbotReferences(chatId,next);return;}
    const next={...f,step:"prompt"};await saveFlow(telegramId,chatId,next);await showPosbotPrompt(chatId,next);return;
  }
  if(action==="pb_remove_last"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||!["refs","videos"].includes(String(f.step)))throw new Error("Tidak ada sesi referensi aktif.");
    const refs={...(f.refs||{})};const last=String(f.lastRefField||"");const field=last&&Array.isArray(refs[last])&&refs[last].length?last:f.step==="videos"?(refs.videos?.length?"videos":""):refs.videos?.length?"videos":refs.images?.length?"images":refs.audios?.length?"audios":"";
    if(!field){await sayVideoGenerator(chatId,"Belum ada file yang bisa dihapus.");return;}
    refs[field]=refs[field].slice(0,-1);const durations=Array.isArray(f.video_durations)?f.video_durations.slice(0,Math.max(0,refs.videos?.length||0)):[];
    const next={...f,refs,lastRefField:"",video_durations:durations,total_video_duration:durations.reduce((a:number,b:number)=>a+Number(b||0),0),request_idempotency_key:crypto.randomUUID()};
    await saveFlow(telegramId,chatId,next);if(f.step==="videos")await sayVideoGenerator(chatId,"🎞 KIRIM 0–5 VIDEO ACUAN. Tekan Lewati jika tidak ada.",{inline_keyboard:[[{text:"Lewati",callback_data:"pb_skip_videos"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batal",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});else await promptPosbotReferences(chatId,next);return;
  }
  if(action==="pb_prompt_example"){
   const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="prompt")throw new Error("Contoh prompt tidak tersedia.");
   const sample=f.model_id==="kling4_ref_720p_15s"?"@Image1 menjadi karakter utama. @Video1 menjadi acuan gerakan. Karakter bergerak alami, kamera mengikuti subjek dengan halus, pencahayaan sinematik, dan detail tetap konsisten.":
    f.model_id==="wan3_ref_720p_30s"?"@Image1 menjadi tampilan utama. @Video1 menjadi acuan gerakan. Buat adegan sinematik dengan kamera halus, pencahayaan alami, dan detail objek konsisten.":
    "Subjek bergerak secara alami, kamera mengikuti dengan stabil, pencahayaan sinematik, detail tajam, dan latar tetap konsisten.";
   await sayVideoGenerator(chatId,"💡 CONTOH PROMPT\n\n"+sample+"\n\nSalin contoh ini, ubah sesuai kebutuhan, lalu kirim prompt kamu.",{inline_keyboard:[[{text:"↩️ KEMBALI KE PROMPT",callback_data:"pb_prompt_text"}],[{text:"Batal",callback_data:"pb_cancel"}]]});return;
  }
  if(action==="pb_refs_list"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.model_id!=="kling4_ref_720p_15s"||f.step!=="prompt")throw new Error("Daftar rujukan tidak tersedia pada tahap ini.");const images=Array.isArray(f.refs?.images)?f.refs.images:[],videos=Array.isArray(f.refs?.videos)?f.refs.videos:[];const lines=[...images.map((_:any,i:number)=>"@Image"+(i+1)+" — Gambar "+(i+1)),...videos.map((_:any,i:number)=>"@Video"+(i+1)+" — Video "+(i+1))];await sayVideoGenerator(chatId,"📋 DAFTAR RUJUKAN\n\n"+(lines.join("\n")||"Belum ada file referensi.")+"\n\nGunakan nama rujukan di atas di dalam prompt.",{inline_keyboard:[[{text:"↩️ Kembali ke Prompt",callback_data:"pb_prompt_text"}],[{text:"Batal",callback_data:"pb_cancel"}]]});return;}
  if(action==="pb_edit_prompt"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="confirm")throw new Error("Sesi ubah prompt sudah tidak berlaku.");const next={...f,step:"prompt"};await saveFlow(telegramId,chatId,next);await showPosbotPrompt(chatId,next);return;}
  if(action==="pb_prompt_text"||action==="pb_prompt_file"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="prompt")throw new Error("Tahap prompt sudah tidak berlaku.");await saveFlow(telegramId,chatId,f);await showPosbotPrompt(chatId,f);return;}
  if(action==="pb_check_balance"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="confirm")throw new Error("Ringkasan generate sudah tidak berlaku.");await showPosbotConfirmation(chatId,telegramId,f);return;}
  if(action==="pb_confirm"||action==="pb_retry"){const f=await claimPosbotGeneration(telegramId,chatId);if(!f){const current=await readFlow(telegramId);if(current?.provider==="posbot"&&current.step==="submitting"){await sayVideoGenerator(chatId,"Permintaan sedang diproses. Tunggu hasilnya, jangan tekan Generate berulang kali.");return;}throw new Error("Konfirmasi sudah tidak berlaku. Periksa sesi lalu mulai kembali.");}try{await sendPosbotGenerate(chatId,telegramId,origin,f);}catch(error){await saveFlow(telegramId,chatId,{...f,step:"confirm",request_idempotency_key:(error as any)?.retryWithNewKey?crypto.randomUUID():String(f.request_idempotency_key||crypto.randomUUID())});if(error instanceof Error&&/saldo rupiah tidak cukup/i.test(error.message)){await sayVideoGenerator(chatId,"⚠️ Saldo tidak mencukupi untuk generate ini.",{inline_keyboard:[[{text:"Isi Saldo",callback_data:"menu_credits"}],[{text:"Cek Saldo & Lanjut",callback_data:"pb_check_balance"}],[{text:"Batal",callback_data:"pb_cancel"}]]});return;}await sayVideoGenerator(chatId,"Video belum berhasil dibuat. Input kamu tetap tersimpan. Jika biaya sudah terpotong, sistem memproses pengembalian otomatis.",{inline_keyboard:[[{text:"Coba Lagi",callback_data:"pb_retry"}],[{text:"Ubah Input",callback_data:"pb_back"}],[{text:"Batal",callback_data:"pb_cancel"}]]});return;}return;}
  if (action === "seed_categories" || action.startsWith("seed_category:") || action.startsWith("seed_model:") || action.startsWith("seed_offline:")) { await saveFlow(telegramId, chatId, null); await say(chatId, "Model tersebut sudah tidak tersedia. Silakan pilih model dari menu Video Generator.", { inline_keyboard: [[{ text: "🎬 BUKA VIDEO GENERATOR", callback_data: "open_video" }]] }); return; }
  if (action === "ua_categories") { await showUniverseCategories(chatId); return; }
  if (action === "mc_category") { await showMotionControlCategory(chatId); return; }
  if (action.startsWith("mc_page:")) { await showMotionControlCategory(chatId, Number(action.slice(8))); return; }
  if (action.startsWith("mc_model:")) { await startUniverseFlow(chatId, telegramId, action.slice(9)); return; }
  if (action.startsWith("ua_cat:")) { await showUniverseCategory(chatId, action.slice(7)); return; }
  if (action.startsWith("ua_model:")) { await startUniverseFlow(chatId, telegramId, action.slice(9)); return; }
  if (action === "wan18_accept") {
    const pending = await readFlow(telegramId);
    if (!pending || pending.step !== "wan_consent" || pending.model_id !== "wan30_max_spicy") throw new Error("Persetujuan sudah kedaluwarsa. Pilih model kembali.");
    await startUniverseFlow(chatId, telegramId, "wan30_max_spicy", true);
    return;
  }
  if (action.startsWith("ua_mode:")) {
    const parts = action.split(":"); const model = getUniverseVideoModel(parts[1]); const mode = parts.slice(2).join(":");
    const flow = await readFlow(telegramId);
    if (!model || !flow || flow.provider !== "universeai" || flow.step !== "mode" || flow.model_id !== model.id || !model.modes?.includes(mode)) throw new Error("Pilihan mode sudah kedaluwarsa.");
    if (model.durationOptions?.length && model.durationOptions.length > 1) {
      await saveFlow(telegramId, chatId, { ...flow, step: "duration", mode });
      await say(chatId, "⏱️ PILIH DURASI · " + model.name, {
        inline_keyboard: model.durationOptions.map((duration: number) => {
          const price = getUniversePriceOptions(model).find((item: any) => String(item.mode || "") === mode && Number(item.duration) === Number(duration) && String(item.resolution) === String(model.fixedResolution || model.defaultResolution || ""));
          return [{ text: duration + " detik · Rp" + Number(price?.customer_price_idr || 0).toLocaleString("id-ID"), callback_data: "ua_duration:" + model.id + ":" + mode + ":" + duration }];
        }).concat([[{ text: "Batalkan", callback_data: "cancel_flow" }]])
      });
    } else {
      // Keep resolution internal for every mode; choose the configured model default.
      const internalResolution = String(model.fixedResolution || model.defaultResolution || model.resolutionOptions?.[0] || "720p");
      await showUniverseAspectOptions(chatId, telegramId, model, mode, internalResolution);
    }
    return;
  }
  if (action.startsWith("ua_duration:")) {
    const parts = action.split(":"); const model = getUniverseVideoModel(parts[1]); const mode = String(parts[2] || ""); const duration = Number(parts[3]);
    const flow = await readFlow(telegramId);
    if (!model || !flow || flow.provider !== "universeai" || flow.step !== "duration" || flow.model_id !== model.id || !model.modes?.includes(mode) || !model.durationOptions?.includes(duration)) throw new Error("Pilihan durasi sudah kedaluwarsa.");
    await showUniverseAspectOptions(chatId, telegramId, model, mode, String(model.fixedResolution || model.defaultResolution || model.resolutionOptions?.[0] || "720p"), duration);
    return;
  }
  if (action.startsWith("ua_resolution:")) {
    const parts = action.split(":"); const model = getUniverseVideoModel(parts[1]); const mode = model?.modeRequired ? String(parts[2] || "") : "";
    const resolution = model?.modeRequired ? String(parts[3] || "") : String(parts[2] || "");
    const flow = await readFlow(telegramId);
    if (!model || !flow || flow.provider !== "universeai" || flow.step !== "resolution" || flow.model_id !== model.id || !model.resolutionOptions?.includes(resolution)) throw new Error("Pilihan sudah kedaluwarsa. Silakan pilih model kembali.");
    await showUniverseAspectOptions(chatId, telegramId, model, mode, resolution);
    return;
  }
  if (action.startsWith("ua_aspect:")) {
    const index = Number(action.slice("ua_aspect:".length));
    const flow = await readFlow(telegramId);
    const selectedModel = flow?.provider === "universeai" ? getUniverseVideoModel(String(flow.model_id || "")) : null;
    const selectedMode = String(flow?.mode || "");
    const rule = selectedModel ? getUniverseModeRule(selectedModel, selectedMode) : {};
    const aspects = selectedModel
      ? (Array.isArray(rule.aspectOptions) && rule.aspectOptions.length ? rule.aspectOptions : selectedModel.aspectOptions || []).map(String)
      : [];
    if (!selectedModel || flow?.step !== "aspect" || !Number.isInteger(index) || !aspects[index]) {
      throw new Error("Pilihan rasio sudah kedaluwarsa. Silakan mulai ulang.");
    }
    await prepareUniverseFlow(chatId, telegramId, selectedModel, selectedMode, String(flow.resolution || selectedModel.fixedResolution || selectedModel.defaultResolution || "720p"), aspects[index], Number(flow.duration || 0) || undefined);
    return;
  }
  if (action.startsWith("ua_page:")) {
    const [, category, offset] = action.split(":");
    await showUniverseCategory(chatId, category, Number(offset) || 0);
    return;
  }
  if (action === "cancel_flow") {
    const activeFlow = await readFlow(telegramId);
    if (activeFlow?.provider === "universeai" && activeFlow?.model_id) {
      const selectedModel = getUniverseVideoModel(String(activeFlow.model_id));
      await saveFlow(telegramId, chatId, null);
      await showUniverseCategory(chatId, String(selectedModel?.category || "__all__"));
      return;
    }
    if (activeFlow?.provider === "posbot") {
      await saveFlow(telegramId, chatId, null);
      await showPosbotModels(chatId, origin, "all");
      return;
    }
    await saveFlow(telegramId, chatId, null);
    await say(chatId, "Proses generator dibatalkan. Ketik /video untuk mulai lagi.");
    return;
  }
  if (action === "remove_last_ref") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.step !== "refs" || !flow.lastRefField) throw new Error("Tidak ada referensi terakhir untuk dihapus.");
    const field = String(flow.lastRefField);
    if (!["images", "videos", "audios"].includes(field)) throw new Error("Jenis referensi tidak valid.");
    const items = Array.isArray(flow.refs?.[field]) ? [...flow.refs[field]] : [];
    if (!items.length) throw new Error("Referensi sudah kosong.");
    items.pop();
    flow.refs = { ...(flow.refs || {}), [field]: items };
    flow.lastRefField = null;
    await saveFlow(telegramId, chatId, flow);
    await say(chatId, "↩️ Referensi terakhir dihapus.\nFoto: " + (flow.refs.images || []).length + " · Video: " + (flow.refs.videos || []).length + " · Audio: " + (flow.refs.audios || []).length + "\n\nKirim file lagi atau lanjutkan.", { inline_keyboard: [[{ text: "Selesai & lanjut", callback_data: "refs_done" }], [{ text: "Batalkan", callback_data: "cancel_flow" }]] });
    return;
  }
  if (action === "refs_retry_hint") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.step !== "refs") {
      if (flow?.provider === "seedance") {
        await say(chatId, "Tahap referensi sudah dilewati. Lanjutkan dari tahap " + String(flow.step || "berikutnya") + ".");
        return;
      }
      throw new Error("Sesi referensi sudah berakhir. Ketik /video untuk mulai lagi.");
    }
    await say(chatId, "↻ SIAP COBA LAGI\n\nKirim ulang hanya file yang tadi gagal. File yang sudah mendapat konfirmasi berhasil tetap tersimpan. Kirim satu file, lalu tunggu konfirmasi upload selesai.", {
      inline_keyboard: [[{ text: "Batalkan sesi", callback_data: "cancel_flow" }]]
    });
    return;
  }
  if (action === "refs_done") { await finishReferenceFlow(chatId, telegramId, origin); return; }
  if (action === "edit_prompt") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.step !== "confirm") {
      if (flow?.provider === "seedance") {
        await say(chatId, flow.step === "prompt" ? "Kamu sudah berada di tahap prompt. Kirim prompt baru untuk memperbarui." : "Tahap konfirmasi sudah berubah. Tahap aktif: " + String(flow.step || "tidak tersedia") + ".");
        return;
      }
      throw new Error("Konfirmasi sudah kedaluwarsa.");
    }
    await saveFlow(telegramId, chatId, { ...flow, step: "prompt", prompt_from_file: false, prompt_file_name: "" });
    await say(chatId, "✍️ KIRIM PROMPT BARU\n\nReferensi yang sudah diunggah tetap tersimpan. Kirim prompt pengganti; setelah itu ringkasan konfirmasi muncul lagi.");
    return;
  }
  if (action === "cancel_confirmation") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.step !== "confirm") {
      if (flow?.provider === "seedance") {
        await say(chatId, "Konfirmasi tidak perlu dibatalkan lagi. Tahap aktif saat ini: " + String(flow.step || "tidak tersedia") + ".");
        return;
      }
      throw new Error("Konfirmasi sudah berakhir.");
    }
    await saveFlow(telegramId, chatId, { ...flow, step: "prompt" });
    await say(chatId, "❎ Generate dibatalkan. Foto, video, audio, pilihan model, dan prompt tetap tersimpan. Tidak ada Rupiah yang dipotong.",
      { inline_keyboard: [[{ text: "🧾 LIHAT KONFIRMASI LAGI", callback_data: "show_confirmation" }], [{ text: "🗑 HAPUS SESI", callback_data: "cancel_flow" }]] });
    return;
  }
  if (action === "show_confirmation") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.step !== "prompt") throw new Error("Draft generate tidak ditemukan.");
    await showGenerationConfirmation(chatId, telegramId, flow);
    return;
  }
  if (action === "confirm_generate") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.step !== "confirm") {
      if (flow?.provider === "seedance") {
        await say(chatId, "Tahap konfirmasi sudah berubah. Periksa tahap aktif: " + String(flow.step || "tidak tersedia") + ". Jika prompt sudah siap, gunakan tombol konfirmasi terbaru.");
        return;
      }
      throw new Error("Konfirmasi sudah kedaluwarsa. Mulai ulang dengan /video.");
    }
    if (flow.provider === "seedance" && !String(flow.prompt || "").trim()) {
      await say(chatId, "Prompt masih kosong. Kirim prompt video terlebih dahulu.");
      return;
    }
    if (flow.provider === "universeai" && flow.prompt_required && !String(flow.prompt || "").trim()) throw new Error("Konfirmasi sudah kedaluwarsa. Mulai ulang dengan /video.");
    const account = await telegramAccount(telegramId);
    const cost = account.isAdmin ? 0 : Math.max(0, Number(flow.credits || 0));
    if (!account.isAdmin && account.credits < cost) {
      await say(chatId, "⚠️ Saldo berubah dan sekarang tidak mencukupi. Tidak ada generate yang dijalankan. Silakan top up terlebih dahulu.");
      return;
    }
    await saveFlow(telegramId, chatId, { ...flow, step: "generating" });
    if (flow.provider === "universeai") { await sendUniverseGenerate(chatId, telegramId, origin, flow); return; }
    if(flow.provider==="posbot"){await sendPosbotGenerate(chatId,telegramId,origin,flow);return;}
    if (flow.provider !== "seedance") throw new Error("Generator tidak tersedia. Ketik /video untuk mulai.");
    await sendSeedanceGenerate(chatId, telegramId, origin, flow, String(flow.prompt));
    return;
  }

  if (action === "video_models") {
    await showVideoModels(chatId, telegramId, origin);
    return;
  }
  if (action.startsWith("seed_category:")) {
    const version = action.slice("seed_category:".length);
    if (version !== "2.0" && version !== "2.5" && version !== "happywan") throw new Error("Kategori model tidak dikenal.");
    await showSeedanceVariants(chatId, telegramId, origin, version);
    return;
  }

  if (action.startsWith("seed_model:") || action.startsWith("sdmodel:")) {
    const index = action.startsWith("seed_model:") ? action.slice(11) : action.slice(8);
    await startSeedanceFlow(chatId, telegramId, origin, Number(index));
    return;
  }
  if (action.startsWith("seed_offline:")) {
    await say(chatId, "🔴 Model ini sedang offline sementara. Model tetap ada di daftar dan bisa digunakan kembali saat statusnya online.");
    return;
  }
  if (action === "sdur_back") {
    const flow = await readFlow(telegramId);
    if (!flow || flow.provider !== "seedance") {
      await showVideoModels(chatId, telegramId, origin);
      return;
    }
    await showSeedanceVariants(chatId, telegramId, origin, String(flow.model_version || "happywan"));
    return;
  }
  if (action.startsWith("sdur:")) {
    const index = Number(action.slice(5));
    const flow = await readFlow(telegramId);
    if (!flow || flow.provider !== "seedance") {
      await say(chatId, "Pilihan durasi ini sudah tidak aktif. Buka kembali Video Generator untuk memilih model.", { inline_keyboard: [[{ text: "🎬 BUKA VIDEO GENERATOR", callback_data: "open_video" }]] });
      return;
    }
    if (flow.step !== "duration") {
      if (flow.step === "ratio" && Array.isArray(flow.ratios) && flow.ratios.length) {
        await say(chatId, "📐 PILIH ASPECT RATIO", { inline_keyboard: flow.ratios.map((ratio: string, i: number) => [{ text: ratio, callback_data: "sratio:" + i }]) });
      } else {
        await say(chatId, "Pilihan durasi sudah tersimpan. Tahap aktif saat ini: " + String(flow.step || "lanjutkan") + ".", { inline_keyboard: [[{ text: "↩️ LANJUTKAN VIDEO", callback_data: flow.step === "refs" ? "refs_done" : "open_video" }]] });
      }
      return;
    }
    if (!Number.isInteger(index) || !flow.durations?.[index]) {
      await say(chatId, "Pilih salah satu durasi yang tersedia:", { inline_keyboard: (flow.durations || []).map((duration: number, i: number) => [{ text: duration + " detik", callback_data: "sdur:" + i }]) });
      return;
    }
    const duration = Number(flow.durations[index]);
    if (!Array.isArray(flow.ratios) || !flow.ratios.length) {
      await say(chatId, "Pilihan rasio belum terbaca dari katalog model. Muat ulang daftar model dan pilih kembali.", { inline_keyboard: [[{ text: "🔄 MUAT ULANG MODEL", callback_data: "open_video" }]] });
      return;
    }
    const credits = flow.is_happywan ? Number(flow.flat_price||flow.credits||0) : Number(flow.credits || 0);
    await saveFlow(telegramId, chatId, { ...flow, step: "ratio", duration, credits });
    await say(chatId, (flow.is_happywan
      ? "✅ Durasi dipilih: " + duration + " detik\nHarga flat: Rp" + credits.toLocaleString("id-ID") + "\n\n"
      : "") + "📐 PILIH ASPECT RATIO", {
      inline_keyboard: flow.ratios.map((ratio: string, i: number) => [{ text: ratio, callback_data: "sratio:" + i }])
    });
    return;
  }
  if (action.startsWith("sratio:")) {
    const index = Number(action.slice(7));
    const flow = await readFlow(telegramId);
    if (!flow || flow.provider !== "seedance") {
      await say(chatId, "Pilihan rasio ini sudah tidak aktif. Buka kembali Video Generator untuk memilih model.", { inline_keyboard: [[{ text: "🎬 BUKA VIDEO GENERATOR", callback_data: "open_video" }]] });
      return;
    }
    if (flow.step !== "ratio") {
      const nextStep = flow.step === "refs" ? "Silakan lanjutkan unggah referensi atau tekan Selesai referensi & lanjut." : flow.step === "prompt" ? "Silakan kirim prompt video." : "Tahap aktif: " + String(flow.step || "lanjutkan") + ".";
      await say(chatId, flow.ratio ? "Rasio " + String(flow.ratio) + " sudah dipilih. " + nextStep : "Pilihan rasio tidak perlu dipilih ulang. " + nextStep);
      return;
    }
    if (!Array.isArray(flow.ratios) || !flow.ratios.length) {
      await say(chatId, "Pilihan rasio belum terbaca. Muat ulang daftar model untuk memuat pilihan yang tersedia.", { inline_keyboard: [[{ text: "🔄 MUAT ULANG MODEL", callback_data: "open_video" }]] });
      return;
    }
    if (!Number.isInteger(index) || !flow.ratios[index]) {
      await say(chatId, "Pilih salah satu rasio yang tersedia:", { inline_keyboard: flow.ratios.map((ratio: string, i: number) => [{ text: ratio, callback_data: "sratio:" + i }]) });
      return;
    }
    const ratio = String(flow.ratios[index]);
    const limits = flow.limits || {};
    await saveFlow(telegramId, chatId, { ...flow, step: "refs", ratio, refs: {}, session_nonce: crypto.randomUUID() });
    const hasRefs = Number(limits.images || 0) + Number(limits.videos || 0) + Number(limits.audios || 0) > 0;
    if (hasRefs) {
      const types = [
        Number(limits.images || 0) ? "Foto maksimal " + limits.images : "",
        Number(limits.videos || 0) ? "Video maksimal " + limits.videos : "",
        Number(limits.audios || 0) ? "Audio maksimal " + limits.audios : ""
      ].filter(Boolean).join(" · ");
      await say(chatId,
        "📎 REFERENSI MODEL VIDEO\n\n" + types +
        "\n\nPANDUAN UPLOAD AGAR TIDAK TIMEOUT:\n" +
        "• Kirim foto atau audio satu per satu (jangan kirim album sekaligus). Video referensi tidak tersedia.\n" +
        "• Maksimal 20 MB untuk setiap file yang dikirim lewat Telegram.\n" +
        "• Setelah mengirim file, tunggu pesan 'Referensi berhasil diunggah' sebelum mengirim file berikutnya.\n" +
        "• Jangan tekan Selesai selama masih ada file yang sedang diunggah.\n" +
        "• Jika upload gagal, kompres file lalu kirim ulang. Jangan spam tombol atau mengirim file berkali-kali.\n\n" +
        "Jika semua file sudah terkonfirmasi, tekan Selesai referensi & lanjut. Referensi boleh dilewati jika tidak dibutuhkan.",
        { inline_keyboard: [[{ text: "Selesai referensi & lanjut", callback_data: "refs_done" }], [{ text: "Lewati referensi", callback_data: "refs_done" }], [{ text: "Batalkan", callback_data: "cancel_flow" }]] }
      );
    } else {
      await saveFlow(telegramId, chatId, { ...flow, step: "prompt", ratio, refs: {} });
      await say(chatId, "✍️ TULIS PROMPT VIDEO\n\nKirim deskripsi video. Maksimal " + Number(flow.prompt_max || 7000).toLocaleString("id-ID") + " karakter. Jika panjang, kirim sebagai file .txt.");
    }
    return;
  }
  throw new Error("Tombol generator tidak dikenali. Ketik /video untuk membuka ulang katalog.");
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  if (url.searchParams.get("setup") === "1") {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret) return NextResponse.json({ ok: false, message: "Konfigurasi webhook belum tersedia." }, { status: 503 });
    try {
      const result = await telegram("setWebhook", {
        url: "https://kazamaai.my.id/api/telegram/webhook",
        secret_token: secret
      });
      return NextResponse.json({ ok: true, webhook: Boolean(result?.result), message: "Webhook KAZAMA berhasil dipasang." });
    } catch {
      console.error("[KAZAMA TELEGRAM] webhook setup failed");
      return NextResponse.json({ ok: false, message: "Webhook belum berhasil dipasang." }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true, service: "KAZAMA Telegram Video Generator" });
}

export async function POST(req: NextRequest) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  const supplied = req.headers.get("x-telegram-bot-api-secret-token");
  if (!expected || supplied !== expected) {
    console.error("[KAZAMA TELEGRAM] webhook rejected: secret missing or mismatched");
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let chatId = 0;
  let telegramId = 0;
  try {
    const update = await req.json();
    // Use the canonical public domain for internal KAZAMA API requests.
    const origin = "https://kazamaai.my.id";

    if (update.callback_query) {
      const callback = update.callback_query;
      await telegram("answerCallbackQuery", { callback_query_id: callback.id });
      chatId = Number(callback.message?.chat?.id || 0);
      const telegramId = Number(callback.from?.id || 0);
      if (!chatId || !telegramId) return NextResponse.json({ ok: true });
      const callbackMessageId = Number(callback.message?.message_id || 0);
      const action = String(callback.data || "");
      if (/^(pb_restart|pb_refs_done|pb_remove_last|pb_back|pb_mode:|pb_ratio:|pb_skip_videos|pb_scale:|pb_fps:|pb_duration:|pb_edit_prompt|pb_prompt_text|pb_prompt_file|pb_check_balance|pb_confirm|pb_retry|pb_refs_list)/.test(action)) { const current = await readFlow(telegramId); if (!current || current.provider !== "posbot") { await sayVideoGenerator(chatId, "Sesi berakhir. Mulai lagi untuk membuat video.", { inline_keyboard: [[{ text: "Mulai Lagi", callback_data: "open_video" }]] }); return NextResponse.json({ ok: true }); } }
      const isGroupChat = ["group", "supergroup"].includes(String(callback.message?.chat?.type || ""));
      if (isGroupChat && !(await isTelegramAdmin(telegramId))) {
        // Ignore every group button tap from non-admins, including stale menus and topic buttons.
        // The callback was already acknowledged above; do not send a group message.
        return NextResponse.json({ ok: true });
      } else if (action !== "check_group" && !(await isRequiredGroupMember(telegramId))) {
        try { await telegram("deleteMessage", { chat_id: chatId, message_id: callbackMessageId }); } catch {}
        await showJoinRequired(chatId);
      } else {
        // Keep the tapped button alive until the callback has progressed far enough
        // to send its replacement message. say() removes it only when a reply is ready.
        await callbackMessageContext.run({ messageId: callbackMessageId }, () => handleCallback(chatId, telegramId, origin, action, callback.from || {}));
      }
      console.info("[KAZAMA TELEGRAM] callback processed", { action: String(callback.data || "") });
      return NextResponse.json({ ok: true });
    }

    const message = update.message;
    chatId = Number(message?.chat?.id || 0);
    telegramId = Number(message?.from?.id || 0);
    if (!chatId || !telegramId) return NextResponse.json({ ok: true });
    const text = String(message.text || message.caption || "").trim();

    const isGroupChat = ["group", "supergroup"].includes(String(message?.chat?.type || ""));
    // Keep Telegram's native "member joined" service notification visible in General.
    // Only skip bot command/account handling for this service update so it cannot emit
    // the unrelated "Akun Telegram belum siap" warning into the group.
    if (isGroupChat && Array.isArray(message.new_chat_members) && message.new_chat_members.length > 0) {
      return NextResponse.json({ ok: true });
    }
    if (isGroupChat && /^\/(start|menu)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      // Keep /start and /menu out of group chats entirely; use the bot in a private chat.
      return NextResponse.json({ ok: true });
    }
    if (isGroupChat && (text === "/bindmonitoring" || text.startsWith("/bindmonitoring@KazamaAIBot"))) {
      const db = dbAdmin();
      const threadId = Number(message.message_thread_id || 0);
      const isAnonymousGroupAdmin =
        Number(message.sender_chat?.id || 0) === chatId && telegramId === 1087968824;
      const member = isAnonymousGroupAdmin
        ? null
        : await telegram("getChatMember", { chat_id: chatId, user_id: telegramId });
      const memberStatus = isAnonymousGroupAdmin ? "anonymous_admin" : String(member?.result?.status || "");
      const reply = async (replyText: string) => telegram("sendMessage", {
        chat_id: chatId, ...(threadId ? { message_thread_id: threadId } : {}), text: replyText
      });
      if (message.chat?.username) {
        await reply("⚠️ Grup monitoring harus privat. Hapus username publik grup atau buat grup privat khusus admin, lalu kirim /bindmonitoring lagi.");
        return NextResponse.json({ ok: true });
      }
      if (!(await isTelegramAdmin(telegramId))) {
        await reply("⚠️ Hanya akun admin KAZAMA AI yang boleh menghubungkan grup monitoring.");
        return NextResponse.json({ ok: true });
      }
      if (!["creator", "administrator", "anonymous_admin"].includes(memberStatus)) {
        await reply("⚠️ Hanya admin grup yang boleh menghubungkan grup monitoring.");
        return NextResponse.json({ ok: true });
      }
      try {
        const me = await telegram("getMe", {});
        const botId = Number(me?.result?.id || 0);
        const botMember = botId ? await telegram("getChatMember", { chat_id: chatId, user_id: botId }) : null;
        if (!["creator", "administrator"].includes(String(botMember?.result?.status || ""))) {
          await reply("⚠️ Jadikan @KazamaAIBot sebagai admin grup agar laporan monitoring bisa dikirim.");
          return NextResponse.json({ ok: true });
        }
        const test = await telegram("sendMessage", {
          chat_id: chatId, ...(threadId ? { message_thread_id: threadId } : {}),
          text: "🔐 KAZAMA AI · Uji koneksi monitoring admin berhasil. Log generator akan dikirim ke grup ini."
        });
        if (!test?.ok) throw new Error("Pesan uji Telegram gagal.");
      } catch (error) {
        await reply("⚠️ Bot belum dapat mengirim pesan ke grup ini. Pastikan bot menjadi admin dan memiliki izin mengirim pesan.");
        return NextResponse.json({ ok: true });
      }
      const { error } = await db.from("telegram_bot_config").update({
        monitoring_group_chat_id: chatId,
        monitoring_group_title: String(message.chat.title || "KAZAMA ADMIN MONITORING"),
        monitoring_group_thread_id: threadId || null,
        // Activity Center is configured independently with /bindactivity.
        // Do not overwrite the public customer-facing activity destination here.
        updated_at: new Date().toISOString()
      }).eq("id", 1);
      if (error) throw error;
      await reply("✅ Grup monitoring admin berhasil dihubungkan. Tujuan Activity Center pelanggan tetap terpisah dan tidak diubah.");
      console.info("[KAZAMA TELEGRAM] admin monitoring group bound", { chatId, threadId });
      return NextResponse.json({ ok: true });
    }

    if (isGroupChat && (text === "/bindactivity" || text.startsWith("/bindactivity@KazamaAIBot"))) {
      const db = dbAdmin();
      const threadId = Number(message.message_thread_id || 0);
      // Telegram sends messages from anonymous group admins as GroupAnonymousBot,
      // with sender_chat set to the supergroup itself rather than the human admin ID.
      const isAnonymousGroupAdmin =
        Number(message.sender_chat?.id || 0) === chatId &&
        telegramId === 1087968824;
      const member = isAnonymousGroupAdmin
        ? null
        : await telegram("getChatMember", { chat_id: chatId, user_id: telegramId });
      const memberStatus = isAnonymousGroupAdmin ? "anonymous_admin" : String(member?.result?.status || "");
      const reply = async (replyText: string) => {
        await telegram("sendMessage", {
          chat_id: chatId,
          ...(threadId ? { message_thread_id: threadId } : {}),
          text: replyText,
        });
      };

      if (!["creator", "administrator", "anonymous_admin"].includes(memberStatus)) {
        console.warn("[KAZAMA TELEGRAM] bindactivity rejected", {
          chatId, telegramId, memberStatus,
          senderChatId: Number(message.sender_chat?.id || 0),
          anonymousSender: telegramId === 1087968824
        });
        await reply("⚠️ Telegram belum mengenali akun pengirim sebagai admin. Pastikan bot @KazamaAIBot menjadi admin grup dan akunmu mengirim pesan dengan identitas pribadi, bukan sebagai channel lain.");
        return NextResponse.json({ ok: true });
      }
      if (!threadId) {
        await reply("⚠️ Perintah diterima, tetapi kamu mengirimnya di General. Buka topik 📋 KAZAMA AI | ACTIVITY CENTER, lalu kirim /bindactivity@KazamaAIBot di dalam topik tersebut.");
        return NextResponse.json({ ok: true });
      }

      const { error } = await db.from("telegram_bot_config")
        .update({
          activity_group_chat_id: chatId,
          activity_group_title: String(message.chat.title || "KAZAMA AI INFO"),
          activity_group_thread_id: threadId,
          updated_at: new Date().toISOString(),
        }).eq("id", 1);
      if (error) throw error;
      await reply("✅ Berhasil! Topik 📋 KAZAMA AI | ACTIVITY CENTER sudah terhubung. Laporan aktivitas KAZAMA akan dikirim ke topik ini.");
      console.info("[KAZAMA TELEGRAM] activity topic bound", { chatId, threadId });
      return NextResponse.json({ ok: true });
    }

    if (isGroupChat) {
      // KAZAMA AI INFO is not a generator chat: ignore ordinary messages and all
      // commands other than the explicit group-binding commands handled above.
      // This prevents the private generator fallback prompt from replying in the group.
      return NextResponse.json({ ok: true });
    }

    if (/^\/(start|menu)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await deleteTrackedMenu(chatId);
      const startPayload = text.replace(/^\/start(?:@KazamaAIBot)?/i, "").trim();
      const startReferral = startPayload.startsWith("ref_") ? startPayload.slice(4).toUpperCase() : undefined;
      await Promise.all([ensureTelegramAccount(telegramId, message.from || {}, chatId, startReferral), saveFlow(telegramId, chatId, null)]);
      await setCommands();
      if (await isRequiredGroupMember(telegramId)) await showMenu(chatId, telegramId, message.from || {});
      else await showJoinRequired(chatId);
      console.info("[KAZAMA TELEGRAM] /start menu ready");
      return NextResponse.json({ ok: true });
    }
    await ensureTelegramAccount(telegramId, message.from || {}, chatId);
    if (!(await isRequiredGroupMember(telegramId))) {
      await deleteTrackedMenu(chatId);
      await showJoinRequired(chatId);
      return NextResponse.json({ ok: true });
    }
    if (/^\/link(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) { await say(chatId, "Fitur tautan website tidak tersedia. Gunakan akun Telegram KAZAMA secara langsung."); return NextResponse.json({ ok: true }); }

    if (/^\/(?:videoai|universe|video)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showVideoModels(chatId, telegramId, origin);
    } else if (/^\/cancel(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await saveFlow(telegramId, chatId, null);
      await say(chatId, "Proses dibatalkan. Ketik /video untuk memilih model lagi.");
    } else if (/^\/(?:saldo|credits|pricing)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showCredits(chatId, telegramId);
    } else if (/^\/account(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showAccount(chatId, telegramId, message.from || {});
    } else if (/^\/affiliate_withdraw(?:@KazamaAIBot)?\s+/i.test(text)) {
      const raw = text.replace(/^\/affiliate_withdraw(?:@KazamaAIBot)?\s+/i, "").trim();
      const parts = raw.split("|").map((x: string) => x.trim());
      const [amount, method, accountName, accountNumber, bankName] = parts;
      const response = await fetch(origin + "/api/affiliate", { method: "POST", headers: { "Content-Type": "application/json", "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""), "x-kazama-telegram-user-id": String(telegramId) }, body: JSON.stringify({ action: "withdraw", amountIdr: Number(amount), method, accountName, accountNumber, bankName }), cache: "no-store", signal: AbortSignal.timeout(15000) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Pengajuan penarikan gagal.");
      await say(chatId, "✅ Pengajuan penarikan Affiliate Telegram berhasil dikirim. Status: MENUNGGU KONFIRMASI ADMIN. Belum ada uang yang dikirim; admin akan memeriksa dan menyetujui atau menolak pengajuan.");
    } else if (/^\/affiliate(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showAffiliate(chatId, telegramId, origin);
    } else if (/^\/support(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showHelp(chatId);
    } else if (/^\/admin(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showAdminPanel(chatId, telegramId, origin);
    } else if (/^\/help(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await say(chatId,
        "KAZAMA AI · VIDEO GENERATOR\n\n/video — buka 10 model Video Generator KAZAMA dan generate langsung dari Telegram\n/saldo — saldo dan isi saldo Rupiah\n/account — informasi akun\n/support — Pusat Bantuan\n/cancel — batalkan proses\n\nUpload foto/video referensi, masukkan prompt, periksa harga, lalu konfirmasi generate. Saldo dan riwayat menggunakan akun Telegram KAZAMA kamu."
      );
    } else if (text && !text.startsWith("/") && !(message.photo?.length || message.video || message.video_note || message.animation || message.audio || message.voice || message.document)) {
      const flow = await readFlow(telegramId);
      if (flow?.provider === "support" && flow.step === "support_subject") {
        if (text.length < 3 || text.length > 120) { await say(chatId, "Judul harus 3–120 karakter. Kirim ulang judul laporan."); return NextResponse.json({ ok: true }); }
        await saveFlow(telegramId, chatId, { ...flow, step: "support_message", subject: text });
        await say(chatId, "Silakan jelaskan masalahnya secara lengkap (10–3.000 karakter). Jangan kirim password atau API key.");
      } else if (flow?.provider === "support" && flow.step === "support_message") {
        if (text.length < 10 || text.length > 3000) { await say(chatId, "Penjelasan harus 10–3.000 karakter. Kirim ulang detail masalah."); return NextResponse.json({ ok: true }); }
        const userId = await telegramUserId(telegramId);
        const db = dbAdmin();
        const { data: profile, error: profileError } = await db.from("profiles").select("email").eq("id", userId).single();
        if (profileError) throw profileError;
        const { data: ticket, error } = await db.from("support_tickets").insert({
          user_id: userId, email: profile.email || "Akun Telegram", category: flow.category,
          subject: flow.subject, message: text
        }).select("id,subject").single();
        if (error) throw error;
        await saveFlow(telegramId, chatId, null);
        await say(chatId, "✅ LAPORAN TERKIRIM\n\nNomor laporan: " + String(ticket.id) + "\nJudul: " + String(ticket.subject) + "\n\nTim admin akan meninjau laporanmu. Simpan nomor laporan ini untuk tindak lanjut.",
          { inline_keyboard: [[{ text: "🆘 Pusat Bantuan", callback_data: "menu_support" }], [{ text: "↩️ MENU UTAMA", callback_data: "open_menu" }]] });
      } else {
        await processText(chatId, telegramId, origin, text);
      }
    } else if (message.document && /\.txt$/i.test(String(message.document.file_name || ""))) {
      await handlePromptTextFile(chatId, telegramId, origin, message);
    } else if (message.photo?.length || message.video || message.video_note || message.animation || message.audio || message.voice || message.document) {
      const activeMediaFlow=await readFlow(telegramId);
      const handled = activeMediaFlow?.provider==="posbot" || activeMediaFlow?.provider==="posbot_expired"
        ? await serializePosbotMedia(telegramId,()=>handleMediaMessage(chatId,telegramId,origin,message))
        : await handleMediaMessage(chatId, telegramId, origin, message);
      if (!handled) await say(chatId, "Belum ada sesi referensi yang aktif. Ketik /video untuk mulai memilih model.");
    } else if (text && !text.startsWith("/")) {
      await processText(chatId, telegramId, origin, text);
    } else {
      await say(chatId, "Gunakan /video untuk membuka Video Generator KAZAMA AI.");
    }

    console.info("[KAZAMA TELEGRAM] message processed", { command: text.startsWith("/") ? text.split(/\s/)[0] : "content" });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Permintaan belum dapat diproses.";
    console.error("[KAZAMA TELEGRAM] request failed:", detail);
    if (chatId) {
      try {
        const activeFlow = telegramId ? await readFlow(telegramId).catch(() => null) : null;
        const mappedMessage = customerSafeTelegramError(detail);
        const safeMessage = activeFlow?.provider === "posbot" || (activeFlow?.provider !== "universeai" && /posbot/i.test(mappedMessage))
          ? "Permintaan video belum berhasil diproses. Periksa prompt dan referensi, lalu coba lagi. Jika masih gagal, hubungi admin KAZAMA AI."
          : mappedMessage;
        await say(chatId, "⚠️ " + safeMessage);
      } catch {}
    }
    return NextResponse.json({ ok: true });
  }
}