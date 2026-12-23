export async function deliverTelegramVideo(db: any, job: any, videoUrl: string) {
  const options = job?.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options)
    ? { ...job.generation_options } : {};
  if (options._kazama_telegram_video_sent_at) return true;

  let chatId = Number(options._kazama_telegram_chat_id || 0);
  if (!chatId) {
    const [{ data: linked }, { data: native }] = await Promise.all([
      db.from("telegram_account_links").select("telegram_user_id").eq("user_id", job.user_id).maybeSingle(),
      db.from("telegram_native_accounts").select("telegram_user_id").eq("user_id", job.user_id).maybeSingle()
    ]);
    chatId = Number(linked?.telegram_user_id || native?.telegram_user_id || 0);
  }
  if (!Number.isSafeInteger(chatId) || chatId <= 0) return false;

  const claimedOptions = { ...options, _kazama_telegram_delivery_claimed_at: new Date().toISOString() };
  const claim = await db.from("generation_jobs").update({ generation_options: claimedOptions })
    .eq("id", job.id).eq("user_id", job.user_id)
    .is("generation_options->>_kazama_telegram_delivery_claimed_at", null)
    .is("generation_options->>_kazama_telegram_video_sent_at", null)
    .select("id").maybeSingle();
  if (!claim.data?.id) return false;

  try {
    const parsed = new URL(videoUrl);
    if (parsed.protocol !== "https:") throw new Error("Unsafe result URL");
    const media = await fetch(parsed.toString(), { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(180000) });
    if (!media.ok || !media.body) throw new Error("Video download failed");
    const type = String(media.headers.get("content-type") || "").split(";")[0].toLowerCase();
    if (!(type.startsWith("video/") || type === "application/octet-stream")) throw new Error("Invalid video file");
    const declaredLength = Number(media.headers.get("content-length") || 0);
    if (declaredLength > 50 * 1024 * 1024) throw new Error("Video too large");
    const bytes = await media.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 50 * 1024 * 1024) throw new Error("Video too large");

    const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
    if (!token) throw new Error("Telegram bot unavailable");
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", "VIDEO SELESAI · " + String(job.model || "KAZAMA AI"));
    form.append("supports_streaming", "true");
    form.append("video", new Blob([bytes], { type: type.startsWith("video/") ? type : "video/mp4" }), "kazama-video.mp4");
    const sent = await fetch("https://api.telegram.org/bot" + token + "/sendVideo", {
      method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(180000)
    });
    const sentData = await sent.json().catch(() => ({}));
    if (!sent.ok || !sentData.ok) throw new Error("Telegram delivery failed");

    const sentOptions = { ...claimedOptions, _kazama_telegram_video_sent_at: new Date().toISOString() };
    delete sentOptions._kazama_telegram_delivery_claimed_at;
    await db.from("generation_jobs").update({ generation_options: sentOptions }).eq("id", job.id).eq("user_id", job.user_id);

    const progressMessageId = Number(options._kazama_telegram_progress_message_id || 0);
    if (progressMessageId) {
      await fetch("https://api.telegram.org/bot" + token + "/editMessageText", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, message_id: progressMessageId, text: "✅ " + String(job.model || "KAZAMA AI") + " · 100%\nVideo berhasil dikirim." }),
        cache: "no-store"
      }).catch(() => null);
    }
    return true;
  } catch (error) {
    const failedOptions = { ...options, _kazama_telegram_delivery_claimed_at: null, _kazama_telegram_delivery_error_at: new Date().toISOString() };
    await db.from("generation_jobs").update({ generation_options: failedOptions }).eq("id", job.id).eq("user_id", job.user_id);
    console.error("[KAZAMA] Telegram video delivery failed", error);
    return false;
  }
}
