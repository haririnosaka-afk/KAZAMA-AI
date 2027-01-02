import { after, NextRequest, NextResponse } from "next/server";
import { callbackMessageContext, customerSafeTelegramError, dbAdmin, telegram } from "./core";
import { isRequiredGroupMember, isTelegramAdmin, readFlow, saveFlow } from "./session";
import { say, sayVideoGenerator, showJoinRequired } from "./messaging";
import { handleCallback } from "./callbacks";
import { handleStartCommand } from "./start-flow";
import { handlePrivateMessage } from "./commands";
import { bindActivityTopic, bindMonitoringGroup } from "./group-binding";

export async function handleTelegramUpdate(req: NextRequest): Promise<NextResponse> {
  let chatId = 0;
  let telegramId = 0;
  const updateStartedAt = Date.now();
  try {
    const update = await req.json();
    const updateId = Number(update?.update_id || 0);
    // Clear the Telegram button spinner right away, before the dedupe database write.
    const earlyCallback = update?.callback_query;
    const earlyCallbackAckPromise = earlyCallback && Number(earlyCallback.message?.chat?.id || 0) && Number(earlyCallback.from?.id || 0) && !String(earlyCallback.id || "").startsWith("kazama-auto-")
      ? telegram("answerCallbackQuery", { callback_query_id: earlyCallback.id }).catch(error => {
          console.warn("[KAZAMA TELEGRAM] callback acknowledgement failed; continuing.", { errorName: error instanceof Error ? error.name : "UnknownError" });
        })
      : Promise.resolve();
    if (Number.isSafeInteger(updateId) && updateId > 0) {
      const { error: dedupeError } = await dbAdmin()
        .from("telegram_webhook_updates")
        .insert({ update_id: updateId });
      if (dedupeError?.code === "23505") {
        console.info("[KAZAMA TELEGRAM] duplicate update acknowledged without reprocessing", { updateId });
        return NextResponse.json({ ok: true, duplicate: true });
      }
      if (dedupeError) throw dedupeError;
    }
    console.info("[KAZAMA TELEGRAM] update parsed", {
      updateId: Number(update?.update_id || 0),
      updateType: update?.message ? "message" : update?.callback_query ? "callback_query" : "other",
      messageText: update?.message?.text ? String(update.message.text).slice(0, 32) : undefined
    });
    // Use the canonical public domain for internal KAZAMA API requests.
    const origin = "https://kazamaai.my.id";

    if (update.callback_query) {
      const callback = update.callback_query;
      chatId = Number(callback.message?.chat?.id || 0);
      const callbackTelegramId = Number(callback.from?.id || 0);
      const action = String(callback.data || "");
      const isSmlCallback = action.startsWith("kupe_");
      // Keep non-SML callback handling unchanged; isolate the relaxed acknowledgement to SML.
      telegramId = callbackTelegramId;
      // Acknowledge the tap while independent account/flow authorization checks run.
      // This removes avoidable serial Telegram + database round trips without skipping checks.
      const isAutomaticCallback = String(callback.id || "").startsWith("kazama-auto-");
      const callbackAckPromise = isAutomaticCallback ? Promise.resolve() : earlyCallbackAckPromise;
      if (!chatId || !callbackTelegramId) {
        await callbackAckPromise;
        return NextResponse.json({ ok: true });
      }
      const callbackMessageId = Number(callback.message?.message_id || 0);
      const isGroupChat = ["group", "supergroup"].includes(String(callback.message?.chat?.type || ""));
      const needsPosbotFlowValidation = /^(pb_restart|pb_refs_done|pb_remove_last|pb_back|pb_mode:|pb_ratio:|pb_skip_videos|pb_fps:|pb_duration:|pb_edit_prompt|pb_prompt_text|pb_prompt_file|pb_check_balance|pb_confirm|pb_retry|pb_check|pb_refs_list)/.test(action);
      const flowValidationPromise = needsPosbotFlowValidation ? readFlow(callbackTelegramId) : Promise.resolve(null);
      // Active generation status checks must never be blocked by a transient
      // membership lookup. Group access was already enforced before submission.
      const accessCheckPromise = isGroupChat
        ? isTelegramAdmin(callbackTelegramId)
        : action === "check_group" ? Promise.resolve(true)
        : (action === "kupe_check" || action === "pb_check")
          ? readFlow(callbackTelegramId).then(active => ["generating","reconciliation_required"].includes(String(active?.step||"")) && !!active?.job_id ? true : isRequiredGroupMember(callbackTelegramId))
          : isRequiredGroupMember(callbackTelegramId);
      const [, currentFlow, hasAccess] = await Promise.all([callbackAckPromise, flowValidationPromise, accessCheckPromise]);
      if (needsPosbotFlowValidation && (!currentFlow || currentFlow.provider !== "posbot")) {
        await sayVideoGenerator(chatId, "Sesi berakhir. Mulai lagi untuk membuat video.", { inline_keyboard: [[{ text: "Mulai Lagi", callback_data: "open_video" }]] });
        return NextResponse.json({ ok: true });
      }
      if (isGroupChat && !hasAccess) {
        // Ignore every group button tap from non-admins, including stale menus and topic buttons.
        // Group authorization remains mandatory.
        return NextResponse.json({ ok: true });
      } else if (!isGroupChat && action !== "check_group" && !hasAccess) {
        try { await telegram("deleteMessage", { chat_id: chatId, message_id: callbackMessageId }); } catch {}
        await showJoinRequired(chatId);
      } else if ((isSmlCallback && (action === "kupe_confirm" || action === "kupe_check")) || (!isSmlCallback && (action === "pb_confirm" || action === "pb_retry" || action === "pb_check"))) {
        after(async () => {
          await callbackMessageContext.run({ messageId: callbackMessageId }, async () => {
            try { await handleCallback(chatId, callbackTelegramId, origin, action, callback.from || {}); }
            catch (error) {
              console.error("[KAZAMA TELEGRAM] background action failed.", { errorName: error instanceof Error ? error.name : "UnknownError" });
              const rawError = error instanceof Error ? error.message : ""; const safeError = customerSafeTelegramError(rawError); const retryAction = isSmlCallback ? "kupe_check" : action === "pb_check" ? "pb_check" : "pb_retry"; await sayVideoGenerator(chatId, safeError, { inline_keyboard: [[{ text: isSmlCallback || action === "pb_check" ? "🔄 Periksa Status" : "Coba Lagi", callback_data: retryAction }], [{ text: "Pilih Model", callback_data: "open_video" }]] }).catch(() => {});
            }
          });
          const activeFlow=await readFlow(callbackTelegramId).catch(()=>null);
          if((isSmlCallback&&activeFlow?.provider==="kupe_sml"||!isSmlCallback&&activeFlow?.provider==="posbot")&&activeFlow.step==="generating"){
            const monitorStarted=Number(activeFlow.monitor_started_at||Date.now());
            const monitorAction=isSmlCallback?"kupe_check":"pb_check";
            // Renew the monitor lease instead of stopping after 30 minutes.
            // Long renders and persistence recovery must remain monitored until
            // the job reaches a terminal state or the user explicitly cancels it.
            // Refresh the resume lease on every monitor cycle. Repeated /start messages
             // cannot spawn parallel monitor chains; a crashed chain can be resumed
             // after its lease expires.
             await saveFlow(callbackTelegramId,chatId,{
               ...activeFlow,
               monitor_resume_at:Date.now(),
               ...(Date.now()-monitorStarted>=30*60*1000?{monitor_started_at:Date.now()}: {})
             }).catch(()=>{});
            await new Promise(resolve=>setTimeout(resolve,5000));
            const secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
            const nextUpdate={callback_query:{id:"kazama-auto-"+crypto.randomUUID(),data:monitorAction,from:callback.from||{},message:{message_id:callbackMessageId,chat:{id:chatId,type:"private"}}}};
            try{
              await fetch(origin+"/api/telegram/webhook",{method:"POST",headers:{"Content-Type":"application/json","x-telegram-bot-api-secret-token":secret},body:JSON.stringify(nextUpdate),cache:"no-store",signal:AbortSignal.timeout(15000)});
            }catch(error){console.warn("[KAZAMA TELEGRAM] automatic monitor continuation could not be queued.",{errorName:error instanceof Error?error.name:"UnknownError"});}
          }
        });
        return NextResponse.json({ ok: true });
      } else {
        // Keep the tapped button alive until the callback has progressed far enough
        // to send its replacement message. say() removes it only when a reply is ready.
        await callbackMessageContext.run({ messageId: callbackMessageId }, () => handleCallback(chatId, callbackTelegramId, origin, action, callback.from || {}));
      }
      console.info("[KAZAMA TELEGRAM] callback processed", { action: String(callback.data || ""), elapsedMs: Date.now() - updateStartedAt });
      return NextResponse.json({ ok: true });
    }

    const message = update.message;
    chatId = Number(message?.chat?.id || 0);
    telegramId = Number(message?.from?.id || 0);
    if (!chatId || !telegramId) return NextResponse.json({ ok: true });
    const text = String(message.text || message.caption || "").trim();

    const isGroupChat = ["group", "supergroup"].includes(String(message?.chat?.type || ""));
    // Keep Telegram's native "member joined" service notification visible in General.
    // Only skip bot command/account handling for this service update so it cannot emit
    // the unrelated "Akun Telegram belum siap" warning into the group.
    if (isGroupChat && Array.isArray(message.new_chat_members) && message.new_chat_members.length > 0) {
      return NextResponse.json({ ok: true });
    }
    if (isGroupChat && /^\/(start|menu)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      // Keep /start and /menu out of group chats entirely; use the bot in a private chat.
      return NextResponse.json({ ok: true });
    }
    if (isGroupChat && (text === "/bindmonitoring" || text.startsWith("/bindmonitoring@KazamaAIBot"))) {
      await bindMonitoringGroup(chatId, telegramId, message);
      return NextResponse.json({ ok: true });
    }

    if (isGroupChat && (text === "/bindactivity" || text.startsWith("/bindactivity@KazamaAIBot"))) {
      await bindActivityTopic(chatId, telegramId, message);
      return NextResponse.json({ ok: true });
    }

    if (isGroupChat) {
      // KAZAMA AI INFO is not a generator chat: ignore ordinary messages and all
      // commands other than the explicit group-binding commands handled above.
      // This prevents the private generator fallback prompt from replying in the group.
      return NextResponse.json({ ok: true });
    }

    if (/^\/(start|menu)(?:@KazamaAIBot)?(?:\s|$)/i.test(text)) {
      await handleStartCommand(chatId, telegramId, origin, message);
      console.info("[KAZAMA TELEGRAM] message processed", { command: text.startsWith("/") ? text.split(/\s/)[0] : "content" });
      return NextResponse.json({ ok: true });
    }

    await handlePrivateMessage(chatId, telegramId, origin, message);
    console.info("[KAZAMA TELEGRAM] message processed", { command: text.startsWith("/") ? text.split(/\s/)[0] : "content" });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Permintaan belum dapat diproses.";
    console.error("[KAZAMA TELEGRAM] request failed.", { errorName: error instanceof Error ? error.name : "UnknownError" });
    if (chatId) {
      try {
        const activeFlow = telegramId ? await readFlow(telegramId).catch(() => null) : null;
        const mappedMessage = customerSafeTelegramError(detail);
        const safeMessage = activeFlow?.provider === "kupe_sml" && activeFlow?.model_id === "seedance26_flash_vip"
          ? mappedMessage
          : activeFlow?.provider === "kupe_sml"
          ? "Permintaan video belum berhasil diproses. Periksa prompt dan referensi, lalu coba lagi. Jika masih gagal, hubungi admin KAZAMA AI."
          : activeFlow?.provider === "posbot" || (activeFlow?.provider !== "universeai" && /posbot/i.test(mappedMessage))
          ? "Permintaan video belum berhasil diproses. Periksa prompt dan referensi, lalu coba lagi. Jika masih gagal, hubungi admin KAZAMA AI."
          : mappedMessage;
        await say(chatId, "⚠️ " + safeMessage);
      } catch {}
    }
    return NextResponse.json({ ok: true });
  }
}
