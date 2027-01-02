import { after, NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { createClient } from "@supabase/supabase-js";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS, getCreatorModel } from "@/lib/creator-catalog";
import { getVideoInputSteps, getVideoStepIndex, getPreviousVideoStep, isVideoSessionExpired } from "@/lib/telegram-video-generator";
import { createSmlVideoShareToken } from "@/lib/sml-video-share-token";
import { createVideoShareToken } from "@/lib/video-share-token";
import { storeSylnInput } from "@/lib/video-result-storage";
import { issueUniverseUploadToken } from "@/lib/universeai-upload-token";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "syd1";

type Flow = Record<string, any>;
function customerSafeTelegramError(value:any){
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

function updateTelegramUploadProgress(chatId:number,messageId:number,percent:number,kind:string,status="Mengunggah file..."){
 const safe=Math.max(0,Math.min(100,Math.round(percent)));
 const text="⏳ FILE SEDANG DIUNGGAH\n\nJenis file: "+kind+"\nProgres: "+safe+"%\n"+telegramProgressBar(safe)+"\n\n"+status;
 void telegram("editMessageText",{chat_id:chatId,message_id:messageId,text}).catch(()=>{});
}
function telegramProgressBar(percent:number|null,width=10){if(percent===null)return "░".repeat(width);const filled=Math.max(0,Math.min(width,Math.round(percent/100*width)));return "▓".repeat(filled)+"░".repeat(width-filled);}
function telegramProgressLine(status:string,progress:number|null){const state=String(status||"processing").toLowerCase();const pct=progress===null&&["queued","pending","submitted"].includes(state)?0:progress;return pct===null?"Progres: "+telegramProgressBar(null)+"\nPersentase asli belum tersedia; tahap: "+state:pct+"%\n"+telegramProgressBar(pct);}
function normalizeTelegramText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return value.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\\r/g, "\n");
}

async function telegram(method: string, payload: Record<string, unknown>) {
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

async function telegramPhoto(chatId: number, photoBytes: ArrayBuffer, caption: string, replyMarkup: unknown) {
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

async function sendUniverseAiVideo(chatId:number, videoUrl:string, caption:string, internalHeaders?:Record<string,string>) {
  const parsed = new URL(videoUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Hasil video tidak dapat diambil.");
  if (parsed.protocol === "http:" && !["localhost","127.0.0.1"].includes(parsed.hostname)) throw new Error("Hasil video tidak dapat diambil.");
  let media: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      media = await fetch(parsed.toString(), { headers: internalHeaders, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(180000) });
      if (media.status >= 500 || media.status === 429 || media.status === 404) {
        await media.body?.cancel().catch(() => undefined);
        if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1))); continue; }
      }
      break;
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1)));
    }
  }
  if (!media) throw new Error("Video belum dapat diambil dari KAZAMA.");
  if (!media.ok || !media.body || media.status >= 300) throw new Error("Video selesai dibuat, tetapi file belum dapat diambil untuk dikirim.");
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
async function sendSmlTelegramVideo(chatId:number, videoUrl:string, caption:string, internalHeaders?:Record<string,string>) {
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
const callbackMessageContext = new AsyncLocalStorage<CallbackMessageContext>();

async function rememberMenuMessage(chatId: number, messageId: number) {
  try {
    const { error } = await dbAdmin().from("telegram_menu_messages").upsert({ chat_id: chatId, message_id: messageId, updated_at: new Date().toISOString() }, { onConflict: "chat_id" });
    if (error) console.error("[KAZAMA TELEGRAM] menu tracking failed.");
  } catch (error) { console.error("[KAZAMA TELEGRAM] menu tracking unavailable.", { errorName: error instanceof Error ? error.name : "UnknownError" }); }
}
async function deleteTrackedMenu(chatId: number) {
  try {
    const db = dbAdmin();
    const { data } = await db.from("telegram_menu_messages").select("message_id").eq("chat_id", chatId).maybeSingle();
    if (data?.message_id) { try { await telegram("deleteMessage", { chat_id: chatId, message_id: Number(data.message_id) }); } catch (error) { console.warn("[KAZAMA TELEGRAM] old menu cleanup deferred."); } }
    await db.from("telegram_menu_messages").delete().eq("chat_id", chatId);
  } catch (error) { console.error("[KAZAMA TELEGRAM] old menu cleanup failed.", { errorName: error instanceof Error ? error.name : "UnknownError" }); }
}
let requiredGroupConfigCache: { data: any; expiresAt: number } | null = null;
async function requiredGroupConfig() {
  if (requiredGroupConfigCache && Date.now() < requiredGroupConfigCache.expiresAt) return requiredGroupConfigCache.data;
  const { data, error } = await dbAdmin().from("telegram_bot_config").select("required_group_chat_id,required_group_title,required_group_invite_link").eq("id", 1).maybeSingle();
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
  } catch (error) { console.error("[KAZAMA TELEGRAM] group membership check failed.", { errorName: error instanceof Error ? error.name : "UnknownError" }); return false; }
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
      const danger = /^(cancel|delete|remove|affiliate_withdraw_cancel)/i.test(action) ||
        /BATAL|HAPUS|TUTUP|OFFLINE|TOLAK/i.test(label);
      const categoryMenu = action === "open_menu";
      const success = action === "check_group" ||
        /GENERATE SEKARANG|SAYA SETUJU|SELESAI/i.test(label);
      return { ...button, style: categoryMenu ? "primary" : danger ? "danger" : success ? "success" : "primary" };
    })
  );
  return { ...markup, inline_keyboard };
}

async function say(chatId: number, text: string, replyMarkup?: any) {
  replyMarkup = styleTelegramReplyMarkup(replyMarkup);
  const context = callbackMessageContext.getStore();
  let trackedMessageId = Number(context?.messageId || 0);

  // Reuse the current callback message first. Editing avoids the old
  // select -> delete -> send -> upsert round-trip on every menu tap.
  if (!trackedMessageId) {
    try {
      const { data } = await dbAdmin().from("telegram_menu_messages")
        .select("message_id").eq("chat_id", chatId).maybeSingle();
      trackedMessageId = Number(data?.message_id || 0);
    } catch (error) {
      console.warn("[KAZAMA TELEGRAM] menu lookup skipped.");
    }
  }

  if (trackedMessageId) {
    try {
      const edited = await telegram("editMessageText", {
        chat_id: chatId,
        message_id: trackedMessageId,
        text,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {})
      });
      if (context) context.messageId = trackedMessageId;
      return edited;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/message is not modified/i.test(message)) {
        if (context) context.messageId = trackedMessageId;
        return { ok: true, result: { message_id: trackedMessageId } };
      }
      // Media messages and old messages may not support text editing.
      // Send the replacement first, then clean up the old message.
      console.warn("[KAZAMA TELEGRAM] menu edit fallback used.");
    }
  }

  const result = await telegram("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
  const messageId = Number(result?.result?.message_id || 0);
  if (messageId) {
    await rememberMenuMessage(chatId, messageId);
    if (context) context.messageId = messageId;
    if (trackedMessageId && trackedMessageId !== messageId) {
      void telegram("deleteMessage", { chat_id: chatId, message_id: trackedMessageId }).catch(() => undefined);
    }
  }
  return result;
}

async function sayFresh(chatId: number, text: string, replyMarkup?: any) {
  const markup = styleTelegramReplyMarkup(replyMarkup);
  const result = await telegram("sendMessage", {
    chat_id: chatId,
    text,
    ...(markup ? { reply_markup: markup } : {})
  });
  const messageId = Number(result?.result?.message_id || 0);
  console.info("[KAZAMA TELEGRAM] fresh reply delivered", {
    messageIdReceived: messageId > 0,
    hasReplyMarkup: Boolean(markup)
  });
  if (messageId) await rememberMenuMessage(chatId, messageId);
  return result;
}

async function sayVideoGenerator(chatId:number, text:string, replyMarkup?:any) {
  const markup=styleTelegramReplyMarkup(replyMarkup);
  const flowButtons=Array.isArray(markup?.inline_keyboard)&&markup.inline_keyboard.flat().some((button:any)=>/^pb_(?!select:|start:|again:|offline$)/.test(String(button?.callback_data||"")));
  if(flowButtons){
    if(markup?.inline_keyboard&&!markup.inline_keyboard.flat().some((button:any)=>button?.callback_data==="pb_restart"))markup.inline_keyboard.push([{text:"Ulangi dari Awal",callback_data:"pb_restart"}]);
    // Avoid an extra database round trip for decorative step labels on every button tap.

  }
  const context=callbackMessageContext.getStore();
  let messageId=Number(context?.messageId||0);
  if(!messageId){
    const {data}=await dbAdmin().from("telegram_menu_messages").select("message_id").eq("chat_id",chatId).maybeSingle();
    messageId=Number(data?.message_id||0);
  }
  if(messageId){
    try{
      const result=await telegram("editMessageText",{chat_id:chatId,message_id:messageId,text,...(markup?{reply_markup:markup}:{})});
      const context=callbackMessageContext.getStore();if(context)context.messageId=messageId;
      return result;
    }catch(error){
      const message=error instanceof Error?error.message:"";
      if(/message is not modified/i.test(message))return {ok:true,result:{message_id:messageId}};
      console.warn("[KAZAMA TELEGRAM] generator menu edit fallback used.");
    }
  }
  const result=await telegram("sendMessage",{chat_id:chatId,text,...(markup?{reply_markup:markup}:{})});
  const newId=Number(result?.result?.message_id||0);
  if(newId)await rememberMenuMessage(chatId,newId);
  if(context&&newId)context.messageId=newId;
  return result;
}

async function removeTrackedGeneratorMessage(chatId:number) {
  try {
    const db = dbAdmin();
    const {data}=await db.from("telegram_menu_messages").select("message_id").eq("chat_id",chatId).maybeSingle();
    const messageId=Number(data?.message_id||0);
    if(messageId) await telegram("deleteMessage",{chat_id:chatId,message_id:messageId}).catch(()=>{});
    await db.from("telegram_menu_messages").delete().eq("chat_id",chatId);
  } catch {}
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
    console.error("[KAZAMA TELEGRAM] flow save failed.");
    throw new Error("Sesi generator gagal disimpan. Silakan mulai ulang dengan /video.");
  }
}

async function claimMonitorResume(telegramId: number, chatId: number, expectedJobId: string): Promise<boolean> {
  const db = dbAdmin();
  const { data, error } = await db.from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) throw error;
  const raw = String(data?.pending_action || "");
  if (!raw) return false;
  let flow: any;
  try { flow = JSON.parse(raw); } catch { return false; }
  if (!flow || !["posbot", "kupe_sml"].includes(String(flow.provider || "")) ||
      flow.step !== "generating" || String(flow.job_id || "") !== expectedJobId) return false;
  const lastResume = Number(flow.monitor_resume_at || 0);
  if (Date.now() - lastResume < 45000) return false;
  const claimed = { ...flow, monitor_resume_at: Date.now() };
  const { data: updated, error: updateError } = await db.from("telegram_video_sessions")
    .update({ pending_action: JSON.stringify(claimed), telegram_chat_id: chatId })
    .eq("telegram_user_id", telegramId).eq("pending_action", raw)
    .select("telegram_user_id").maybeSingle();
  if (updateError) throw updateError;
  return Boolean(updated);
}

async function claimPosbotGeneration(telegramId: number, chatId: number): Promise<any | null> {
  const db = dbAdmin();
  const { data, error } = await db.from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) {
    console.error("[KAZAMA GENERATOR] session claim read failed", { errorCode: String((error as any)?.code || "DB_ERROR") });
    throw error;
  }
  const raw = String(data?.pending_action || "");
  if (!raw) {
    console.warn("[KAZAMA GENERATOR] submit blocked: no pending session", { telegramId });
    return null;
  }
  let flow: any;
  try { flow = JSON.parse(raw); } catch {
    console.error("[KAZAMA GENERATOR] submit blocked: invalid session payload", { telegramId });
    return null;
  }
  if (!flow || flow.provider !== "posbot" || flow.step !== "confirm" || isVideoSessionExpired(flow)) {
    console.warn("[KAZAMA GENERATOR] submit blocked: session state mismatch", {
      telegramId, provider: String(flow?.provider || "none"), step: String(flow?.step || "none"),
      expired: Boolean(flow && isVideoSessionExpired(flow))
    });
    return null;
  }
  const claimed = { ...flow, step: "submitting", request_idempotency_key: String(flow.request_idempotency_key || crypto.randomUUID()), last_activity_at: Date.now() };
  const { data: updated, error: updateError } = await db.from("telegram_video_sessions")
    .update({ pending_action: JSON.stringify(claimed), telegram_chat_id: chatId })
    .eq("telegram_user_id", telegramId).eq("pending_action", raw)
    .select("telegram_user_id").maybeSingle();
  if (updateError) {
    console.error("[KAZAMA GENERATOR] session claim update failed", { errorCode: String((updateError as any)?.code || "DB_ERROR") });
    throw updateError;
  }
  if (!updated) {
    console.warn("[KAZAMA GENERATOR] submit blocked: session claim conflict", { telegramId });
    return null;
  }
  console.info("[KAZAMA GENERATOR] session claimed", {
    telegramId, modelId: String(claimed.model_id || ""), imageCount: Array.isArray(claimed.refs?.images) ? claimed.refs.images.length : 0,
    videoCount: Array.isArray(claimed.refs?.videos) ? claimed.refs.videos.length : 0, audioCount: Array.isArray(claimed.refs?.audios) ? claimed.refs.audios.length : 0
  });
  return claimed;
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
    if (parsed.provider === "universeai" || parsed.provider === "seedance") return { provider: "posbot_expired" };
    return parsed;
  } catch {
    return null;
  }
}

let telegramCommandsConfiguredUntil = 0;
let telegramCommandsSetupPromise: Promise<void> | null = null;
async function setCommands() {
  if (Date.now() < telegramCommandsConfiguredUntil) return;
  if (!telegramCommandsSetupPromise) {
    telegramCommandsSetupPromise = telegram("setMyCommands", {
      commands: [
        { command: "start", description: "Buka menu utama KAZAMA AI" }
      ]
    }).then(() => {
      telegramCommandsConfiguredUntil = Date.now() + 6 * 60 * 60 * 1000;
    }).finally(() => {
      telegramCommandsSetupPromise = null;
    });
  }
  await telegramCommandsSetupPromise;
}

async function telegramAccount(telegramId: number, includeLedger = false) {
  const userId = await telegramUserId(telegramId);
  const db = dbAdmin();
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("id,email,balance,created_at,is_admin").eq("id", userId).single();
  if (profileError) throw profileError;
  let ledger: any[] = [];
  if (includeLedger) {
    const { data, error } = await db.from("rupiah_ledger")
      .select("amount_idr,note,entry_type,created_at")
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(5);
    if (error) throw error;
    ledger = (data || []).map((item: any) => ({
      ...item,
      note: item.entry_type === "refund"
        ? "Pengembalian saldo"
        : item.entry_type === "topup"
          ? "Penambahan saldo"
          : item.entry_type === "admin_adjustment"
            ? "Penyesuaian saldo"
            : item.entry_type === "generation"
              ? "Penggunaan saldo"
              : "Mutasi saldo"
    }));
  }
  return { userId, profile, ledger, credits: Math.round(Number(profile.balance || 0)), isAdmin: profile.is_admin === true || (!!profile.email && !!process.env.KAZAMA_ADMIN_EMAIL && String(profile.email).toLowerCase() === process.env.KAZAMA_ADMIN_EMAIL.toLowerCase()) };
}

async function fetchAffiliateTelegram(telegramId: number, origin: string) {
  const response = await fetch(origin + "/api/affiliate", {
    headers: { "x-kazama-internal-secret": String(process.env.TELEGRAM_WEBHOOK_SECRET || ""), "x-kazama-telegram-user-id": String(telegramId) },
    cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || "Affiliate Telegram belum dapat dimuat.");
  return data;
}
async function showAffiliate(chatId: number, telegramId: number, origin: string) {
  const data = await fetchAffiliateTelegram(telegramId, origin);
  const money = (n: number) => "Rp" + Number(n || 0).toLocaleString("id-ID");
  const recent = (data.withdrawals || []).slice(0, 5).map((item: any) =>
    "• " + money(item.amount_idr) + " · " + String(item.payout_method || "").toUpperCase() + " · " + String(item.status || "pending").toUpperCase()
  ).join("\n");
  await say(chatId,
    "🎁 AFFILIATE PERMANEN KAZAMA AI\n\n" +
    "🔥 AJAK SEKALI, KOMISI TERUS MENGALIR!\n" +
    "Dapatkan komisi 10% dari setiap top-up referral kamu yang berhasil. Referral terikat permanen selama program aktif.\n\n" +
    "━━━━━━━━━━━━━━━━━━━━\n" +
    "👥 Total Referral: " + Number(data.stats.friends || 0).toLocaleString("id-ID") + "\n" +
    "💰 Saldo Komisi: " + money(data.account.balance_idr) + "\n" +
    "📈 Total Komisi Didapat: " + money(data.stats.earned_idr) + "\n" +
    "💸 Total Dicairkan: " + money((data.withdrawals || []).filter((x:any)=>x.status==="paid").reduce((n:number,x:any)=>n+Number(x.amount_idr||0),0)) + "\n\n" +
    "🔗 LINK REFERRAL KAMU\n" + data.account.link + "\n\n" +
    "♾️ Setiap referral yang terdaftar melalui link ini tetap terhubung dengan akunmu. Komisi otomatis masuk setelah top-up berhasil diverifikasi.\n\n" +
    "💵 Pencairan minimal Rp50.000 dan diproses setelah pemeriksaan Admin.\n\n" +
    "RIWAYAT PENCAIRAN TERBARU\n" + (recent || "Belum ada pengajuan pencairan."),
    { inline_keyboard: [
      [{ text: "📋 TAMPILKAN LINK REFERRAL", callback_data: "affiliate_show_link" }],
      [{ text: "👥 DAFTAR REFERRAL", callback_data: "affiliate_show_referrals" }],
      [{ text: "📊 RIWAYAT KOMISI", callback_data: "affiliate_show_commissions" }],
      [{ text: "💸 INFORMASI PENCAIRAN", callback_data: "affiliate_show_withdraw_info" }],
      [{ text: "📞 HUBUNGI ADMIN", url: "https://t.me/Renovt" }],
      [{ text: "⬅️ MENU UTAMA", callback_data: "open_menu" }]
    ] }
  );

}
async function showAffiliateSection(chatId: number, telegramId: number, origin: string, section: string) {
  const data = await fetchAffiliateTelegram(telegramId, origin);
  const money = (n: number) => "Rp" + Number(n || 0).toLocaleString("id-ID");
  let title = "🎁 AFFILIATE KAZAMA AI";
  let body = "";
  if (section === "link") {
    body = "🔗 LINK REFERRAL KAMU\n\n" + data.account.link + "\n\nKode referral: " + data.account.referral_code + "\n\nBagikan link ini. Teman yang mendaftar melalui link tersebut akan terhubung permanen dengan akunmu.";
  } else if (section === "referrals") {
    title = "👥 DAFTAR REFERRAL";
    body = (data.referrals || []).length ? data.referrals.slice(0, 50).map((x:any,i:number)=>(i+1)+". Referral terdaftar\n   Status: "+String(x.status||"").toUpperCase()+" · Komisi: "+money(x.commission_idr)+"\n   Bergabung: "+new Date(x.created_at).toLocaleString("id-ID")).join("\n\n") : "Belum ada referral yang terdaftar.";
  } else if (section === "commissions") {
    title = "📊 RIWAYAT KOMISI";
    body = (data.commissions || []).length ? data.commissions.slice(0, 50).map((x:any)=>"• +"+money(x.amount_idr)+" dari top-up "+money(x.topup_amount_idr)+"\n  "+Number(x.commission_rate_percent||10)+"% · "+new Date(x.created_at).toLocaleString("id-ID")).join("\n\n") : "Belum ada komisi yang tercatat.";
  } else {
    title = "💸 INFORMASI PENCAIRAN";
    body = "Minimal pencairan: Rp50.000\nMetode: DANA atau transfer bank\n\nAjukan melalui tombol Tarik di bawah. Saldo akan ditahan saat pengajuan menunggu atau disetujui. Admin akan memeriksa pengajuan dan menandai pembayaran setelah transfer benar-benar dilakukan.\n\nRIWAYAT\n" + ((data.withdrawals||[]).slice(0,10).map((x:any)=>"• "+money(x.amount_idr)+" · "+String(x.status).toUpperCase()+" · "+new Date(x.requested_at).toLocaleString("id-ID")).join("\n") || "Belum ada pengajuan.");
  }
  await say(chatId, title+"\n\n"+body, {inline_keyboard:[
    ...(section==="link"?[[{text:"📋 SALIN / TAMPILKAN LAGI",callback_data:"affiliate_show_link"}]]:[]),
    [{text:"💸 AJUKAN PENCAIRAN",callback_data:"affiliate_withdraw_start"}],
    [{text:"↩️ KEMBALI AFFILIATE",callback_data:"menu_affiliate"}]
  ]});
}
async function showCredits(chatId: number, telegramId: number) {
  const account = await telegramAccount(telegramId);
  const packages = [
    ["STARTER", 10000, 10570], ["PRO", 25000, 25760], ["PLUS", 50000, 50370],
    ["CREATOR · PALING LARIS", 100000, 100250], ["STUDIO", 200000, 200200],
    ["BUSINESS", 500000, 500150], ["ULTIMATE", 1000000, 1000100]
  ];
  const rows: any[] = [];
  for (let i = 0; i < packages.length; i += 2) {
    rows.push(packages.slice(i, i + 2).map(([name, credits], offset) => ({ text: String(name).replace(" · PALING LARIS", "") + " · Rp" + Number(credits).toLocaleString("id-ID"), callback_data: "topup_pkg:" + (i + offset) })));
  }
  const pendingGenerator = await readFlow(telegramId);
  if (pendingGenerator?.provider === "posbot" && pendingGenerator.step === "confirm") rows.push([{ text: "↩️ Lanjutkan Buat Video", callback_data: "pb_check_balance" }]);
  rows.push([{ text: "🆘 Bantuan Pembayaran", callback_data: "support_category:payment_issue" }, { text: "↩️ Menu Utama", callback_data: "open_menu" }]);
  await say(chatId,
    "💳 SALDO & ISI ULANG\n\nSaldo tersedia: Rp" + account.credits.toLocaleString("id-ID") + "\n\nPAKET ISI SALDO KAZAMA AI\n" +
    packages.map(([name, credits]) => "• " + name + ": Rp" + Number(credits).toLocaleString("id-ID")).join("\n") +
    "\n\nNominal pembayaran akhir ditampilkan setelah kamu memilih paket dan QRIS dibuat.",
    { inline_keyboard: rows }
  );
}

async function showAccount(chatId: number, telegramId: number, from: any = {}) {
  const account = await telegramAccount(telegramId, true);
  const telegramName = [String(from?.first_name || ""), String(from?.last_name || "")].filter(Boolean).join(" ").trim();
  const telegramUsername = String(from?.username || "").trim();
  const history = account.ledger.length ? account.ledger.map((item: any) => {
    const amount = Number(item.amount_idr || 0);
    return "• " + String(item.note || item.entry_type || "Transaksi") + ": " + (amount > 0 ? "+Rp" : amount < 0 ? "−Rp" : "Rp") + Math.abs(amount).toLocaleString("id-ID");
  }).join("\n") : "Belum ada transaksi Rupiah.";
  await say(chatId,
    "👤 AKUN SAYA · KAZAMA AI\n\nJenis akun: " + (account.isAdmin ? "ADMIN" : "USER") +
    "\nNama Telegram: " + (telegramName || (telegramUsername ? "@" + telegramUsername : "Tidak tersedia")) +
    "\nUsername Telegram: " + (telegramUsername ? "@" + telegramUsername : "Belum memasang username") +
    "\nTelegram ID: " + telegramId +
    "\nMetode pendaftaran: Telegram" +
    "\nSaldo tersedia: Rp" + account.credits.toLocaleString("id-ID") +
    "\nDibuat: " + new Date(account.profile.created_at).toLocaleDateString("id-ID") +
    "\n\nRIWAYAT SALDO RUPIAH TERBARU\n" + history,
    { inline_keyboard: [
      [{ text: "💰 Refresh Saldo", callback_data: "menu_credits" }, { text: "↩️ Menu Utama", callback_data: "open_menu" }]
    ] }
  );
}

async function showHelp(chatId: number) {
  await say(chatId,
    "🆘 PUSAT BANTUAN KAZAMA AI\n\nPilih kategori kendala untuk membuat laporan langsung ke tim admin.\n\n• Video gagal dibuat\n• Rupiah atau saldo bermasalah\n• Upload foto / video / audio\n• Akun Telegram\n• Pembayaran dan top up",
    { inline_keyboard: [
      [{ text: "🎬 Video Gagal", callback_data: "support_category:generation_failed" }, { text: "💳 Saldo", callback_data: "support_category:credit_issue" }],
      [{ text: "📎 Upload", callback_data: "support_category:upload_issue" }, { text: "👤 Akun", callback_data: "support_category:account_issue" }],
      [{ text: "💰 Pembayaran", callback_data: "support_category:payment_issue" }, { text: "Lainnya", callback_data: "support_category:other" }],
      [{ text: "↩️ Menu Utama", callback_data: "open_menu" }]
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
    "🛡️ PANEL ADMIN KAZAMA AI\n\nAkses admin terverifikasi.\nTotal akun: " + Number(users || 0).toLocaleString("id-ID") +
    "\nLaporan bantuan aktif: " + Number(tickets || 0).toLocaleString("id-ID") +
    "\nSaldo Rupiah pelanggan dikelola melalui sistem dompet KAZAMA.\n\nPilih pemeriksaan:",
    { inline_keyboard: [
      [{ text: "📨 Laporan Bantuan", callback_data: "admin_tickets" }, { text: "↩️ Menu Utama", callback_data: "open_menu" }]
    ] }
  );
}

async function showMenu(chatId: number, telegramId: number, from: any = {}, knownUserId?: string, separateMessage = false) {
  const userId = knownUserId || await telegramUserId(telegramId);
  const { data: profile, error } = await dbAdmin().from("profiles").select("email,balance,is_admin").eq("id", userId).single();
  if (error) throw error;
  const credits = Math.round(Number(profile.balance || 0));
  const isAdmin = profile.is_admin === true || (!!profile.email && !!process.env.KAZAMA_ADMIN_EMAIL &&
    String(profile.email).toLowerCase() === process.env.KAZAMA_ADMIN_EMAIL.toLowerCase());
  const displayName = [String(from?.first_name || ""), String(from?.last_name || "")].filter(Boolean).join(" ").trim()
    || (from?.username ? "@" + String(from.username) : "Pengguna Telegram");
  const rows: any[] = [
    [{ text: "🎬 Studio Video · Semua Model", callback_data: "open_video" }],
    [
      { text: "💰 Saldo", callback_data: "menu_credits" },
      { text: "➕ Isi Saldo", callback_data: "menu_credits" }
    ],
    [
      { text: "🆘 Bantuan", callback_data: "menu_support" },
      { text: "👤 Akun", callback_data: "menu_account" }
    ],
    [{ text: "🎁 Affiliate", callback_data: "menu_affiliate" }]
  ];
  if (isAdmin) rows.push([{ text: "🛡️ Admin Panel", callback_data: "menu_admin" }]);
  const menuText =
    "✦ KAZAMA AI ✦\n" +
    "STUDIO KREATIF\n\n" +
    "Halo, " + displayName + "! 👋\n" +
    "Tempat membuat video dari ide dan referensimu.\n\n" +
    "👤 PROFIL\n" +
    "Nama: " + displayName + "\n" +
    "ID: " + telegramId + "\n" +
    "Saldo tersedia: Rp" + credits.toLocaleString("id-ID") + "\n" +
    "Status: " + (isAdmin ? "🛡️ Admin" : "💎 Member") + "\n\n" +
    "Silakan pilih menu:";
  const menuMarkup = { inline_keyboard: rows };
  if (separateMessage) {
    // During an active render, keep the progress message and its monitor
    // controls intact. /start gets a separate menu message below it.
    await telegram("sendMessage", { chat_id: chatId, text: menuText, reply_markup: styleTelegramReplyMarkup(menuMarkup) });
  } else {
    await say(chatId, menuText, menuMarkup);
  }
}
function telegramVideoPublicName(name:string) {
 const value=String(name||"").trim();
 const normalized=value.toLowerCase().replace(/[^a-z0-9]/g,"");
 if(!value||normalized.includes("posbot")||normalized.includes("smlgen")||normalized.includes("manxia")||normalized.includes("openpix")||normalized.includes("mxb")||normalized.includes("kupe")||normalized.includes("universeai")||/(^|[^a-z0-9])sml([^a-z0-9]|$)/i.test(value)||/https?:\/\//i.test(value)) return "Video AI";
 return value.replace(/\s+(?:Rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+(?:,\d+)?$/i,"").trim()||"Video AI";
}
async function currentPosbotPrice(modelId:string,fallback:number):Promise<number>{
 try {const db=dbAdmin();const {data,error}=await db.from("model_price_settings").select("price_idr").eq("model_id",modelId).maybeSingle();if(error)return fallback;const value=Number(data?.price_idr);return data&&Number.isSafeInteger(value)&&value>=0?value:fallback;}catch{return fallback;}
}
async function currentDisplayName(modelId:string,fallback:string):Promise<string>{
 try{const db=dbAdmin();const {data,error}=await db.from("model_display_name_settings").select("display_name").eq("model_id",modelId).maybeSingle();const value=String(data?.display_name||"").trim();const candidate=!error&&value?value:fallback;const safe=telegramVideoPublicName(candidate);return safe==="Video AI"?telegramVideoPublicName(fallback):safe;}catch{return telegramVideoPublicName(fallback);}
}
function smlQualityLabel(value:string){return value;}
async function currentSmlPrice(modelId:string,quality:string,fallback:number):Promise<number>{
 try{const db=dbAdmin();const {data,error}=await db.from("model_price_settings").select("price_idr").eq("model_id","sml:"+modelId+":"+quality).maybeSingle();if(error)return fallback;const value=Number(data?.price_idr);return data&&Number.isSafeInteger(value)&&value>=0?value:fallback;}catch{return fallback;}
}
async function isModelVisible(modelId:string):Promise<boolean>{
 try{const db=dbAdmin();const {data,error}=await db.from("model_visibility_settings").select("is_enabled").eq("model_id",modelId).maybeSingle();return !error&&data?.is_enabled!==false;}catch{return false;}
}
const POSBOT_MODELS = POSBOT_MODEL_CATALOG.map((model) => ({
 id:model.id,name:telegramVideoPublicName(model.name),price:model.price_idr,cost:model.cost_idr,max:model.max_images,prompt:model.prompt_max,promptRequired:(model.required_inputs as readonly string[]).includes("prompt"),duration:model.duration,
 maxVideos:model.max_videos,maxAudio:model.max_audio,aspectRatios:[...((model as any).aspect_ratios||[])],requiredInputs:[...model.required_inputs],optionalInputs:[...model.optional_inputs],modes:[...model.modes],category:model.category
}));
type PosbotMenuData = { expiresAt: number; ready: boolean; data: any; disabledIds: Set<string>; displayNames: Map<string, string>; priceOverrides: Map<string, number> };
let posbotMenuDataCache: PosbotMenuData | null = null;
let posbotMenuRefreshPromise: Promise<PosbotMenuData> | null = null;
async function refreshPosbotMenuData(origin: string): Promise<PosbotMenuData> {
 if (posbotMenuRefreshPromise) return posbotMenuRefreshPromise;
 posbotMenuRefreshPromise = (async () => {
  const [modelResult, visibilityResult, namesResult, pricesResult] = await Promise.all([
   (async () => {
    try {
     const response = await fetch(origin + "/api/posbot/models", { cache: "no-store", signal: AbortSignal.timeout(8000) });
     const value = await response.json().catch(() => ({}));
     return response.ok && value?.ok && Array.isArray(value.models) ? value : null;
    } catch { return null; }
   })(),
   (async () => { try { const { data, error } = await dbAdmin().from("model_visibility_settings").select("model_id,is_enabled"); return { ok: !error, rows: data || [] }; } catch { return { ok: false, rows: [] }; } })(),
   (async () => { try { const { data, error } = await dbAdmin().from("model_display_name_settings").select("model_id,display_name"); return { ok: !error, rows: data || [] }; } catch { return { ok: false, rows: [] }; } })(),
   (async () => { try { const { data, error } = await dbAdmin().from("model_price_settings").select("model_id,price_idr"); return { ok: !error, rows: data || [] }; } catch { return { ok: false, rows: [] }; } })()
  ]);
  const ready = Boolean(modelResult && visibilityResult.ok);
  const next: PosbotMenuData = {
   expiresAt: Date.now() + 15_000,
   ready,
   data: modelResult || {},
   disabledIds: new Set(ready ? (visibilityResult.rows || []).filter((row:any) => row.is_enabled === false).map((row:any) => String(row.model_id)) : POSBOT_MODELS.map(model => model.id)),
   displayNames: new Map((namesResult.ok ? namesResult.rows : []).map((row:any) => [String(row.model_id), String(row.display_name)])),
   priceOverrides: new Map((pricesResult.ok ? pricesResult.rows : []).map((row:any) => [String(row.model_id), Number(row.price_idr)]))
  };
  posbotMenuDataCache = next;
  return next;
 })().finally(() => { posbotMenuRefreshPromise = null; });
 return posbotMenuRefreshPromise;
}
function warmPosbotMenuData(origin: string) {
 void refreshPosbotMenuData(origin).catch(error => {
  console.warn("[KAZAMA TELEGRAM] Studio Video warm-up skipped.", { errorName: error instanceof Error ? error.name : "UnknownError" });
 });
}
async function getPosbotMenuData(origin: string): Promise<PosbotMenuData> {
 const cached = posbotMenuDataCache;
 if (cached && Date.now() < cached.expiresAt) return cached;
 if (cached) {
  warmPosbotMenuData(origin);
  return cached;
 }
 return refreshPosbotMenuData(origin);
}
async function showPosbotModels(chatId:number, origin:string, category:string) {
 const menuStartedAt = Date.now();
 const menuData = await getPosbotMenuData(origin);
 if (!menuData.ready) {
  await sayVideoGenerator(chatId,"Pengaturan model sedang tidak dapat diverifikasi. Daftar model sementara ditutup agar pilihan yang dinonaktifkan tidak bisa digunakan. Silakan coba kembali sebentar lagi.",{inline_keyboard:[[{text:"↻ COBA LAGI",callback_data:"open_video"}],[{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]]});
  return;
 }
 const data = menuData.data;
 const disabledIds = menuData.disabledIds;
 const displayNames = menuData.displayNames;
 const priceOverrides = menuData.priceOverrides;
 const entries:any[] = [];
 for (const def of POSBOT_MODELS) {
  if (disabledIds.has(def.id)) continue;
  const item=(data.models||[]).find((x:any)=>String(x.id||x.model_key)===def.id);
  const currentPrice=Number(item?.price_idr??priceOverrides.get(def.id)??def.price);
  const rawName=String(displayNames.get(def.id)||def.name);
  const displayName=telegramVideoPublicName(rawName);
  const priceLabel=" · Rp"+Math.max(0,Math.round(currentPrice)).toLocaleString("id-ID");
  entries.push({price:currentPrice,sort:entries.length,label:"🎬 "+displayName+priceLabel,callback_data:"pb_select:"+def.id});
 }
 for (const model of CREATOR_MODELS) {
  if (disabledIds.has("sml:"+model.id)) continue;
  const qualities=model.qualities||Object.keys(model.retailPrice) as Array<"480p"|"720p"|"1080p">;
  const currentPrices=qualities.map(quality=>Number(priceOverrides.get("sml:"+model.id+":"+quality)??model.retailPrice[quality]??Number.MAX_SAFE_INTEGER));
  const startingPrice=Math.min(...currentPrices);
  const fallback=model.id==="seedance26_vip"?"Seedance 2.6":model.id==="seedance25_flash_vip"?"Seedance 2.5 Flash":model.label;
  const displayName=telegramVideoPublicName(String(displayNames.get("sml:"+model.id)||fallback));
  const priceLabel=" · Rp"+Math.max(0,Math.round(startingPrice)).toLocaleString("id-ID");
  entries.push({price:startingPrice,sort:entries.length,label:"🎬 "+displayName+priceLabel,callback_data:"kupe_select:"+model.id});
 }
 entries.sort((a,b)=>a.price-b.price||a.sort-b.sort);
 const rows:any[]=entries.map(entry=>[{text:String(entry.label).slice(0,64),callback_data:entry.callback_data}]);
 rows.push([{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]);
 const intro="KAZAMA AI · STUDIO VIDEO\n\nPilih model untuk memulai. Semua model tersedia dalam satu daftar generator.";
 await sayVideoGenerator(chatId,intro,{inline_keyboard:rows});
 console.info("[KAZAMA TELEGRAM] Studio Video menu ready", {
  elapsedMs: Date.now() - menuStartedAt,
  cacheFresh: Date.now() < menuData.expiresAt,
  modelCount: rows.length - 1
 });
}
async function promptPosbotReferences(chatId:number,flow:any) {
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
async function showPosbotPrompt(chatId:number,flow:any) {
 const rows:any[]=[];
 if(flow.model_id==="kling4_ref_720p_15s")rows.push([{text:"📋 Daftar Rujukan",callback_data:"pb_refs_list"}]);
 rows.push([{text:"💡 Contoh Prompt",callback_data:"pb_prompt_example"}]);
 rows.push([{text:"⬅️ Kembali",callback_data:"pb_back"},{text:"✖️ Batalkan",callback_data:"pb_cancel"}]);
 const warning=flow.model_id==="sd26_720p_30s"?"⚠️ Catatan: foto wajah orang asli bisa ditolak pemeriksaan keamanan.\n\n":"";
 const guidance=flow.model_id==="kling4_ref_720p_15s"?"Gunakan @Image1, @Image2, dan @Video1 untuk menunjuk file referensi.":flow.model_id==="wan3_ref_720p_30s"?"Gunakan @Image1 atau @Video1 untuk menunjuk referensi. Total durasi hasil dan video acuan maksimal 30 detik.":"Jelaskan subjek, gerakan, suasana, dan gerakan kamera yang diinginkan.";
 const max=Number(flow.prompt_max||0).toLocaleString("id-ID");
 await sayVideoGenerator(chatId,"✍️ TULIS PROMPT VIDEO\n\n"+warning+guidance+"\n\nKirim prompt sebagai pesan teks.\nBatas: "+max+" karakter.",{inline_keyboard:rows});
}
async function showPosbotModelCard(chatId:number,modelId:string) {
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
async function startPosbotFlow(chatId:number,telegramId:number,origin:string,modelId:string) {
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
async function uploadPosbotTelegramMedia(telegramId:number,fileId:string,kind:"image"|"video"|"audio",onProgress?:(percent:number,status:string)=>void) {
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
async function showPosbotConfirmation(chatId:number,telegramId:number,flow:any) {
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
async function sendPosbotGenerate(chatId:number,telegramId:number,origin:string,flow:any) {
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

async function checkPosbotStatus(chatId:number,telegramId:number,origin:string) {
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


async function uploadKupeTelegramMedia(telegramId:number,fileId:string,kind:"image"|"video"|"audio",onProgress?:(percent:number,status:string)=>void) {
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
async function showKupeModelCard(chatId:number,id:string){
 const m=getCreatorModel(id);if(!m)throw new Error("Model tidak ditemukan.");
 if(!(await isModelVisible("sml:"+id)))throw new Error("Model ini sedang tidak tersedia.");
 const fixedPromo=id==="seedance26_vip"||id==="seedance25_flash_vip";
 const prices=fixedPromo?[]:await Promise.all(Object.entries(m.retailPrice).map(async ([q,value])=>smlQualityLabel(q)+" Rp"+(await currentSmlPrice(id,q,Number(value))).toLocaleString("id-ID")));
 const priceText=fixedPromo?"Harga promo: Rp"+(await currentSmlPrice(id,m.defaultQuality,Number(m.retailPrice[m.defaultQuality]||0))).toLocaleString("id-ID"):"Pilihan kualitas dan harga:\n"+prices.join("\n");
 const displayName=await currentDisplayName("sml:"+id,m.label);
 await sayVideoGenerator(chatId,"KAZAMA AI · DETAIL MODEL\n\n"+displayName+"\n\n"+priceText+"\n\nDurasi: "+m.durations.join(", ")+" detik\nFoto maks.: "+m.maxImages+" · Video maks.: "+m.maxVideos+" · Audio maks.: "+m.maxAudios+"\n\nTekan Mulai untuk menyiapkan referensi dan prompt.",{inline_keyboard:[[{text:"▶ MULAI",callback_data:"kupe_start:"+id}],[{text:"← KEMBALI KE MODEL",callback_data:"open_video"}]]});
}
async function startKupeFlow(chatId:number,telegramId:number,id:string){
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
async function showKupeConfirmation(chatId:number,telegramId:number,flow:any) {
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

async function sendKupeTelegramGenerate(chatId:number,telegramId:number,origin:string,flow:any){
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
async function checkKupeTelegramJob(chatId:number,telegramId:number,origin:string){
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

async function showSmlVideoHistory(chatId:number,telegramId:number,origin:string){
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
async function showVideoModels(chatId: number, telegramId: number, origin: string) {
  await showPosbotModels(chatId, origin, "all");
}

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
async function telegramFile(fileId: string, expectedKind?: "image" | "video" | "audio", onProgress?: (percent:number,status:string)=>void) {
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

async function handlePromptTextFile(chatId: number, telegramId: number, origin: string, message: any) {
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
    options._kazama_telegram_chat_id = telegramId;
    const saved = await db.from("generation_jobs").update({ generation_options: options }).eq("id", lookup.data.id).eq("user_id", userId).select("id").maybeSingle();
    if (saved.error || !saved.data) throw saved.error || new Error("Progress message link was not saved.");
  } catch (error) { console.warn("[KAZAMA TELEGRAM] Progress message tracking failed.", { errorName: error instanceof Error ? error.name : "UnknownError" }); }
}

const posbotMediaQueues = new Map<number, Promise<unknown>>();
function serializePosbotMedia<T>(telegramId:number, task:()=>Promise<T>):Promise<T>{
 const previous=posbotMediaQueues.get(telegramId)||Promise.resolve();
 const current=previous.catch(()=>undefined).then(task);
 posbotMediaQueues.set(telegramId,current);
 return current.finally(()=>{if(posbotMediaQueues.get(telegramId)===current)posbotMediaQueues.delete(telegramId);});
}
type PosbotMediaAlbum = { messages:any[]; timer:ReturnType<typeof setTimeout>; promise:Promise<void>; resolve:()=>void };
const posbotMediaAlbums = new Map<string,PosbotMediaAlbum>();
function enqueuePosbotMediaAlbum(chatId:number,telegramId:number,origin:string,message:any):Promise<void>{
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


async function handleMediaMessage(chatId: number, telegramId: number, origin: string, message: any) {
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
    let lastProgressAt=0,lastProgressPercent=0;
    const onUploadProgress=(percent:number,status:string)=>{const now=Date.now();if(progressId&&(percent===88||percent===94||percent-lastProgressPercent>=3||now-lastProgressAt>=900)){lastProgressAt=now;lastProgressPercent=percent;updateTelegramUploadProgress(chatId,progressId,percent,kind.toUpperCase(),status);}};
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
    let lastProgressAt=0,lastProgressPercent=0;
    const onUploadProgress=(percent:number,status:string)=>{const now=Date.now();if(progressId&&(percent===88||percent===94||percent-lastProgressPercent>=3||now-lastProgressAt>=900)){lastProgressAt=now;lastProgressPercent=percent;updateTelegramUploadProgress(chatId,progressId,percent,label.toUpperCase(),status);}};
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
  if (action === "affiliate_show_link") { await showAffiliateSection(chatId, telegramId, origin, "link"); return; }
  if (action === "affiliate_show_referrals") { await showAffiliateSection(chatId, telegramId, origin, "referrals"); return; }
  if (action === "affiliate_show_commissions") { await showAffiliateSection(chatId, telegramId, origin, "commissions"); return; }
  if (action === "affiliate_show_withdraw_info") { await showAffiliateSection(chatId, telegramId, origin, "withdraw_info"); return; }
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
      ["STARTER", 10000, 10570], ["PRO", 25000, 25760], ["PLUS", 50000, 50370],
      ["CREATOR · PALING LARIS", 100000, 100250], ["STUDIO", 200000, 200200],
      ["BUSINESS", 500000, 500150], ["ULTIMATE", 1000000, 1000100]
    ];
    if (!Number.isInteger(index) || !packages[index]) throw new Error("Paket isi saldo tidak ditemukan. Silakan pilih ulang.");
    const [name, credits, price] = packages[index];
    const account = await telegramAccount(telegramId);
    const email = String(account.profile.email || "Akun Telegram " + telegramId);
    const message = "Halo Admin KAZAMA AI, saya ingin mengisi saldo KAZAMA sebesar Rp" + Number(price).toLocaleString("id-ID") + ". Akun: " + email + ". Mohon informasi pembayaran.";
    const waUrl = "https://wa.me/6287790211303?text=" + encodeURIComponent(message);
    await say(chatId,
      "💳 KONFIRMASI ISI SALDO RUPIAH\n\nPaket: " + String(name) +
      "\nSaldo masuk: Rp" + Number(credits).toLocaleString("id-ID") + "\nTotal pembayaran: Rp" + Number(price).toLocaleString("id-ID") +
      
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
    const internalApiOrigin = origin;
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
  if(action.startsWith("kupe_select:")){await showKupeModelCard(chatId,action.slice(12));return;}
  if(action.startsWith("kupe_start:")){await startKupeFlow(chatId,telegramId,action.slice(11));return;}
  if(action==="kupe_refs_done"){const f=await readFlow(telegramId);if(!f||f.provider!=="kupe_sml"||f.step!=="refs")throw new Error("Sesi referensi tidak aktif.");const model=getCreatorModel(String(f.model_id||""));if(!model)throw new Error("Model tidak tersedia.");if(Number(model.minImages||0)>Number(f.refs?.images?.length||0))throw new Error("Model ini membutuhkan minimal "+Number(model.minImages)+" foto referensi.");await saveFlow(telegramId,chatId,{...f,step:"prompt"});await sayVideoGenerator(chatId,"✍️ KIRIM PROMPT VIDEO\n\nPilih salah satu cara:\n1. Ketik atau tempel prompt langsung sebagai PESAN TEKS.\n2. Lampirkan file .txt melalui ikon klip → File/Dokumen. Isi file akan dibaca otomatis sebagai prompt.\n\nKirim hanya satu cara. Jangan kirim /start.\nBatas: "+Number(f.prompt_max).toLocaleString("id-ID")+" karakter.",{inline_keyboard:[[{text:"Batalkan",callback_data:"kupe_cancel"}],[{text:"Kembali",callback_data:"open_video"}]]});return;}
  if(action==="kupe_remove_last"){const f=await readFlow(telegramId);if(!f||f.provider!=="kupe_sml"||f.step!=="refs")throw new Error("Sesi referensi tidak aktif.");const refs={...(f.refs||{})};const field=String(f.lastRefField||"");if(!field||!Array.isArray(refs[field])||!refs[field].length)throw new Error("Tidak ada file yang bisa dihapus.");refs[field]=refs[field].slice(0,-1);const video_reference_durations=Array.isArray(f.video_reference_durations)?f.video_reference_durations.slice():[];if(field==="videos")video_reference_durations.pop();await saveFlow(telegramId,chatId,{...f,refs,video_reference_durations,lastRefField:""});await sayVideoGenerator(chatId,"File terakhir dihapus. Kirim file lain atau lanjut ke prompt.",{inline_keyboard:[[{text:"Lanjut ke Prompt",callback_data:"kupe_refs_done"}],[{text:"Batalkan",callback_data:"kupe_cancel"}]]});return;}
  if(action==="kupe_cancel"){const f=await readFlow(telegramId);if(f?.provider==="kupe_sml")await saveFlow(telegramId,chatId,null);await sayVideoGenerator(chatId,"Sesi generator dibatalkan.",{inline_keyboard:[[{text:"Kembali ke Generator",callback_data:"open_video"}],[{text:"Menu Utama",callback_data:"open_menu"}]]});return;}
  if(action.startsWith("kupe_duration:")||action.startsWith("kupe_quality:")||action.startsWith("kupe_aspect:")){
    const f=await readFlow(telegramId);if(!f||f.provider!=="kupe_sml")throw new Error("Sesi model tidak aktif.");
    if(action.startsWith("kupe_duration:")){const n=Number(action.slice(14));const m=getCreatorModel(f.model_id);if(!m||!m.durations.includes(n))throw new Error("Durasi tidak tersedia.");await saveFlow(telegramId,chatId,{...f,duration:n,step:"aspect"});await sayVideoGenerator(chatId,"PILIH RASIO VIDEO",{inline_keyboard:m.aspectRatios.map(a=>[{text:a,callback_data:"kupe_aspect:"+a}])});return;}
    if(action.startsWith("kupe_quality:")){const q=action.slice(13);const m=getCreatorModel(f.model_id);if(!m||!m.qualities.includes(q as any))throw new Error("Kualitas tidak tersedia.");const configuredPrice=await currentSmlPrice(m.id,q,Number(m.retailPrice[q]||0));await saveFlow(telegramId,chatId,{...f,quality:q,price:configuredPrice,step:"refs"});await sayVideoGenerator(chatId,"✦ REFERENSI VIDEO\n\n"+String(f.label||m.label)+"\nFoto: maksimal "+m.maxImages+"\nVideo: maksimal "+m.maxVideos+"\nAudio: maksimal "+m.maxAudios+"\n\nKirim file referensi jika diperlukan. Kamu juga bisa langsung lanjut tanpa referensi.",{inline_keyboard:[[{text:"Lanjut ke Prompt",callback_data:"kupe_refs_done"}],[{text:"Batalkan",callback_data:"kupe_cancel"}],[{text:"← KEMBALI",callback_data:"open_video"}]]});return;}
    const a=action.slice(12);const m=getCreatorModel(f.model_id);if(!m||!m.aspectRatios.includes(a))throw new Error("Rasio tidak tersedia.");if(!(await isModelVisible("sml:"+m.id)))throw new Error("Model ini sedang tidak tersedia.");const next:any={...f,aspect:a,step:"confirm",price:await currentSmlPrice(m.id,String(f.quality),Number(m.retailPrice[f.quality]||0))};await saveFlow(telegramId,chatId,next);await showKupeConfirmation(chatId,telegramId,next);return;
  }
  if(action==="kupe_back_prompt"){const f=await readFlow(telegramId);if(!f||f.provider!=="kupe_sml")throw new Error("Sesi tidak aktif.");await saveFlow(telegramId,chatId,{...f,step:"prompt"});await sayVideoGenerator(chatId,"✍️ KIRIM PROMPT VIDEO\n\nPilih salah satu cara:\n1. Ketik atau tempel prompt langsung sebagai PESAN TEKS.\n2. Lampirkan file .txt melalui ikon klip → File/Dokumen. Isi file akan dibaca otomatis sebagai prompt.\n\nKirim hanya satu cara. Jangan kirim /start.\nBatas: "+Number(f.prompt_max||0).toLocaleString("id-ID")+" karakter.",{inline_keyboard:[[{text:"Batalkan",callback_data:"kupe_cancel"}]]});return;}
  if(action==="kupe_check"){await checkKupeTelegramJob(chatId,telegramId,origin);return;}
  if(action==="kupe_confirm"){
    const f=await readFlow(telegramId);
    if(!f||f.provider!=="kupe_sml"||f.step!=="confirm")throw new Error("Konfirmasi tidak berlaku.");
    const m=getCreatorModel(String(f.model_id||""));
    if(!m)throw new Error("Model tidak tersedia.");
    if(!(await isModelVisible("sml:"+m.id))){
      await saveFlow(telegramId,chatId,null);
      await sayVideoGenerator(chatId,"Model ini sedang tidak tersedia. Pilih model lain untuk melanjutkan.",{inline_keyboard:[[{text:"Pilih Model",callback_data:"open_video"}],[{text:"Menu Utama",callback_data:"open_menu"}]]});
      return;
    }
    const quality=String(f.quality||m.defaultQuality);
    const latestPrice=await currentSmlPrice(m.id,quality,Number(m.retailPrice[quality]||0));
    const latestName=await currentDisplayName("sml:"+m.id,f.label||m.label);
    if(Number(f.price||0)!==latestPrice||String(f.label||"")!==latestName){
      const refreshed={...f,price:latestPrice,label:latestName};
      await saveFlow(telegramId,chatId,refreshed);
      await showKupeConfirmation(chatId,telegramId,refreshed);
      return;
    }
    try{await sendKupeTelegramGenerate(chatId,telegramId,origin,f);await checkKupeTelegramJob(chatId,telegramId,origin);}
    catch(e){const latest=await readFlow(telegramId);await saveFlow(telegramId,chatId,{...(latest||f),step:"confirm"});throw e;}
    return;
  }
  if (action === "open_video" || action === "tool_video" || action === "open_universe") { await showVideoModels(chatId, telegramId, origin); return; }
  if(action.startsWith("pb_cat:")){const key=action.slice(7);await showPosbotModels(chatId,origin,key);return;}
  if(action==="pb_offline"){await sayVideoGenerator(chatId,"Model ini sedang tidak tersedia. Silakan pilih model lain.",{inline_keyboard:[[{text:"← KEMBALI KE MODEL",callback_data:"open_video"}],[{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]]});return;}
  if(action.startsWith("pb_select:")){await showPosbotModelCard(chatId,action.slice("pb_select:".length));return;}
  if(action.startsWith("pb_start:")){await startPosbotFlow(chatId,telegramId,origin,action.slice(9));return;}
  if(action.startsWith("pb_again:")){await startPosbotFlow(chatId,telegramId,origin,action.slice(9));return;}
  if(action==="pb_back"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"){await showPosbotModels(chatId,origin,"all");return;}
    const id=String(f.model_id||"");
    const step=getPreviousVideoStep(id,String(f.step||""),String(f.mode||""));
    const backRefs={...(f.refs||{})};await saveFlow(telegramId,chatId,{...f,refs:backRefs,step});
    if(step==="motion_image")await sayVideoGenerator(chatId,"📷 KIRIM 1 FOTO KARAKTER",{inline_keyboard:[[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="motion_video")await sayVideoGenerator(chatId,"🎞 KIRIM 1 VIDEO GERAKAN (maks. 30 detik)",{inline_keyboard:[[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="upscale_video")await sayVideoGenerator(chatId,"🎞 KIRIM 1 VIDEO (maks. 30 detik)",{inline_keyboard:[[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="scale"||step==="fps")await sayVideoGenerator(chatId,"PILIH FPS VIDEO · SKALA OTOMATIS",{inline_keyboard:[[{text:"60 FPS · DEFAULT",callback_data:"pb_fps:60"},{text:"30 FPS",callback_data:"pb_fps:30"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="fps")await sayVideoGenerator(chatId,"PILIH FPS · DEFAULT 60",{inline_keyboard:[[{text:"60 FPS · DEFAULT",callback_data:"pb_fps:60"},{text:"30 FPS",callback_data:"pb_fps:30"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else if(step==="refs")await promptPosbotReferences(chatId,{...f,step});
    else if(step==="videos")await promptPosbotReferences(chatId,{...f,step:"videos"});
    else if(step==="mode")await sayVideoGenerator(chatId,"PILIH MODE",{inline_keyboard:[[{text:"Teks ke Video",callback_data:"pb_mode:t2v"}],[{text:"Gambar ke Video",callback_data:"pb_mode:i2v"}],[{text:"Referensi",callback_data:"pb_mode:r2v"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});
    else if(step==="prompt")await showPosbotPrompt(chatId,f);
    else if(step==="duration"){const total=Number(f.total_video_duration||0),choices=[5,10,15,20,25,30].filter(x=>x+total<=30);await sayVideoGenerator(chatId,"PILIH DURASI OUTPUT",{inline_keyboard:[...choices.map(x=>[{text:x+" detik",callback_data:"pb_duration:"+x}]),[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});}
    else if(step==="aspect")await sayVideoGenerator(chatId,"PILIH RASIO VIDEO",{inline_keyboard:[[{text:"9:16",callback_data:"pb_ratio:9:16"},{text:"16:9",callback_data:"pb_ratio:16:9"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});
    else await showPosbotModelCard(chatId,id);
    return;
  }
  if(action.startsWith("pb_mode:")){
    const f=await readFlow(telegramId),mode=action.slice(8);
    if(!f||f.provider!=="posbot"||f.step!=="mode"||!["t2v","i2v","r2v"].includes(mode))throw new Error("Pilihan mode tidak berlaku.");
    const next={...f,mode,request_idempotency_key:crypto.randomUUID(),step:mode==="t2v"?"prompt":"refs"};
    await saveFlow(telegramId,chatId,next);
    if(mode==="t2v"){await showPosbotPrompt(chatId,next);return;}
    await sayVideoGenerator(chatId,"⚠️ Wajah orang asli ditolak filter, gunakan objek, produk, lanskap, atau karakter AI.\n\n"+(mode==="i2v"?"Kirim hingga 10 gambar untuk Gambar ke Video.":"Kirim hingga 10 gambar referensi.")+"\n\n"+String(f.label||""),{inline_keyboard:[[{text:"Selesai Kirim Gambar",callback_data:"pb_refs_done"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;
  }
  if(action.startsWith("pb_ratio:")){const f=await readFlow(telegramId);const ratio=action.slice(9);const cfg:any=POSBOT_MODEL_CATALOG.find(item=>item.id===String(f?.model_id||""));if(!f||f.provider!=="posbot"||f.step!=="aspect"||!Array.isArray(cfg?.aspect_ratios)||!cfg.aspect_ratios.includes(ratio))throw new Error("Pilihan rasio tidak berlaku.");const next={...f,ratio,request_idempotency_key:crypto.randomUUID(),step:"confirm"};await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;}
  if(action==="pb_restart"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot")throw new Error("Sesi sudah berakhir.");await startPosbotFlow(chatId,telegramId,origin,String(f.model_id||""));return;}
  if(action==="pb_cancel"){await saveFlow(telegramId,chatId,null);await sayVideoGenerator(chatId,"Sesi Video Generator dibatalkan.",{inline_keyboard:[[{text:"🎬 Video Generator",callback_data:"open_video"}],[{text:"Menu Utama",callback_data:"open_menu"}]]});return;}
  if(action==="pb_skip_videos"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="videos")throw new Error("Tahap ini sudah berakhir.");const imageCount=Array.isArray(f.refs?.images)?f.refs.images.length:0,videoCount=Array.isArray(f.refs?.videos)?f.refs.videos.length:0;if(f.model_id==="wan3_ref_720p_30s"&&imageCount+videoCount<1){await sayVideoGenerator(chatId,"Minimal satu file referensi diperlukan. Kirim foto atau video terlebih dahulu.",{inline_keyboard:[[{text:"Kembali",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}const next={...f,step:"prompt"};await saveFlow(telegramId,chatId,next);await showPosbotPrompt(chatId,next);return;}
  if(action==="pb_fps:60"||action==="pb_fps:30"){const f=await readFlow(telegramId),cfg:any=POSBOT_MODEL_CATALOG.find(item=>item.id===String(f?.model_id||""));const fps=Number(action.split(":")[1]);if(!f||f.provider!=="posbot"||f.step!=="fps"||!Array.isArray(cfg?.fps_options)||!cfg.fps_options.includes(fps))throw new Error("Pilihan FPS tidak berlaku.");const next={...f,fps,request_idempotency_key:crypto.randomUUID(),step:"confirm"};await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;}
  if(action.startsWith("pb_duration:")){const f=await readFlow(telegramId);const duration=Number(action.slice(12));const cfg:any=POSBOT_MODEL_CATALOG.find(item=>item.id===String(f?.model_id||""));if(!f||f.provider!=="posbot"||f.step!=="duration"||!Number.isInteger(duration)||!Array.isArray(cfg?.duration_options)||!cfg.duration_options.includes(duration)||duration+Number(f.total_video_duration||0)>30)throw new Error("Durasi tidak sesuai batas video acuan.");const next={...f,duration,request_idempotency_key:crypto.randomUUID(),step:"confirm"};await saveFlow(telegramId,chatId,next);await showPosbotConfirmation(chatId,telegramId,next);return;}
  if(action==="pb_ratio_back"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot")throw new Error("Sesi tidak berlaku.");await saveFlow(telegramId,chatId,{...f,step:"prompt"});await sayVideoGenerator(chatId,"✍️ TULIS PROMPT GERAKAN",{inline_keyboard:[[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});return;}
  if(action==="pb_refs_done"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="refs")throw new Error("Sesi model tidak aktif.");
    const ni=Array.isArray(f.refs?.images)?f.refs.images.length:0,nv=Array.isArray(f.refs?.videos)?f.refs.videos.length:0;
    const id=String(f.model_id||"");
    if(id==="kling_30_std"||id==="upscale_video")throw new Error("Kirim file sesuai langkah yang diminta.");
    if(id==="kling4_ref_720p_15s"&&!(ni>=1&&ni<=10))throw new Error("Kirim minimal 1 dan maksimal 10 gambar referensi terlebih dahulu.");
    if(id==="wan3_ref_720p_30s"&&!(ni<=9&&nv<=5))throw new Error("Batas referensi adalah 9 gambar dan 5 video.");
     if(id==="wan3_ref_720p_30s"&&ni+nv<1)throw new Error("Kirim minimal satu foto atau video referensi terlebih dahulu.");
    if(id!=="kling4_ref_720p_15s"&&id!=="wan3_ref_720p_30s"&&!(ni>=1&&ni<=Number(f.max_images||0)))throw new Error("Jumlah gambar belum sesuai. Saat ini "+ni+"/"+Number(f.max_images||0)+".");
    if(id==="kling4_ref_720p_15s"){const next={...f,step:"videos"};await saveFlow(telegramId,chatId,next);await promptPosbotReferences(chatId,next);return;}
    const next={...f,step:"prompt"};await saveFlow(telegramId,chatId,next);await showPosbotPrompt(chatId,next);return;
  }
  if(action==="pb_remove_last"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||!["refs","videos"].includes(String(f.step)))throw new Error("Tidak ada sesi referensi aktif.");
    const refs={...(f.refs||{})};const last=String(f.lastRefField||"");const field=last&&Array.isArray(refs[last])&&refs[last].length?last:f.step==="videos"?(refs.videos?.length?"videos":""):refs.videos?.length?"videos":refs.images?.length?"images":refs.audios?.length?"audios":"";
    if(!field){await sayVideoGenerator(chatId,"Belum ada file yang bisa dihapus.");return;}
    refs[field]=refs[field].slice(0,-1);const durations=Array.isArray(f.video_durations)?f.video_durations.slice(0,Math.max(0,refs.videos?.length||0)):[];
    const next={...f,refs,lastRefField:"",video_durations:durations,total_video_duration:durations.reduce((a:number,b:number)=>a+Number(b||0),0),request_idempotency_key:crypto.randomUUID()};
    await saveFlow(telegramId,chatId,next);if(f.step==="videos")await sayVideoGenerator(chatId,"🎞 KIRIM 0–5 VIDEO ACUAN. Tekan Lewati jika tidak ada.",{inline_keyboard:[[{text:"Lewati",callback_data:"pb_skip_videos"}],[{text:"Hapus Terakhir",callback_data:"pb_remove_last"}],[{text:"Batalkan",callback_data:"pb_cancel"}],[{text:"Kembali",callback_data:"pb_back"}]]});else await promptPosbotReferences(chatId,next);return;
  }
  if(action==="pb_prompt_example"){
   const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="prompt")throw new Error("Contoh prompt tidak tersedia.");
   const sample=f.model_id==="kling4_ref_720p_15s"?"@Image1 menjadi karakter utama. @Video1 menjadi acuan gerakan. Karakter bergerak alami, kamera mengikuti subjek dengan halus, pencahayaan sinematik, dan detail tetap konsisten.":
    f.model_id==="wan3_ref_720p_30s"?"@Image1 menjadi tampilan utama. @Video1 menjadi acuan gerakan. Buat adegan sinematik dengan kamera halus, pencahayaan alami, dan detail objek konsisten.":
    "Subjek bergerak secara alami, kamera mengikuti dengan stabil, pencahayaan sinematik, detail tajam, dan latar tetap konsisten.";
   await sayVideoGenerator(chatId,"💡 CONTOH PROMPT\n\n"+sample+"\n\nSalin contoh ini, ubah sesuai kebutuhan, lalu kirim prompt kamu.",{inline_keyboard:[[{text:"↩️ KEMBALI KE PROMPT",callback_data:"pb_prompt_text"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;
  }
  if(action==="pb_refs_list"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.model_id!=="kling4_ref_720p_15s"||f.step!=="prompt")throw new Error("Daftar rujukan tidak tersedia pada tahap ini.");const images=Array.isArray(f.refs?.images)?f.refs.images:[],videos=Array.isArray(f.refs?.videos)?f.refs.videos:[];const lines=[...images.map((_:any,i:number)=>"@Image"+(i+1)+" — Gambar "+(i+1)),...videos.map((_:any,i:number)=>"@Video"+(i+1)+" — Video "+(i+1))];await sayVideoGenerator(chatId,"📋 DAFTAR RUJUKAN\n\n"+(lines.join("\n")||"Belum ada file referensi.")+"\n\nGunakan nama rujukan di atas di dalam prompt.",{inline_keyboard:[[{text:"↩️ Kembali ke Prompt",callback_data:"pb_prompt_text"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}
  if(action==="pb_edit_prompt"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="confirm")throw new Error("Sesi ubah prompt sudah tidak berlaku.");const next={...f,step:"prompt"};await saveFlow(telegramId,chatId,next);await showPosbotPrompt(chatId,next);return;}
  if(action==="pb_prompt_text"||action==="pb_prompt_file"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="prompt")throw new Error("Tahap prompt sudah tidak berlaku.");await saveFlow(telegramId,chatId,f);await showPosbotPrompt(chatId,f);return;}
  if(action==="pb_check_balance"){const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"||f.step!=="confirm")throw new Error("Ringkasan generate sudah tidak berlaku.");await showPosbotConfirmation(chatId,telegramId,f);return;}
  if(action==="pb_check"){await checkPosbotStatus(chatId,telegramId,origin);return;}
  if(action==="pb_confirm"||action==="pb_retry"){const f=await claimPosbotGeneration(telegramId,chatId);if(!f){const current=await readFlow(telegramId);if(current?.provider==="posbot"&&current.step==="submitting"){await sayVideoGenerator(chatId,"Permintaan sedang diperiksa. Tunggu sebentar dan jangan membuat permintaan baru.");return;}throw new Error("Konfirmasi sudah tidak berlaku. Periksa sesi lalu mulai kembali.");}try{await sendPosbotGenerate(chatId,telegramId,origin,f);}catch(error){const raw=error instanceof Error?error.message:"";console.error("[KAZAMA GENERATOR] submit handler failed",{telegramId,modelId:String(f.model_id||""),errorName:error instanceof Error?error.name:"UnknownError",priceChanged:Boolean((error as any)?.priceChanged),submissionUnknown:Boolean((error as any)?.submissionUnknown)});await saveFlow(telegramId,chatId,{...f,step:"confirm",request_idempotency_key:String(f.request_idempotency_key||crypto.randomUUID())});if((error as any)?.priceChanged){await showPosbotConfirmation(chatId,telegramId,f);return;}if(/saldo rupiah tidak cukup/i.test(raw)){await sayVideoGenerator(chatId,"⚠️ Saldo tidak mencukupi untuk generate ini.",{inline_keyboard:[[{text:"Isi Saldo",callback_data:"menu_credits"}],[{text:"Cek Saldo & Lanjut",callback_data:"pb_check_balance"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}await sayVideoGenerator(chatId,(error as any)?.submissionUnknown?"⚠️ Request belum mendapat konfirmasi. Input tetap tersimpan. Tekan Coba Lagi untuk memeriksa request yang sama; sistem memakai ID permintaan yang sama agar tidak membuat pekerjaan ganda.":"⚠️ Permintaan belum berhasil dikirim. Input kamu tetap tersimpan. Periksa kembali atau coba lagi.",{inline_keyboard:[[{text:"Coba Lagi",callback_data:"pb_retry"}],[{text:"Ubah Input",callback_data:"pb_back"}],[{text:"Batalkan",callback_data:"pb_cancel"}]]});return;}return;}
  if (action === "video_models") { await showVideoModels(chatId, telegramId, origin); return; }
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
  console.info("[KAZAMA TELEGRAM] webhook POST received", {
    secretConfigured: Boolean(expected),
    secretHeaderPresent: Boolean(supplied)
  });
  if (!expected || supplied !== expected) {
    console.error("[KAZAMA TELEGRAM] webhook rejected: secret missing or mismatched");
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let chatId = 0;
  let telegramId = 0;
  try {
    const update = await req.json();
    const updateId = Number(update?.update_id || 0);
    if (Number.isSafeInteger(updateId) && updateId > 0) {
      const { error: dedupeError } = await dbAdmin()
        .from("telegram_webhook_updates")
        .insert({ update_id: updateId });
      if (dedupeError?.code === "23505") {
        console.info("[KAZAMA TELEGRAM] duplicate update acknowledged without reprocessing", { updateId });
        return NextResponse.json({ ok: true, duplicate: true });
      }
      if (dedupeError) throw dedupeError;
    }
    console.info("[KAZAMA TELEGRAM] update parsed", {
      updateId: Number(update?.update_id || 0),
      updateType: update?.message ? "message" : update?.callback_query ? "callback_query" : "other",
      messageText: update?.message?.text ? String(update.message.text).slice(0, 32) : undefined
    });
    // Use the canonical public domain for internal KAZAMA API requests.
    const origin = "https://kazamaai.my.id";

    if (update.callback_query) {
      const callback = update.callback_query;
      chatId = Number(callback.message?.chat?.id || 0);
      const callbackTelegramId = Number(callback.from?.id || 0);
      const action = String(callback.data || "");
      const isSmlCallback = action.startsWith("kupe_");
      // Keep non-SML callback handling unchanged; isolate the relaxed acknowledgement to SML.
      telegramId = callbackTelegramId;
      // Acknowledge the tap while independent account/flow authorization checks run.
      // This removes avoidable serial Telegram + database round trips without skipping checks.
      const isAutomaticCallback = String(callback.id || "").startsWith("kazama-auto-");
      const callbackAckPromise = isAutomaticCallback
        ? Promise.resolve()
        : telegram("answerCallbackQuery", { callback_query_id: callback.id }).catch(error => {
            console.warn("[KAZAMA TELEGRAM] callback acknowledgement failed; continuing.", { errorName: error instanceof Error ? error.name : "UnknownError" });
          });
      if (!chatId || !callbackTelegramId) {
        await callbackAckPromise;
        return NextResponse.json({ ok: true });
      }
      const callbackMessageId = Number(callback.message?.message_id || 0);
      const isGroupChat = ["group", "supergroup"].includes(String(callback.message?.chat?.type || ""));
      const needsPosbotFlowValidation = /^(pb_restart|pb_refs_done|pb_remove_last|pb_back|pb_mode:|pb_ratio:|pb_skip_videos|pb_fps:|pb_duration:|pb_edit_prompt|pb_prompt_text|pb_prompt_file|pb_check_balance|pb_confirm|pb_retry|pb_check|pb_refs_list)/.test(action);
      const flowValidationPromise = needsPosbotFlowValidation ? readFlow(callbackTelegramId) : Promise.resolve(null);
      // Active generation status checks must never be blocked by a transient
      // membership lookup. Group access was already enforced before submission.
      const accessCheckPromise = isGroupChat
        ? isTelegramAdmin(callbackTelegramId)
        : action === "check_group" ? Promise.resolve(true)
        : (action === "kupe_check" || action === "pb_check")
          ? readFlow(callbackTelegramId).then(active => ["generating","reconciliation_required"].includes(String(active?.step||"")) && !!active?.job_id ? true : isRequiredGroupMember(callbackTelegramId))
          : isRequiredGroupMember(callbackTelegramId);
      const [, currentFlow, hasAccess] = await Promise.all([callbackAckPromise, flowValidationPromise, accessCheckPromise]);
      if (needsPosbotFlowValidation && (!currentFlow || currentFlow.provider !== "posbot")) {
        await sayVideoGenerator(chatId, "Sesi berakhir. Mulai lagi untuk membuat video.", { inline_keyboard: [[{ text: "Mulai Lagi", callback_data: "open_video" }]] });
        return NextResponse.json({ ok: true });
      }
      if (isGroupChat && !hasAccess) {
        // Ignore every group button tap from non-admins, including stale menus and topic buttons.
        // Group authorization remains mandatory.
        return NextResponse.json({ ok: true });
      } else if (!isGroupChat && action !== "check_group" && !hasAccess) {
        try { await telegram("deleteMessage", { chat_id: chatId, message_id: callbackMessageId }); } catch {}
        await showJoinRequired(chatId);
      } else if ((isSmlCallback && (action === "kupe_confirm" || action === "kupe_check")) || (!isSmlCallback && (action === "pb_confirm" || action === "pb_retry" || action === "pb_check"))) {
        after(async () => {
          await callbackMessageContext.run({ messageId: callbackMessageId }, async () => {
            try { await handleCallback(chatId, callbackTelegramId, origin, action, callback.from || {}); }
            catch (error) {
              console.error("[KAZAMA TELEGRAM] background action failed.", { errorName: error instanceof Error ? error.name : "UnknownError" });
              const rawError = error instanceof Error ? error.message : ""; const safeError = customerSafeTelegramError(rawError); const retryAction = isSmlCallback ? "kupe_check" : action === "pb_check" ? "pb_check" : "pb_retry"; await sayVideoGenerator(chatId, safeError, { inline_keyboard: [[{ text: isSmlCallback || action === "pb_check" ? "🔄 Periksa Status" : "Coba Lagi", callback_data: retryAction }], [{ text: "Pilih Model", callback_data: "open_video" }]] }).catch(() => {});
            }
          });
          const activeFlow=await readFlow(callbackTelegramId).catch(()=>null);
          if((isSmlCallback&&activeFlow?.provider==="kupe_sml"||!isSmlCallback&&activeFlow?.provider==="posbot")&&activeFlow.step==="generating"){
            const monitorStarted=Number(activeFlow.monitor_started_at||Date.now());
            const monitorAction=isSmlCallback?"kupe_check":"pb_check";
            // Renew the monitor lease instead of stopping after 30 minutes.
            // Long renders and persistence recovery must remain monitored until
            // the job reaches a terminal state or the user explicitly cancels it.
            // Refresh the resume lease on every monitor cycle. Repeated /start messages
             // cannot spawn parallel monitor chains; a crashed chain can be resumed
             // after its lease expires.
             await saveFlow(callbackTelegramId,chatId,{
               ...activeFlow,
               monitor_resume_at:Date.now(),
               ...(Date.now()-monitorStarted>=30*60*1000?{monitor_started_at:Date.now()}: {})
             }).catch(()=>{});
            await new Promise(resolve=>setTimeout(resolve,15000));
            const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
            const nextUpdate={callback_query:{id:"kazama-auto-"+crypto.randomUUID(),data:monitorAction,from:callback.from||{},message:{message_id:callbackMessageId,chat:{id:chatId,type:"private"}}}};
            try{
              await fetch(origin+"/api/telegram/webhook",{method:"POST",headers:{"Content-Type":"application/json","x-telegram-bot-api-secret-token":secret},body:JSON.stringify(nextUpdate),cache:"no-store",signal:AbortSignal.timeout(15000)});
            }catch(error){console.warn("[KAZAMA TELEGRAM] automatic monitor continuation could not be queued.",{errorName:error instanceof Error?error.name:"UnknownError"});}
          }
        });
        return NextResponse.json({ ok: true });
      } else {
        // Keep the tapped button alive until the callback has progressed far enough
        // to send its replacement message. say() removes it only when a reply is ready.
        await callbackMessageContext.run({ messageId: callbackMessageId }, () => handleCallback(chatId, callbackTelegramId, origin, action, callback.from || {}));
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
      const startStartedAt = Date.now();
      const startPayload = text.replace(/^\/start(?:@KazamaAIBot)?/i, "").trim();
      const startReferral = startPayload.startsWith("ref_") ? startPayload.slice(4).toUpperCase() : undefined;
      // Warm the Studio Video catalogue while account and access checks run.
      // This keeps the first button tap from waiting on model and visibility reads.
      warmPosbotMenuData(origin);
      // Command registration is maintenance work: never let it delay the
      // first menu response. Account, flow reset, and required-group checks
      // still complete before the menu is shown.
      void setCommands().catch(error => {
        console.warn("[KAZAMA TELEGRAM] command registration deferred.", { errorName: error instanceof Error ? error.name : "UnknownError" });
      });
      const [resolvedUserId, activeFlow] = await Promise.all([
        ensureTelegramAccount(telegramId, message.from || {}, chatId, startReferral),
        readFlow(telegramId)
      ]);
      // The Telegram flow can outlive a terminal job. Confirm the authoritative
      // database status before reconnecting a progress monitor on /start.
      let activeJobStatus = "";
      let activeJobNeedsReview = false;
      if (activeFlow?.job_id && ["posbot", "kupe_sml"].includes(String(activeFlow.provider || ""))) {
        const { data: activeJob, error: activeJobError } = await dbAdmin()
          .from("generation_jobs").select("status,provider_job_id,provider_task_id,generation_options,created_at").eq("id", String(activeFlow.job_id))
          .eq("user_id", resolvedUserId).eq("provider", String(activeFlow.provider)).maybeSingle();
        if (activeJobError) throw activeJobError;
        activeJobStatus = String(activeJob?.status || "").toLowerCase();
        if (activeFlow.provider === "kupe_sml" && activeFlow.step === "generating" && activeJob) {
          const options = activeJob.generation_options && typeof activeJob.generation_options === "object" ? activeJob.generation_options : {};
          const health = String(options.provider_health_state || "");
          const hasRemoteId = Boolean(activeJob.provider_job_id || activeJob.provider_task_id);
          const ageMs = Date.now() - Date.parse(String(activeJob.created_at || ""));
          activeJobNeedsReview = ["temporarily_unavailable", "stalled", "check_failed"].includes(health) ||
            (!hasRemoteId && Number.isFinite(ageMs) && ageMs > 5 * 60 * 1000);
          if (activeJobNeedsReview) {
            await saveFlow(telegramId, chatId, { ...activeFlow, step: "reconciliation_required", monitor_stopped_reason: "provider_status_unavailable" });
            const progressMessageId = Number(activeFlow.progress_message_id || 0);
            if (progressMessageId) await telegram("editMessageText", {
              chat_id: chatId, message_id: progressMessageId,
              text: "⚠️ STATUS VIDEO PERLU DIPERIKSA\n\n" + String(activeFlow.model_label || activeFlow.label || "Video") +
                "\nStatus akhir belum dapat dipastikan. Pemantauan otomatis dihentikan sementara agar progres lama tidak terus ditampilkan. Jangan kirim generate ulang. Tekan Periksa Status untuk pemeriksaan manual.",
              reply_markup: { inline_keyboard: [[{ text: "🔄 Periksa Status", callback_data: "kupe_check" }], [{ text: "Pilih Model", callback_data: "open_video" }]] }
            }).catch(() => {});
          }
        }
      }
      // /start is navigation; only genuinely active, verified jobs resume monitoring.
      const generationStillRunning = Boolean(
        activeFlow &&
        ["posbot", "kupe_sml"].includes(String(activeFlow.provider || "")) &&
        !activeJobNeedsReview &&
        activeFlow.step === "generating" &&
        activeFlow.job_id &&
        ["queued", "pending", "submitted", "processing", "running", "submission_unknown"].includes(activeJobStatus)
      );
      // A running job already passed the access gate at submission time.
      // Do not let Telegram membership API hiccups interrupt its monitoring.
      const hasGroupAccess = (generationStillRunning || Boolean(
        activeFlow &&
        ["posbot", "kupe_sml"].includes(String(activeFlow.provider || "")) &&
        (activeJobNeedsReview || ["refs", "prompt", "confirm", "submitting", "mode", "ratio", "duration", "fps", "motion_image", "motion_video", "upscale_video", "videos", "reconciliation_required"].includes(String(activeFlow.step || "")))
      )) ? true : await isRequiredGroupMember(telegramId);
      const keepActiveGeneratorSession = Boolean(
        activeFlow &&
        ["posbot", "kupe_sml"].includes(String(activeFlow.provider || "")) &&
        (activeJobNeedsReview || ["refs", "prompt", "confirm", "submitting", "mode", "ratio", "duration", "fps", "motion_image", "motion_video", "upscale_video", "videos", "reconciliation_required"].includes(String(activeFlow.step || "")))
      );
      if (!generationStillRunning && !keepActiveGeneratorSession) {
        await saveFlow(telegramId, chatId, null);
      }
      if (hasGroupAccess) {
        if (generationStillRunning && activeFlow) {
          const label = String(activeFlow.model_label || activeFlow.label || "Video");
          const percent = Math.max(1, Math.min(99, Number(activeFlow.last_progress || activeFlow.progress) || 10));
          const checkAction = activeFlow.provider === "kupe_sml" ? "kupe_check" : "pb_check";
          // sayVideoGenerator edits the existing tracked message, preserving
          // its message_id so the background monitor can keep updating it.
          const progressMessage = await sayVideoGenerator(
            chatId,
            "🎬 VIDEO SEDANG DIPROSES\\n\\n" + label + "\\n" + percent + "%\\n" +
              telegramProgressBar(percent) +
              "\\n\\nPerintah /start tidak menghentikan pekerjaan. Pemantauan akan disambungkan kembali otomatis.",
            { inline_keyboard: [[{ text: "🔄 Periksa Status", callback_data: checkAction }]] }
          );
          const monitorMessageId = Number(activeFlow.progress_message_id || progressMessage?.result?.message_id || 0);
          // Compare-and-swap a short resume lease so repeated /start messages do
          // not launch parallel monitor chains for the same generation.
          const shouldResumeMonitor = await claimMonitorResume(telegramId, chatId, String(activeFlow.job_id || ""));
          if (shouldResumeMonitor) {
            after(async () => {
              const secret = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
              const resumedUpdate = {
                callback_query: {
                  id: "kazama-resume-" + crypto.randomUUID(),
                  data: checkAction,
                  from: message.from || {},
                  message: { message_id: monitorMessageId, chat: { id: chatId, type: "private" } }
                }
              };
              try {
                await fetch(origin + "/api/telegram/webhook", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": secret },
                  body: JSON.stringify(resumedUpdate),
                  cache: "no-store",
                  signal: AbortSignal.timeout(15000)
                });
              } catch (error) {
                console.warn("[KAZAMA TELEGRAM] monitor resume could not be queued.", { errorName: error instanceof Error ? error.name : "UnknownError" });
              }
            });
          }
          // /start is always navigation. Show the main menu independently so
          // the active progress message remains available to its monitor.
          await showMenu(chatId, telegramId, message.from || {}, resolvedUserId, true);
        } else {
          // A fresh /start should bring the menu to the bottom of the chat
          // without leaving multiple stale menu messages behind.
          await deleteTrackedMenu(chatId);
          await showMenu(chatId, telegramId, message.from || {}, resolvedUserId);
        }
      } else {
        if (!generationStillRunning) await deleteTrackedMenu(chatId);
        await showJoinRequired(chatId);
      }
      console.info("[KAZAMA TELEGRAM] /start menu ready", {
        elapsedMs: Date.now() - startStartedAt,
        accessGranted: hasGroupAccess
      });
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
    } else if (/^\/(?:riwayat|history)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showSmlVideoHistory(chatId, telegramId, origin);
    } else if (/^\/support(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showHelp(chatId);
    } else if (/^\/admin(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await showAdminPanel(chatId, telegramId, origin);
    } else if (/^\/help(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await say(chatId,
        "KAZAMA AI · VIDEO GENERATOR\n\n/video — buka daftar model Video Generator KAZAMA dan generate langsung dari Telegram\n/saldo — saldo dan isi saldo Rupiah\n/account — informasi akun\n/riwayat — riwayat video\n/support — Pusat Bantuan\n/cancel — batalkan proses\n\nUpload foto/video referensi, masukkan prompt, periksa harga, lalu konfirmasi generate. Saldo dan riwayat menggunakan akun Telegram KAZAMA kamu."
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
      let handled:boolean;
      if(activeMediaFlow?.provider==="posbot"&&message.media_group_id){
        await enqueuePosbotMediaAlbum(chatId,telegramId,origin,message);
        handled=true;
      } else if(["posbot","posbot_expired","kupe_sml"].includes(String(activeMediaFlow?.provider||""))){
        handled=await serializePosbotMedia(telegramId,()=>handleMediaMessage(chatId,telegramId,origin,message));
      } else {
        handled=await handleMediaMessage(chatId,telegramId,origin,message);
      }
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
    console.error("[KAZAMA TELEGRAM] request failed.", { errorName: error instanceof Error ? error.name : "UnknownError" });
    if (chatId) {
      try {
        const activeFlow = telegramId ? await readFlow(telegramId).catch(() => null) : null;
        const mappedMessage = customerSafeTelegramError(detail);
        const safeMessage = activeFlow?.provider === "kupe_sml" && activeFlow?.model_id === "seedance26_flash_vip"
          ? mappedMessage
          : activeFlow?.provider === "kupe_sml"
          ? "Permintaan video belum berhasil diproses. Periksa prompt dan referensi, lalu coba lagi. Jika masih gagal, hubungi admin KAZAMA AI."
          : activeFlow?.provider === "posbot" || (activeFlow?.provider !== "universeai" && /posbot/i.test(mappedMessage))
          ? "Permintaan video belum berhasil diproses. Periksa prompt dan referensi, lalu coba lagi. Jika masih gagal, hubungi admin KAZAMA AI."
          : mappedMessage;
        await say(chatId, "⚠️ " + safeMessage);
      } catch {}
    }
    return NextResponse.json({ ok: true });
  }
}