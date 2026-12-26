import { createClient } from "@supabase/supabase-js";

type MonitorTopic = "activity" | "topup";

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Monitoring belum dikonfigurasi.");
  return createClient(url, key, { auth: { persistSession: false } });
}

export function maskMonitorName(value: unknown) {
  const words = String(value || "").trim().split(/\s+/).filter(Boolean);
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

function formatRupiah(value: unknown) {
  return "Rp" + Math.max(0, Math.floor(Number(value) || 0)).toLocaleString("id-ID");
}

async function monitorTarget(topic: MonitorTopic) {
  const db = adminDb();
  const columns = topic === "activity"
    ? "activity_group_chat_id,activity_group_thread_id"
    : "monitoring_group_chat_id,monitoring_group_thread_id";
  const { data, error } = await db.from("telegram_bot_config").select(columns).eq("id", 1).maybeSingle();
  if (error) throw error;
  const chatId = Number(topic === "activity" ? data?.activity_group_chat_id : data?.monitoring_group_chat_id);
  const threadId = Number(topic === "activity" ? data?.activity_group_thread_id : data?.monitoring_group_thread_id);
  if (!Number.isSafeInteger(chatId) || !chatId) return null;
  return { chatId, threadId: Number.isSafeInteger(threadId) && threadId > 0 ? threadId : 0 };
}

async function sendToTelegram(target: { chatId: number; threadId: number }, message: string) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
  if (!token) throw new Error("Bot Telegram belum dikonfigurasi.");
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: target.chatId,
      ...(target.threadId ? { message_thread_id: target.threadId } : {}),
      text: message,
      disable_web_page_preview: true
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error("Notifikasi Telegram belum dapat dikirim.");
}

export async function sendKazamaMonitorMessage(topic: MonitorTopic, message: string) {
  const target = await monitorTarget(topic);
  if (!target) return { sent: false, reason: "not_bound" };
  await sendToTelegram(target, message);
  return { sent: true };
}

export async function notifySuccessfulCasakuTopup(transactionId: string) {
  const target = await monitorTarget("topup");
  if (!target) return { sent: false, reason: "not_bound" };
  const db = adminDb();
  const claimedAt = new Date().toISOString();

  // Atomic compare-and-set: only one webhook/status poll can claim this paid order.
  const { data: order, error: claimError } = await db.from("casaku_payment_orders")
    .update({ monitoring_notified_at: claimedAt })
    .eq("transaction_id", transactionId)
    .eq("status", "paid")
    .not("credited_at", "is", null)
    .is("monitoring_notified_at", null)
    .select("user_id,amount_idr")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!order) return { sent: false, reason: "already_notified_or_not_paid" };

  // If profile lookup fails before any Telegram request, release the claim for a later retry.
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("display_name")
    .eq("id", order.user_id)
    .maybeSingle();
  if (profileError) {
    await db.from("casaku_payment_orders")
      .update({ monitoring_notified_at: null })
      .eq("transaction_id", transactionId)
      .eq("monitoring_notified_at", claimedAt);
    throw profileError;
  }

  const message = [
    "KAZAMA AI MONITORING",
    "TOPUP BERHASIL",
    "",
    "- Pengguna: " + maskMonitorName(profile?.display_name),
    "- Nominal: " + formatRupiah(order.amount_idr),
    "- Metode: QRIS",
    "- Status: Pembayaran berhasil"
  ].join("\n");

  // Keep the claim if Telegram returns an uncertain send result: this favors no duplicate
  // reports over retrying a message that Telegram may already have accepted.
  await sendToTelegram(target, message);
  return { sent: true };
}
