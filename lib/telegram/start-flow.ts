import { after } from "next/server";
import { dbAdmin, telegram, telegramProgressBar } from "./core";
import { claimMonitorResume, deleteTrackedMenu, ensureTelegramAccount, isRequiredGroupMember, readFlow, saveFlow, setCommands } from "./session";
import { sayVideoGenerator, showJoinRequired, showMenu } from "./messaging";
import { warmPosbotMenuData } from "./catalog";

export async function handleStartCommand(chatId: number, telegramId: number, origin: string, message: any): Promise<void> {
  const text = String(message.text || message.caption || "").trim();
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
  // Group access depends only on the Telegram ID. Start the check now so it
  // overlaps with account and flow reads instead of adding a serial round trip.
  const groupAccessPromise = isRequiredGroupMember(telegramId).catch(() => false);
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
  )) ? true : await groupAccessPromise;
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
      // Read the profile while the old menu is removed.
      const profilePromise = dbAdmin().from("profiles").select("email,balance,is_admin").eq("id", resolvedUserId).single();
      await deleteTrackedMenu(chatId);
      const { data: profile, error: profileError } = await profilePromise;
      if (profileError) throw profileError;
      await showMenu(chatId, telegramId, message.from || {}, resolvedUserId, false, { skipLookup: true, profile });
    }
  } else {
    if (!generationStillRunning) await deleteTrackedMenu(chatId);
    await showJoinRequired(chatId);
  }
  console.info("[KAZAMA TELEGRAM] /start menu ready", {
    elapsedMs: Date.now() - startStartedAt,
    accessGranted: hasGroupAccess
  });
}
