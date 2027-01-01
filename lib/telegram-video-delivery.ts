import { fetchWithRetry } from "@/lib/universal-provider-engine";
import { createVideoShareToken } from "@/lib/video-share-token";
import { readSylnVideo, storeSylnVideo } from "@/lib/video-result-storage";

const TELEGRAM_TEMP_BUCKET = "universeai-results";
const TELEGRAM_MAX_VIDEO_BYTES = 40 * 1024 * 1024;
const SYLN_MAX_VIDEO_BYTES = 300 * 1024 * 1024;

async function removeTelegramTempFile(db: any, job: any, options: any) {
  const path = String(options._kazama_telegram_temp_storage_path || "");
  if (!path) return options;
  const { error } = await db.storage.from(TELEGRAM_TEMP_BUCKET).remove([path]);
  if (error) {
    console.warn("[KAZAMA] Temporary Telegram video cleanup deferred", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return options;
  }
  const next = { ...options };
  delete next._kazama_telegram_temp_storage_path;
  delete next._kazama_telegram_temp_storage_created_at;
  await db.from("generation_jobs").update({ generation_options: next })
    .eq("id", job.id).eq("user_id", job.user_id);
  return next;
}

async function fetchAllowedPosbotVideo(initialUrl: URL) {
  let target = initialUrl;
  for (let redirect = 0; redirect <= 5; redirect++) {
    const host = target.hostname.toLowerCase();
    if (target.protocol !== "https:" || target.username || target.password ||
        !(host === "cdn.posbot.web.id" || host.endsWith(".posbot.web.id"))) {
      throw new Error("Unsafe result URL");
    }
    const response = await fetchWithRetry(target.toString(), { cache: "no-store", redirect: "manual" }, {
      attempts: 3, timeoutMs: 60000, baseDelayMs: 1200
    });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (!location || redirect === 5) throw new Error("Video redirect unavailable");
    target = new URL(location, target);
  }
  throw new Error("Video redirect unavailable");
}

async function readBoundedVideo(body: ReadableStream<Uint8Array>, maxBytes: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { tooLarge: true, bytes: new Uint8Array(0) };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { tooLarge: false, bytes };
}

async function sendLargeVideoLink(db: any, job: any, options: any, chatId: number) {
  if (options._kazama_telegram_large_link_sent_at) return true;
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
  if (!token) throw new Error("Telegram bot unavailable");
  const access = createVideoShareToken(String(job.id), String(job.user_id));
  const link = "https://kazamaai.my.id/api/studio/result?id=" + encodeURIComponent(String(job.id)) + "&access=" + encodeURIComponent(access);
  const downloadLink = link + "&download=1";
  const sent = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: "✅ Video kamu sudah selesai dibuat. File tersimpan di Syln. Pilih untuk memutar atau mengunduh:",
      reply_markup: { inline_keyboard: [[{ text: "▶ PUTAR VIDEO", url: link }], [{ text: "⬇ UNDUH FILE", url: downloadLink }]] },
      disable_web_page_preview: false
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30000)
  });
  const data = await sent.json().catch(() => ({}));
  if (!sent.ok || !data.ok) throw new Error("KAZAMA result link delivery failed");
  const sentOptions = {
    ...options,
    _kazama_telegram_large_link_sent_at: new Date().toISOString(),
    _kazama_telegram_delivery_method: "kazama_secure_link"
  };
  delete sentOptions._kazama_telegram_delivery_claimed_at;
  const { error } = await db.from("generation_jobs").update({ generation_options: sentOptions })
    .eq("id", job.id).eq("user_id", job.user_id);
  if (error) throw error;
  const progressMessageId = Number(options._kazama_telegram_progress_message_id || 0);
  if (progressMessageId) {
    await fetch("https://api.telegram.org/bot" + token + "/editMessageText", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: progressMessageId,
        text: "✅ " + String(job.model || "KAZAMA AI") + " · 100%\nVideo selesai. Link hasil KAZAMA sudah dikirim."
      }),
      cache: "no-store"
    }).catch(() => null);
  }
  return true;
}

export async function deliverTelegramVideo(db: any, job: any, videoUrl: string) {
  let options = job?.generation_options && typeof job.generation_options === "object" && !Array.isArray(job.generation_options)
    ? { ...job.generation_options } : {};

  // A previously confirmed Telegram delivery must never be sent twice.
  // If cleanup failed after delivery, a later monitor pass retries only the file deletion.
  if (options._kazama_telegram_video_sent_at || options._kazama_telegram_large_link_sent_at) {
    await removeTelegramTempFile(db, job, options);
    return true;
  }

  // Avoid hammering an unavailable source file from both the progress monitor and cleanup worker.
  if (options.persistence_terminal === true || options._kazama_telegram_delivery_terminal === true) return false;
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

  const claimedOptions = { ...options, _kazama_telegram_delivery_claimed_at: new Date().toISOString() };
  const staleClaimCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const claim = await db.from("generation_jobs").update({ generation_options: claimedOptions })
    .eq("id", job.id).eq("user_id", job.user_id)
    .or("generation_options->>_kazama_telegram_delivery_claimed_at.is.null,generation_options->>_kazama_telegram_delivery_claimed_at.lt." + staleClaimCutoff)
    .is("generation_options->>_kazama_telegram_video_sent_at", null)
    .select("id").maybeSingle();
  if (!claim.data?.id) return false;

  let sourceHttpStatus = 0;
  try {
    let tempPath = String(options._kazama_telegram_temp_storage_path || "");
    let type = "video/mp4";

    // Reuse the canonical Syln result when the background monitor already
    // persisted it. This avoids downloading the same completed video twice.
    if (!tempPath && options.syln_result_path) {
      const storedMeta = await readSylnVideo(String(options.syln_result_path), "bytes=0-0");
      if (storedMeta) {
        const totalFromRange = Number((storedMeta.contentRange || "").split("/").pop() || 0);
        const storedSize = Number(options.syln_result_size || totalFromRange || 0);
        if (storedSize > TELEGRAM_MAX_VIDEO_BYTES) return await sendLargeVideoLink(db, job, options, chatId);
        const stored = await readSylnVideo(String(options.syln_result_path));
        if (!stored || !stored.body.byteLength) throw new Error("Stored Syln video unavailable");
        const bytes = new Uint8Array(stored.body);
        if (bytes.byteLength > TELEGRAM_MAX_VIDEO_BYTES) return await sendLargeVideoLink(db, job, options, chatId);
        type = String(stored.contentType || "video/mp4").split(";")[0].toLowerCase();
        const extension = type === "video/webm" ? "webm" : type === "video/quicktime" ? "mov" : "mp4";
        tempPath = String(job.id) + "/telegram-temp/" + crypto.randomUUID() + "." + extension;
        const { error: uploadError } = await db.storage.from(TELEGRAM_TEMP_BUCKET).upload(tempPath, Buffer.from(bytes), {
          contentType: type.startsWith("video/") ? type : "video/mp4",
          upsert: false,
          cacheControl: "3600"
        });
        if (uploadError) throw uploadError;
        options = {
          ...options,
          _kazama_telegram_delivery_claimed_at: claimedOptions._kazama_telegram_delivery_claimed_at,
          _kazama_telegram_temp_storage_path: tempPath,
          _kazama_telegram_temp_storage_created_at: new Date().toISOString()
        };
        const { error: saveTempError } = await db.from("generation_jobs").update({ generation_options: options })
          .eq("id", job.id).eq("user_id", job.user_id);
        if (saveTempError) {
          await db.storage.from(TELEGRAM_TEMP_BUCKET).remove([tempPath]).catch(() => undefined);
          throw saveTempError;
        }
        job.generation_options = options;
      }
    }

    // Reuse a previously staged file after a failed Telegram attempt.
    if (!tempPath) {
      const parsed = new URL(videoUrl);
      const allowedHost = (host: string) => host === "cdn.posbot.web.id" || host.endsWith(".posbot.web.id");
      if (parsed.protocol !== "https:" || !allowedHost(parsed.hostname.toLowerCase())) throw new Error("Unsafe result URL");
      let effectiveVideoUrl = parsed.toString();
      let media = await fetchAllowedPosbotVideo(parsed);
      sourceHttpStatus = media.status;

      // A completed task may publish its downloadable file a little later.
      // Recheck the task status several times and refresh the URL before giving up.
      if (media.status === 404 && job.provider_job_id) {
        await media.body?.cancel().catch(() => undefined);
        const apiKey = String(process.env.POSBOT_API_KEY || "").trim();
        if (apiKey) {
          const extractUrl = (value: any): string => {
            const candidates = [
              value?.result_url, value?.video_url, value?.output_url, value?.download_url, value?.file_url, value?.url,
              value?.result?.url, value?.result?.video_url, value?.result?.result_url,
              value?.output?.url, value?.output?.video_url,
              value?.data?.result_url, value?.data?.video_url, value?.data?.output_url, value?.data?.url,
              value?.data?.result?.url, value?.data?.result?.video_url, value?.data?.output?.url,
              value?.job?.result_url, value?.job?.video_url, value?.job?.result?.url,
              value?.data?.job?.result_url, value?.data?.job?.video_url, value?.data?.job?.result?.url
            ];
            return String(candidates.find((item) => typeof item === "string" && /^https:\/\//i.test(item)) || "");
          };
          for (let refreshAttempt = 0; refreshAttempt < 3 && media.status === 404; refreshAttempt++) {
            if (refreshAttempt > 0) await new Promise((resolve) => setTimeout(resolve, 1500 * refreshAttempt));
            for (const endpoint of ["/status/"]) {
              try {
                const refreshed = await fetchWithRetry(
                  "https://api.posbot.web.id/api/v1" + endpoint + encodeURIComponent(String(job.provider_job_id)),
                  { headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" }, cache: "no-store" },
                  { attempts: 2, timeoutMs: 20000, baseDelayMs: 1000 }
                );
                if (!refreshed.ok) continue;
                const payload = await refreshed.json().catch(() => ({}));
                const freshUrl = extractUrl(payload);
                if (!freshUrl) continue;
                const freshParsed = new URL(freshUrl);
                if (freshParsed.protocol !== "https:" || !allowedHost(freshParsed.hostname.toLowerCase())) continue;
                effectiveVideoUrl = freshParsed.toString();
                media = await fetchAllowedPosbotVideo(freshParsed);
                sourceHttpStatus = media.status;
                if (media.status !== 404) break;
                await media.body?.cancel().catch(() => undefined);
              } catch {
                // Try the alternate status endpoint, then retry after a short delay.
              }
            }
          }
        }
      }
      const finalHost = new URL(media.url || effectiveVideoUrl).hostname.toLowerCase();
      if (!allowedHost(finalHost)) {
        await media.body?.cancel().catch(() => undefined);
        throw new Error("Video download redirected to an untrusted host");
      }
      if (!media.ok || !media.body) throw new Error("Video download failed (HTTP " + media.status + ")");
      if (effectiveVideoUrl !== parsed.toString()) {
        const refreshedOptions = { ...options, provider_result_url: effectiveVideoUrl };
        const { error: refreshedSaveError } = await db.from("generation_jobs").update({ result_url: effectiveVideoUrl, generation_options: refreshedOptions })
          .eq("id", job.id).eq("user_id", job.user_id);
        if (refreshedSaveError) throw refreshedSaveError;
        options = refreshedOptions;
      }
      type = String(media.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!(type.startsWith("video/") || type === "application/octet-stream")) throw new Error("Invalid video file");
      const declaredLength = Number(media.headers.get("content-length") || 0);
      if (declaredLength > SYLN_MAX_VIDEO_BYTES) {
        await media.body?.cancel().catch(() => undefined);
        throw new Error("Video melebihi batas penyimpanan Syln 300 MB.");
      }
      const bounded = await readBoundedVideo(media.body, SYLN_MAX_VIDEO_BYTES);
      if (bounded.tooLarge) throw new Error("Video melebihi batas penyimpanan Syln 300 MB.");
      const bytes = bounded.bytes;
      if (!bytes.byteLength) throw new Error("Empty video file");

      // Syln is the required canonical store. Never deliver a result before
      // both the object upload and its database pointer are confirmed.
      const saved = await storeSylnVideo(String(job.id), bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), type);
      options = { ...options, syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size, _kazama_syln_saved_at: new Date().toISOString() };
      const { error: sylnMetaError } = await db.from("generation_jobs").update({ generation_options: options })
        .eq("id", job.id).eq("user_id", job.user_id);
      if (sylnMetaError) throw sylnMetaError;
      job.generation_options = options;

      // Large Telegram videos use the secure KAZAMA link, which now reads Syln.
      if (bytes.byteLength > TELEGRAM_MAX_VIDEO_BYTES) return await sendLargeVideoLink(db, job, options, chatId);

      const extension = type === "video/webm" ? "webm" : type === "video/quicktime" ? "mov" : "mp4";
      tempPath = String(job.id) + "/telegram-temp/" + crypto.randomUUID() + "." + extension;
      const { error: uploadError } = await db.storage.from(TELEGRAM_TEMP_BUCKET).upload(tempPath, Buffer.from(bytes), {
        contentType: type.startsWith("video/") ? type : "video/mp4",
        upsert: false,
        cacheControl: "3600"
      });
      if (uploadError) throw uploadError;

      options = {
        ...options,
        _kazama_telegram_delivery_claimed_at: claimedOptions._kazama_telegram_delivery_claimed_at,
        _kazama_telegram_temp_storage_path: tempPath,
        _kazama_telegram_temp_storage_created_at: new Date().toISOString()
      };
      const { error: saveTempError } = await db.from("generation_jobs").update({ generation_options: options })
        .eq("id", job.id).eq("user_id", job.user_id);
      if (saveTempError) {
        await db.storage.from(TELEGRAM_TEMP_BUCKET).remove([tempPath]).catch(() => undefined);
        throw saveTempError;
      }
      job.generation_options = options;
    }

    const { data: staged, error: stagedError } = await db.storage.from(TELEGRAM_TEMP_BUCKET).download(tempPath);
    if (stagedError || !staged) throw stagedError || new Error("Temporary video unavailable");
    const bytes = await staged.arrayBuffer();
    type = String(staged.type || type || "video/mp4").split(";")[0].toLowerCase();
    if (!bytes.byteLength) throw new Error("Empty staged video file");
    if (!options.syln_result_path) {
      const saved = await storeSylnVideo(String(job.id), bytes, type);
      options = { ...options, syln_result_path: saved.path, syln_result_content_type: saved.contentType, syln_result_size: saved.size, _kazama_syln_saved_at: new Date().toISOString() };
      const { error: sylnMetaError } = await db.from("generation_jobs").update({ generation_options: options })
        .eq("id", job.id).eq("user_id", job.user_id);
      if (sylnMetaError) throw sylnMetaError;
      job.generation_options = options;
    }
    if (bytes.byteLength > TELEGRAM_MAX_VIDEO_BYTES) {
      const linked = await sendLargeVideoLink(db, job, options, chatId);
      if (linked) await removeTelegramTempFile(db, job, options);
      return linked;
    }

    const token = String(process.env.TELEGRAM_BOT_TOKEN || "");
    if (!token) throw new Error("Telegram bot unavailable");
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", "VIDEO SELESAI · " + String(job.model || "KAZAMA AI"));
    form.append("supports_streaming", "true");
    form.append("video", new Blob([bytes], { type: type.startsWith("video/") ? type : "video/mp4" }), "kazama-video.mp4");
    const access = createVideoShareToken(String(job.id), String(job.user_id));
    const resultLink = "https://kazamaai.my.id/api/studio/result?id=" + encodeURIComponent(String(job.id)) + "&access=" + encodeURIComponent(access);
    form.append("reply_markup", JSON.stringify({ inline_keyboard: [[{ text: "⬇ UNDUH FILE", url: resultLink + "&download=1" }]] }));
    const sent = await fetch("https://api.telegram.org/bot" + token + "/sendVideo", {
      method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(180000)
    });
    const sentData = await sent.json().catch(() => ({}));
    if (!sent.ok || !sentData.ok) {
      // The canonical result is already saved in Syln. Fall back immediately
      // to authenticated KAZAMA playback/download links if Telegram rejects upload.
      return await sendLargeVideoLink(db, job, options, chatId);
    }

    const sentOptions = {
      ...options,
      _kazama_telegram_video_sent_at: new Date().toISOString(),
      _kazama_video_storage_state: "temporary_telegram_delivery_confirmed"
    };
    delete sentOptions._kazama_telegram_delivery_claimed_at;
    const { error: sentSaveError } = await db.from("generation_jobs").update({ generation_options: sentOptions })
      .eq("id", job.id).eq("user_id", job.user_id);
    if (sentSaveError) throw sentSaveError;

    const progressMessageId = Number(options._kazama_telegram_progress_message_id || 0);
    if (progressMessageId) {
      await fetch("https://api.telegram.org/bot" + token + "/editMessageText", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId, message_id: progressMessageId,
          text: "✅ " + String(job.model || "KAZAMA AI") + " · 100%\nVideo berhasil dikirim."
        }),
        cache: "no-store"
      }).catch(() => null);
    }

    // Delete only after Telegram confirms success and the sent marker is persisted.
    await removeTelegramTempFile(db, job, sentOptions);
    return true;
  } catch (error) {
    const failureCount = Math.max(0, Number(options._kazama_telegram_delivery_failures || 0)) + 1;
    const baseDelayMs = sourceHttpStatus === 404 ? 15 * 60 * 1000 : 5 * 60 * 1000;
    const retryDelayMs = Math.min(6 * 60 * 60 * 1000, baseDelayMs * (2 ** Math.min(5, failureCount - 1)));
    const terminalSourceFailure = sourceHttpStatus === 404 || sourceHttpStatus === 410 || ([401, 403].includes(sourceHttpStatus) && failureCount >= 3);
    const failedOptions = {
      ...options,
      _kazama_telegram_delivery_claimed_at: null,
      _kazama_telegram_delivery_error_at: new Date().toISOString(),
      _kazama_telegram_delivery_failures: failureCount,
      _kazama_telegram_delivery_terminal: terminalSourceFailure,
      _kazama_telegram_delivery_retry_after: terminalSourceFailure ? null : new Date(Date.now() + retryDelayMs).toISOString(),
      ...(terminalSourceFailure ? { persistence_terminal: true, persistence_terminal_status: sourceHttpStatus, persistence_terminal_at: new Date().toISOString(), persistence_terminal_reason: "source_unavailable" } : {})
    };
    await db.from("generation_jobs").update({ generation_options: failedOptions })
      .eq("id", job.id).eq("user_id", job.user_id);
    console.error("[KAZAMA] Telegram video delivery failed", { errorName: error instanceof Error ? error.name : "UnknownError", status: Number((error as any)?.status || 0) });
    return false;
  }
}
