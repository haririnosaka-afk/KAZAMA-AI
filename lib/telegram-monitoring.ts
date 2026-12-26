import { createClient } from "@supabase/supabase-js";

type MonitorTopic = "activity" | "topup";

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Monitoring belum dikonfigurasi.");
  return createClient(url, key, { auth: { persistSession: false } });
}

export function maskMonitorName(value: unknown) {
  const words = String(value || "").trim().split(/\\s+/).filter(Boolean);
  if (!words.length) return "Pengguna";
  return words.map((word) => {
    const visible = word.length <= 3 ? word.slice(0, 1) : word.slice(0, 3);
    return visible + "****";
  }).join(" ");
}

export function formatMonitorDuration(value: unknown) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes && remainder) return minutes + " menit " + remainder + " detik";
  if (minutes) return minutes + " menit";
  return remainder + " detik";
}

export async function sendKazamaMonitorMessage(topic: MonitorTopic, message: string) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
  if (!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  const db = adminDb();
  const columns = topic === "activity"
    ? "activity_group_chat_id,activity_group_thread_id"
    : "monitoring_group_chat_id,monitoring_group_thread_id";
  const { data, error } = await db.from("telegram_bot_config").select(columns).eq("id", 1).maybeSingle();
  if (error) throw error;
  const chatId = Number(topic === "activity" ? data?.activity_group_chat_id : data?.monitoring_group_chat_id);
  const threadId = Number(topic === "activity" ? data?.activity_group_thread_id : data?.monitoring_group_thread_id);
  if (!Number.isSafeInteger(chatId) || !chatId) return { sent: false, reason: "not_bound" };
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      ...(Number.isSafeInteger(threadId) && threadId > 0 ? { message_thread_id: threadId } : {}),
      text: message,
      disable_web_page_preview: true
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error("Notifikasi Telegram belum dapat dikirim.");
  return { sent: true };
}
