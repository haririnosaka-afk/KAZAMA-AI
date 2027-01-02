import { callbackMessageContext, dbAdmin, isKazamaAdmin, telegram } from "./core";
import { readFlow, rememberMenuMessage, requiredGroupConfig, telegramAccount, telegramUserId } from "./session";

export async function showJoinRequired(chatId: number) {
  const config = await requiredGroupConfig();
  await say(chatId, "✦ KAZAMA AI · AKSES MEMBER\n\nUntuk menggunakan generator, bergabunglah terlebih dahulu ke grup resmi KAZAMA AI.\n\n📣 Grup: " + String(config?.required_group_title || "KAZAMA AI INFO") + "\n\nSetelah bergabung, tekan CEK KEANGGOTAAN agar akses dibuka otomatis.",
    { inline_keyboard: [[{ text: "📣 GABUNG GRUP KAZAMA AI", url: String(config?.required_group_invite_link || "https://t.me/") }], [{ text: "✅ CEK KEANGGOTAAN", callback_data: "check_group" }]] });
}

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

export async function say(chatId: number, text: string, replyMarkup?: any, options?: { skipLookup?: boolean }) {
  replyMarkup = styleTelegramReplyMarkup(replyMarkup);
  const context = callbackMessageContext.getStore();
  let trackedMessageId = Number(context?.messageId || 0);

  // Reuse the current callback message first. Editing avoids the old
  // select -> delete -> send -> upsert round-trip on every menu tap.
  if (!trackedMessageId && !options?.skipLookup) {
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

export async function sayVideoGenerator(chatId:number, text:string, replyMarkup?:any) {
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

export async function removeTrackedGeneratorMessage(chatId:number) {
  try {
    const db = dbAdmin();
    const {data}=await db.from("telegram_menu_messages").select("message_id").eq("chat_id",chatId).maybeSingle();
    const messageId=Number(data?.message_id||0);
    if(messageId) await telegram("deleteMessage",{chat_id:chatId,message_id:messageId}).catch(()=>{});
    await db.from("telegram_menu_messages").delete().eq("chat_id",chatId);
  } catch {}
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
export async function showAffiliate(chatId: number, telegramId: number, origin: string) {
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
export async function showAffiliateSection(chatId: number, telegramId: number, origin: string, section: string) {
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
export async function showCredits(chatId: number, telegramId: number) {
  const [account, pendingGenerator] = await Promise.all([telegramAccount(telegramId), readFlow(telegramId)]);
  const packages = [
    ["STARTER", 10000, 10570], ["PRO", 25000, 25760], ["PLUS", 50000, 50370],
    ["CREATOR · PALING LARIS", 100000, 100250], ["STUDIO", 200000, 200200],
    ["BUSINESS", 500000, 500150], ["ULTIMATE", 1000000, 1000100]
  ];
  const rows: any[] = [];
  for (let i = 0; i < packages.length; i += 2) {
    rows.push(packages.slice(i, i + 2).map(([name, credits], offset) => ({ text: String(name).replace(" · PALING LARIS", "") + " · Rp" + Number(credits).toLocaleString("id-ID"), callback_data: "topup_pkg:" + (i + offset) })));
  }
  if (pendingGenerator?.provider === "posbot" && pendingGenerator.step === "confirm") rows.push([{ text: "↩️ Lanjutkan Buat Video", callback_data: "pb_check_balance" }]);
  rows.push([{ text: "🆘 Bantuan Pembayaran", callback_data: "support_category:payment_issue" }, { text: "↩️ Menu Utama", callback_data: "open_menu" }]);
  await say(chatId,
    "💳 SALDO & ISI ULANG\n\nSaldo tersedia: Rp" + account.credits.toLocaleString("id-ID") + "\n\nPAKET ISI SALDO KAZAMA AI\n" +
    packages.map(([name, credits]) => "• " + name + ": Rp" + Number(credits).toLocaleString("id-ID")).join("\n") +
    "\n\nNominal pembayaran akhir ditampilkan setelah kamu memilih paket dan QRIS dibuat.",
    { inline_keyboard: rows }
  );
}

export async function showAccount(chatId: number, telegramId: number, from: any = {}) {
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

export async function showHelp(chatId: number) {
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

export async function showAdminPanel(chatId: number, telegramId: number, origin: string) {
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

export async function showMenu(chatId: number, telegramId: number, from: any = {}, knownUserId?: string, separateMessage = false, options?: { skipLookup?: boolean; profile?: any }) {
  const userId = knownUserId || await telegramUserId(telegramId);
  let profile = options?.profile;
  if (!profile) {
    const { data, error } = await dbAdmin().from("profiles").select("email,balance,is_admin").eq("id", userId).single();
    if (error) throw error;
    profile = data;
  }
  const credits = Math.round(Number(profile.balance || 0));
  const isAdmin = isKazamaAdmin(profile);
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
    await say(chatId, menuText, menuMarkup, options?.skipLookup ? { skipLookup: true } : undefined);
  }
}
