import { dbAdmin } from "./core";
import { deleteTrackedMenu, ensureTelegramAccount, isRequiredGroupMember, readFlow, saveFlow, telegramUserId } from "./session";
import { say, showAccount, showAdminPanel, showAffiliate, showCredits, showHelp, showJoinRequired } from "./messaging";
import { showVideoModels } from "./catalog";
import { showSmlVideoHistory } from "./kupe";
import { enqueuePosbotMediaAlbum, handleMediaMessage, handlePromptTextFile, processText, serializePosbotMedia } from "./handlers";

export async function handlePrivateMessage(chatId: number, telegramId: number, origin: string, message: any): Promise<void> {
  const text = String(message.text || message.caption || "").trim();
  await ensureTelegramAccount(telegramId, message.from || {}, chatId);
  if (!(await isRequiredGroupMember(telegramId))) {
    await deleteTrackedMenu(chatId);
    await showJoinRequired(chatId);
    return;
  }
  if (/^\/link(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) { await say(chatId, "Fitur tautan website tidak tersedia. Gunakan akun Telegram KAZAMA secara langsung."); return; }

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
      if (text.length < 3 || text.length > 120) { await say(chatId, "Judul harus 3–120 karakter. Kirim ulang judul laporan."); return; }
      await saveFlow(telegramId, chatId, { ...flow, step: "support_message", subject: text });
      await say(chatId, "Silakan jelaskan masalahnya secara lengkap (10–3.000 karakter). Jangan kirim password atau API key.");
    } else if (flow?.provider === "support" && flow.step === "support_message") {
      if (text.length < 10 || text.length > 3000) { await say(chatId, "Penjelasan harus 10–3.000 karakter. Kirim ulang detail masalah."); return; }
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
}
