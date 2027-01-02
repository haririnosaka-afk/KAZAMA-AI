import { dbAdmin, telegram } from "./core";
import { isTelegramAdmin } from "./session";

export async function bindMonitoringGroup(chatId: number, telegramId: number, message: any): Promise<void> {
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
        return;
      }
      if (!(await isTelegramAdmin(telegramId))) {
        await reply("⚠️ Hanya akun admin KAZAMA AI yang boleh menghubungkan grup monitoring.");
        return;
      }
      if (!["creator", "administrator", "anonymous_admin"].includes(memberStatus)) {
        await reply("⚠️ Hanya admin grup yang boleh menghubungkan grup monitoring.");
        return;
      }
      try {
        const me = await telegram("getMe", {});
        const botId = Number(me?.result?.id || 0);
        const botMember = botId ? await telegram("getChatMember", { chat_id: chatId, user_id: botId }) : null;
        if (!["creator", "administrator"].includes(String(botMember?.result?.status || ""))) {
          await reply("⚠️ Jadikan @KazamaAIBot sebagai admin grup agar laporan monitoring bisa dikirim.");
          return;
        }
        const test = await telegram("sendMessage", {
          chat_id: chatId, ...(threadId ? { message_thread_id: threadId } : {}),
          text: "🔐 KAZAMA AI · Uji koneksi monitoring admin berhasil. Log generator akan dikirim ke grup ini."
        });
        if (!test?.ok) throw new Error("Pesan uji Telegram gagal.");
      } catch (error) {
        await reply("⚠️ Bot belum dapat mengirim pesan ke grup ini. Pastikan bot menjadi admin dan memiliki izin mengirim pesan.");
        return;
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
      return;
}

export async function bindActivityTopic(chatId: number, telegramId: number, message: any): Promise<void> {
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
        return;
      }
      if (!threadId) {
        await reply("⚠️ Perintah diterima, tetapi kamu mengirimnya di General. Buka topik 📋 KAZAMA AI | ACTIVITY CENTER, lalu kirim /bindactivity@KazamaAIBot di dalam topik tersebut.");
        return;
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
}
