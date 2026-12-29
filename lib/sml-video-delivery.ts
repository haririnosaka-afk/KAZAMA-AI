import { createSmlVideoShareToken } from "@/lib/sml-video-share-token";
import { readSylnVideo } from "@/lib/video-result-storage";

const TELEGRAM_MAX_VIDEO_BYTES = 50 * 1024 * 1024;

function shareLinks(jobId: string, userId: string) {
  const access = createSmlVideoShareToken(jobId, userId);
  const base = "https://kazamaai.my.id/api/studio/result?id=" + encodeURIComponent(jobId) + "&access=" + encodeURIComponent(access);
  return { play: base, download: base + "&download=1" };
}

/** Idempotently deliver a completed, already-persisted SML result to its linked Telegram account. */
export async function deliverSmlTelegramVideo(db: any, job: any) {
  let options = job?.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options)
    ? { ...job.generation_options } : {};
  if (options._kazama_telegram_video_sent_at || options._kazama_telegram_result_link_sent_at) return true;

  const retryAfter = Date.parse(String(options._kazama_telegram_delivery_retry_after || ""));
  if (Number.isFinite(retryAfter) && retryAfter > Date.now()) return false;

  let chatId = Number(options._kazama_telegram_chat_id || 0);
  if (!chatId) {
    const [{ data: linked }, { data: native }] = await Promise.all([
      db.from("telegram_account_links").select("telegram_user_id").eq("user_id", job.user_id).maybeSingle(),
      db.from("telegram_native_accounts").select("telegram_user_id").eq("user_id", job.user_id).maybeSingle()
    ]);
    chatId = Number(linked?.telegram_user_id || native?.telegram_user_id || 0);
  }
  if (!Number.isSafeInteger(chatId) || chatId <= 0) return false;

  const claimAt = new Date().toISOString();
  const staleClaim = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const claimed = { ...options, _kazama_telegram_delivery_claimed_at: claimAt, _kazama_telegram_chat_id: chatId };
  const claim = await db.from("generation_jobs").update({ generation_options: claimed })
    .eq("id", job.id).eq("user_id", job.user_id).eq("provider", "kupe_sml")
    .or("generation_options->>_kazama_telegram_delivery_claimed_at.is.null,generation_options->>_kazama_telegram_delivery_claimed_at.lt." + staleClaim)
    .is("generation_options->>_kazama_telegram_video_sent_at", null)
    .is("generation_options->>_kazama_telegram_result_link_sent_at", null)
    .select("id").maybeSingle();
  if (!claim.data?.id) return false;

  try {
    const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
    if (!token) throw new Error("Telegram delivery is not configured.");
    const key = String(options.syln_result_path || "");
    if (!key) throw new Error("Stored video is not ready.");
    const meta = await readSylnVideo(key, "bytes=0-0");
    if (!meta) throw new Error("Stored video is not available.");
    const rangeTotal = Number(String(meta.contentRange || "").split("/").pop() || 0);
    const size = Math.max(0, Number(options.syln_result_size || rangeTotal || 0));
    const links = shareLinks(String(job.id), String(job.user_id));

    if (size > TELEGRAM_MAX_VIDEO_BYTES) {
      const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: "✅ Video kamu sudah selesai dibuat dan tersimpan di KAZAMA AI. Pilih untuk memutar atau mengunduh:",
          reply_markup: { inline_keyboard: [[{ text: "▶ PUTAR VIDEO", url: links.play }, { text: "⬇ UNDUH FILE", url: links.download }]] }
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(30000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error("Telegram result link delivery failed.");
      const deliveredAt = new Date().toISOString();
      options = { ...claimed, _kazama_telegram_result_link_sent_at: deliveredAt, _kazama_telegram_video_sent_at: deliveredAt, _kazama_telegram_delivery_method: "kazama_secure_link" };
    } else {
      const stored = await readSylnVideo(key);
      if (!stored?.body?.byteLength || stored.body.byteLength > TELEGRAM_MAX_VIDEO_BYTES) throw new Error("Stored video is not available for Telegram delivery.");
      const contentType = String(stored.contentType || "video/mp4").split(";")[0].toLowerCase();
      const form = new FormData();
      form.append("chat_id", String(chatId));
      form.append("caption", "VIDEO SELESAI · " + String(job.model || "KAZAMA AI"));
      form.append("supports_streaming", "true");
      form.append("video", new Blob([stored.body], { type: contentType.startsWith("video/") ? contentType : "video/mp4" }), "kazama-video.mp4");
      form.append("reply_markup", JSON.stringify({ inline_keyboard: [[{ text: "▶ PUTAR VIDEO", url: links.play }, { text: "⬇ UNDUH FILE", url: links.download }]] }));
      const response = await fetch("https://api.telegram.org/bot" + token + "/sendVideo", {
        method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(180000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error("Telegram video delivery failed.");
      const deliveredAt = new Date().toISOString();
      options = { ...claimed, _kazama_telegram_video_sent_at: deliveredAt, _kazama_telegram_result_link_sent_at: deliveredAt, _kazama_telegram_delivery_method: "telegram_video" };
    }

    delete options._kazama_telegram_delivery_claimed_at;
    delete options._kazama_telegram_delivery_retry_after;
    const { error } = await db.from("generation_jobs").update({ generation_options: options })
      .eq("id", job.id).eq("user_id", job.user_id).eq("provider", "kupe_sml");
    if (error) throw error;
    return true;
  } catch (error) {
    const failures = Math.max(0, Number(options._kazama_telegram_delivery_failures || 0)) + 1;
    const delay = Math.min(6 * 60 * 60 * 1000, 60_000 * (2 ** Math.min(8, failures - 1)));
    const failed = {
      ...claimed,
      _kazama_telegram_delivery_claimed_at: null,
      _kazama_telegram_delivery_failures: failures,
      _kazama_telegram_delivery_error_at: new Date().toISOString(),
      _kazama_telegram_delivery_retry_after: new Date(Date.now() + delay).toISOString()
    };
    await db.from("generation_jobs").update({ generation_options: failed })
      .eq("id", job.id).eq("user_id", job.user_id).eq("provider", "kupe_sml");
    console.error("[KAZAMA] SML Telegram delivery deferred", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return false;
  }
}
