import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { getCreatorModel } from "@/lib/creator-catalog";
import { getPreviousVideoStep } from "@/lib/telegram-video-generator";
import { dbAdmin, telegramPhoto } from "./core";
import { claimPosbotGeneration, isRequiredGroupMember, readFlow, saveFlow, telegramAccount } from "./session";
import { say, sayVideoGenerator, showAccount, showAdminPanel, showAffiliate, showAffiliateSection, showCredits, showHelp, showJoinRequired, showMenu } from "./messaging";
import { currentDisplayName, currentSmlPrice, isModelVisible, showPosbotModels, showVideoModels } from "./catalog";
import { checkPosbotStatus, promptPosbotReferences, sendPosbotGenerate, showPosbotConfirmation, showPosbotModelCard, showPosbotPrompt, startPosbotFlow } from "./posbot";
import { checkKupeTelegramJob, sendKupeTelegramGenerate, showKupeConfirmation, showKupeModelCard, startKupeFlow } from "./kupe";

export async function handleCallback(chatId: number, telegramId: number, origin: string, action: string, from: any = {}) {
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
  if(action.startsWith("pb_cat:")){await showPosbotModels(chatId,origin);return;}
  if(action==="pb_offline"){await sayVideoGenerator(chatId,"Model ini sedang tidak tersedia. Silakan pilih model lain.",{inline_keyboard:[[{text:"← KEMBALI KE MODEL",callback_data:"open_video"}],[{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]]});return;}
  if(action.startsWith("pb_select:")){await showPosbotModelCard(chatId,action.slice("pb_select:".length));return;}
  if(action.startsWith("pb_start:")){await startPosbotFlow(chatId,telegramId,origin,action.slice(9));return;}
  if(action.startsWith("pb_again:")){await startPosbotFlow(chatId,telegramId,origin,action.slice(9));return;}
  if(action==="pb_back"){
    const f=await readFlow(telegramId);if(!f||f.provider!=="posbot"){await showPosbotModels(chatId,origin);return;}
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
