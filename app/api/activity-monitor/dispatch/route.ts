import { NextRequest, NextResponse } from "next/server";
import { deliverSmlTelegramVideo } from "@/lib/sml-video-delivery";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import {
  formatMonitoringTime,
  maskMonitoringName,
  monitoringDb,
  monitoringEventMessage,
  verifyMonitoringRequest
} from "@/lib/kazama-monitoring";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 55;

const TABLE = "kazama_monitoring_outbox";
const MAX_ATTEMPTS = 8;
const ACTIVITY_FINAL_GENERATION_STATES = new Set(["succeeded", "failed", "blocked"]);

async function loadLabels(db: any, rows: any[]) {
  const ids = [...new Set(rows.flatMap((row) => {
    const payload = row.payload || {};
    return [payload.user_id, payload.affiliate_user_id].filter(Boolean).map(String);
  }))];
  if (!ids.length) return {};
  const [profiles, native, linked] = await Promise.all([
    db.from("profiles").select("id,display_name").in("id", ids),
    db.from("telegram_native_accounts").select("user_id,telegram_username").in("user_id", ids),
    db.from("telegram_account_links").select("user_id,telegram_username").in("user_id", ids)
  ]);
  if (profiles.error || native.error || linked.error) throw new Error("Account labels unavailable");
  const profileMap = new Map((profiles.data || []).map((item: any) => [String(item.id), String(item.display_name || "")]));
  const telegramMap = new Map<string, string>();
  for (const item of [...(native.data || []), ...(linked.data || [])]) {
    const id = String(item.user_id || "");
    if (id && !telegramMap.has(id) && item.telegram_username) telegramMap.set(id, "@" + String(item.telegram_username).replace(/^@/, ""));
  }
  const result: Record<string, string> = {};
  for (const id of ids) result[id] = maskMonitoringName(profileMap.get(id) || telegramMap.get(id) || "");
  return result;
}

async function notifyCustomerGenerationFailure(db: any, row: any) {
  const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
  const userId = String(payload.user_id || "");
  const jobId = String(row.source_id || payload.job_id || "");
  if (!userId || !jobId) return;
  const title = "Video gagal diproses";
  const message = "Video " + String(payload.model || payload.model_id || "KAZAMA AI") + " belum berhasil diproses. Silakan periksa riwayat aktivitas. ID riwayat: " + jobId;
  const { data, error } = await db.from("notifications").select("id").eq("user_id", userId).eq("title", title).eq("message", message).limit(1).maybeSingle();
  if (error) throw error;
  if (data?.id) return;
  const { error: insertError } = await db.from("notifications").insert({ user_id: userId, title, message, kind: "system" });
  if (insertError) throw insertError;
}

async function sendToTelegram(token: string, chatId: number, threadId: number, text: string) {
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_thread_id: threadId,
      text,
      disable_web_page_preview: true
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(12000)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error("Telegram delivery failed");
  return Number(result?.result?.message_id || 0);
}

export async function POST(request: NextRequest) {
  if (!verifyMonitoringRequest(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const db = monitoringDb();
    const now = new Date();
    const nowIso = now.toISOString();
    const staleCutoff = new Date(now.getTime() - 5 * 60 * 1000).toISOString();

    await db.from(TABLE)
      .update({ delivery_status: "failed", next_attempt_at: nowIso, last_error: "Percobaan pengiriman sebelumnya terhenti.", updated_at: nowIso })
      .eq("delivery_status", "sending")
      .lt("updated_at", staleCutoff);

    const [configResult, namesResult, rowsResult] = await Promise.all([
      db.from("telegram_bot_config")
        .select("activity_group_chat_id,activity_group_thread_id,monitoring_group_chat_id,monitoring_group_thread_id")
        .eq("id", 1).maybeSingle(),
      db.from("model_display_name_settings").select("model_id,display_name"),
      db.from(TABLE)
        .select("id,event_key,event_type,target_topic,source_id,payload,delivery_status,attempt_count,created_at,next_attempt_at")
        .in("delivery_status", ["pending", "failed"])
        .lte("next_attempt_at", nowIso)
        .lt("attempt_count", MAX_ATTEMPTS)
        .order("created_at", { ascending: true })
        .limit(25)
    ]);
    if (configResult.error || namesResult.error || rowsResult.error) throw new Error("Monitoring queue unavailable");

    const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
    const config: any = configResult.data || {};
    const rows: any[] = rowsResult.data || [];
    const [userLabels] = await Promise.all([loadLabels(db, rows)]);
    const modelNames = Object.fromEntries((namesResult.data || []).map((item: any) => [String(item.model_id), String(item.display_name)]));
    let sent = 0;
    let failed = 0;

    for (const row of rows) {
      const claimTime = new Date().toISOString();
      const { data: claimed, error: claimError } = await db.from(TABLE)
        .update({
          delivery_status: "sending",
          attempt_count: Number(row.attempt_count || 0) + 1,
          updated_at: claimTime,
          last_error: null
        })
        .eq("id", row.id)
        .eq("delivery_status", row.delivery_status)
        .lte("next_attempt_at", claimTime)
        .select("id")
        .maybeSingle();
      if (claimError || !claimed) continue;

      try {
        const isActivity = row.target_topic === "activity";
        const eventType = String(row.event_type || "");
        if (eventType === "generation_failed") await notifyCustomerGenerationFailure(db, row);
        if (isActivity && eventType.startsWith("generation_")) {
          const generationState = eventType.slice("generation_".length).toLowerCase();
          if (!ACTIVITY_FINAL_GENERATION_STATES.has(generationState)) {
            // Activity Center is a final-outcome feed. Mark intermediate lifecycle
            // events as consumed so old queued rows are not retried or sent later.
            const skippedAt = new Date().toISOString();
            const { error: skipError } = await db.from(TABLE).update({
              delivery_status: "sent",
              sent_at: skippedAt,
              telegram_message_id: null,
              last_error: null,
              updated_at: skippedAt
            }).eq("id", row.id).eq("delivery_status", "sending");
            if (skipError) throw new Error("Intermediate activity event could not be closed");
            continue;
          }
        }
        if (!token) throw new Error("Telegram unavailable");
        const chatId = Number(isActivity ? config.activity_group_chat_id : config.monitoring_group_chat_id);
        const threadId = Number(isActivity ? config.activity_group_thread_id : config.monitoring_group_thread_id);
        if (!Number.isSafeInteger(chatId) || chatId === 0 || !Number.isSafeInteger(threadId) || threadId <= 0) {
          throw new Error("Telegram destination unavailable");
        }
        const message = monitoringEventMessage(row, userLabels, modelNames);
        const messageId = await sendToTelegram(token, chatId, threadId, message);
        const sentAt = new Date().toISOString();
        const { error: saveError } = await db.from(TABLE).update({
          delivery_status: "sent",
          sent_at: sentAt,
          telegram_message_id: messageId || null,
          last_error: null,
          updated_at: sentAt
        }).eq("id", row.id).eq("delivery_status", "sending");
        if (saveError) throw new Error("Delivery state could not be saved");
        sent++;
      } catch {
        const attempt = Number(row.attempt_count || 0) + 1;
        const delayMinutes = Math.min(360, 2 ** Math.min(attempt, 8));
        const retryAt = new Date(Date.now() + delayMinutes * 60 * 1000).toISOString();
        await db.from(TABLE).update({
          delivery_status: "failed",
          next_attempt_at: retryAt,
          last_error: "Pengiriman Telegram gagal. Sistem akan mencoba kembali.",
          updated_at: new Date().toISOString()
        }).eq("id", row.id).eq("delivery_status", "sending");
        failed++;
      }
    }

    // Durable retry lane for completed Telegram-originated SML jobs. This runs
    // from the existing minute cron, so delivery does not depend on an open
    // browser or an active Telegram progress message.
    const { data: pendingVideoJobs, error: videoJobsError } = await db.from("generation_jobs")
      .select("id,user_id,model,status,result_url,generation_options")
      .eq("provider", "kupe_sml")
      .eq("source", "telegram")
      .eq("status", "succeeded")
      .is("generation_options->>_kazama_telegram_video_sent_at", null)
      .is("generation_options->>_kazama_telegram_result_link_sent_at", null)
      .or("generation_options->>_kazama_telegram_delivery_retry_after.is.null,generation_options->>_kazama_telegram_delivery_retry_after.lte." + nowIso)
      .order("created_at", { ascending: true })
      .limit(100);
    if (videoJobsError) throw new Error("Video delivery queue unavailable");
    let videoSent = 0;
    let videoChecked = 0;
    for (const job of (pendingVideoJobs || []).filter((item: any) => item.generation_options?.persistence_terminal !== true).slice(0, 10)) {
      videoChecked++;
      if (await deliverSmlTelegramVideo(db, job)) videoSent++;
    }
    // Durable retry lane for completed Telegram-originated POSBOT jobs.
    // This covers a failed send after the job already reached succeeded state.
    const { data: pendingPosbotJobs, error: posbotJobsError } = await db.from("generation_jobs")
      .select("id,user_id,provider_job_id,model,status,result_url,generation_options")
      .eq("provider", "posbot")
      .eq("source", "telegram")
      .eq("status", "succeeded")
      .is("generation_options->>_kazama_telegram_video_sent_at", null)
      .is("generation_options->>_kazama_telegram_large_link_sent_at", null)
      .or("generation_options->>_kazama_telegram_delivery_retry_after.is.null,generation_options->>_kazama_telegram_delivery_retry_after.lte." + nowIso)
      .order("created_at", { ascending: true })
      .limit(100);
    if (posbotJobsError) throw new Error("Video delivery queue unavailable");
    for (const job of (pendingPosbotJobs || []).filter((item: any) => item.generation_options?.persistence_terminal !== true).slice(0, 10)) {
      videoChecked++;
      if (await deliverTelegramVideo(db, job, String(job.result_url || ""))) videoSent++;
    }

    return NextResponse.json({
      ok: true,
      processed: sent + failed,
      sent,
      failed,
      video_deliveries_checked: videoChecked,
      video_deliveries_sent: videoSent,
      checked_at: formatMonitoringTime(new Date().toISOString())
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Monitoring dispatcher belum dapat memproses antrean." }, { status: 500 });
  }
}
