import { randomBytes } from "node:crypto";
import { isVideoSessionExpired } from "@/lib/telegram-video-generator";
import { dbAdmin, isKazamaAdmin, telegram, type Flow } from "./core";

export async function rememberMenuMessage(chatId: number, messageId: number) {
  try {
    const { error } = await dbAdmin().from("telegram_menu_messages").upsert({ chat_id: chatId, message_id: messageId, updated_at: new Date().toISOString() }, { onConflict: "chat_id" });
    if (error) console.error("[KAZAMA TELEGRAM] menu tracking failed.");
  } catch (error) { console.error("[KAZAMA TELEGRAM] menu tracking unavailable.", { errorName: error instanceof Error ? error.name : "UnknownError" }); }
}
export async function deleteTrackedMenu(chatId: number) {
  try {
    const db = dbAdmin();
    const { data } = await db.from("telegram_menu_messages").select("message_id").eq("chat_id", chatId).maybeSingle();
    const messageId = Number(data?.message_id || 0);
    // Remove the Telegram message and the tracking row at the same time.
    await Promise.all([
      messageId ? telegram("deleteMessage", { chat_id: chatId, message_id: messageId }).catch(() => { console.warn("[KAZAMA TELEGRAM] old menu cleanup deferred."); }) : Promise.resolve(),
      db.from("telegram_menu_messages").delete().eq("chat_id", chatId)
    ]);
  } catch (error) { console.error("[KAZAMA TELEGRAM] old menu cleanup failed.", { errorName: error instanceof Error ? error.name : "UnknownError" }); }
}
let requiredGroupConfigCache: { data: any; expiresAt: number } | null = null;
export async function requiredGroupConfig() {
  if (requiredGroupConfigCache && Date.now() < requiredGroupConfigCache.expiresAt) return requiredGroupConfigCache.data;
  const { data, error } = await dbAdmin().from("telegram_bot_config").select("required_group_chat_id,required_group_title,required_group_invite_link").eq("id", 1).maybeSingle();
  if (error) throw error;
  requiredGroupConfigCache = { data: data || null, expiresAt: Date.now() + 20_000 };
  return requiredGroupConfigCache.data;
}
const groupMembershipCache = new Map<string, { isMember: boolean; expiresAt: number }>();
const groupAdminBypassCache = new Map<number, { isAdmin: boolean; expiresAt: number }>();
async function isAdminForGroupBypass(telegramId: number) {
  const cached = groupAdminBypassCache.get(telegramId);
  if (cached && cached.expiresAt > Date.now()) return cached.isAdmin;
  let isAdmin = false;
  try {
    isAdmin = await isTelegramAdmin(telegramId);
  } catch {
    isAdmin = false;
  }
  groupAdminBypassCache.set(telegramId, { isAdmin, expiresAt: Date.now() + 5 * 60_000 });
  return isAdmin;
}
export async function isRequiredGroupMember(telegramId: number, forceRefresh = false) {
  const config = await requiredGroupConfig();
  const groupId = Number(config?.required_group_chat_id || 0);
  if (!groupId) return true;
  const cacheKey = String(groupId) + ":" + String(telegramId);
  const cached = groupMembershipCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() && cached.isMember) return true;
  // Admins never need to join the required group.
  if (await isAdminForGroupBypass(telegramId)) return true;
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.isMember;
  try {
    const result = await telegram("getChatMember", { chat_id: groupId, user_id: telegramId });
    const member = result.result || {};
    const isMember = ["creator", "administrator", "member"].includes(String(member.status || "")) || (String(member.status || "") === "restricted" && member.is_member === true);
    groupMembershipCache.set(cacheKey, { isMember, expiresAt: Date.now() + (isMember ? 10 * 60_000 : 30_000) });
    return isMember;
  } catch (error) { console.error("[KAZAMA TELEGRAM] group membership check failed.", { errorName: error instanceof Error ? error.name : "UnknownError" }); return false; }
}

export async function isTelegramAdmin(telegramId: number) {
  // Group members who have not started the bot do not have a KAZAMA account yet.
  // Treat them as non-admins instead of throwing into the webhook's group reply handler.
  let userId = "";
  try {
    userId = await telegramUserId(telegramId);
  } catch (error) {
    if (error instanceof Error && error.message === "Akun Telegram belum siap. Ketik /start terlebih dahulu.") {
      return false;
    }
    throw error;
  }
  const { data: profile, error } = await dbAdmin()
    .from("profiles")
    .select("email,is_admin")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return isKazamaAdmin(profile);
}


// Keep Telegram-to-KAZAMA account resolution warm between menu taps.
const telegramUserCache = new Map<number, { userId: string; expiresAt: number }>();

function randomPassword() {
  return randomBytes(32).toString("hex") + "Aa1!";
}

export async function ensureTelegramAccount(telegramUserId: number, from: any, chatId: number, referralCode?: string) {
  const displayName = [String(from?.first_name || ""), String(from?.last_name || "")]
    .filter(Boolean).join(" ").slice(0, 120);

  // Resolve the authoritative account mapping from the database on /start.
  // A stale process cache must never send new jobs to a previous profile.
  const db = dbAdmin();
  const [linkedResult, nativeResult] = await Promise.all([
    db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle(),
    db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle()
  ]);
  if (linkedResult.error) throw linkedResult.error;
  if (nativeResult.error) throw nativeResult.error;
  const existingUserId = String(linkedResult.data?.user_id || nativeResult.data?.user_id || "");
  if (existingUserId) {
    telegramUserCache.set(telegramUserId, { userId: existingUserId, expiresAt: Date.now() + 60_000 });
    if (displayName) void db.from("profiles").update({ display_name: displayName })
      .eq("id", existingUserId).is("display_name", null);
    return existingUserId;
  }

  const email = "tg-" + telegramUserId + "@telegram.kazamaai.my.id";
  const created = await db.auth.admin.createUser({
    email,
    password: randomPassword(),
    email_confirm: true,
    user_metadata: { full_name: from?.first_name || "Telegram User", telegram_user_id: String(telegramUserId) }
  });

  let user: any = created.data?.user || null;
  if (created.error) {
    const listed = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listed.error) throw new Error("Akun Telegram gagal dibuat.");
    user = listed.data.users.find((item: any) => item.email === email) || null;
    if (!user) throw new Error("Akun Telegram gagal dibuat: " + created.error.message);
  }
  if (!user?.id) throw new Error("Profil akun Telegram tidak ditemukan.");

  const { error: insertError } = await db.from("telegram_native_accounts").upsert({
    telegram_user_id: telegramUserId,
    user_id: user.id,
    telegram_chat_id: chatId,
    telegram_username: from?.username || null
  }, { onConflict: "telegram_user_id" });
  if (insertError) throw new Error("Akun Telegram gagal disimpan.");
  if (referralCode && /^[A-F0-9]{10}$/i.test(referralCode)) {
    const code = referralCode.toUpperCase();
    const { data: referrer } = await db.from("kazama_affiliate_accounts").select("user_id").eq("source", "telegram").eq("referral_code", code).maybeSingle();
    if (referrer?.user_id && referrer.user_id !== user.id) {
      const { error: referralError } = await db.from("kazama_affiliate_referrals").insert({ source: "telegram", referrer_user_id: referrer.user_id, referred_user_id: user.id, referral_code: code });
      if (referralError && referralError.code !== "23505") throw referralError;
    }
  }
  telegramUserCache.set(telegramUserId, { userId: String(user.id), expiresAt: Date.now() + 60_000 });
  return String(user.id);
}

export async function telegramUserId(telegramId: number) {
  // Use the short-lived mapping cache for menu taps to avoid two database
  // reads per tap. /start still resolves the authoritative mapping and refreshes
  // this cache whenever an account is created or linked.
  const cached = telegramUserCache.get(telegramId);
  if (cached && cached.expiresAt > Date.now()) return cached.userId;
  const db = dbAdmin();
  const [linkedResult, nativeResult] = await Promise.all([
    db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
    db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
  ]);
  if (linkedResult.error) throw linkedResult.error;
  if (nativeResult.error) throw nativeResult.error;
  const userId = String(linkedResult.data?.user_id || nativeResult.data?.user_id || "");
  if (!userId) throw new Error("Akun Telegram belum siap. Ketik /start terlebih dahulu.");
  telegramUserCache.set(telegramId, { userId, expiresAt: Date.now() + 60_000 });
  return userId;
}

export async function saveFlow(telegramId: number, chatId: number, flow: Flow | null) {
  const db = dbAdmin();
  if (!flow) {
    const { error } = await db.from("telegram_video_sessions").delete().eq("telegram_user_id", telegramId);
    if (error) throw error;
    return;
  }
  const { error } = await db.from("telegram_video_sessions").upsert({
    telegram_user_id: telegramId,
    telegram_chat_id: chatId,
    pending_action: JSON.stringify(flow.provider === "posbot" ? { ...flow, last_activity_at: Date.now() } : flow),
    created_at: new Date().toISOString()
  }, { onConflict: "telegram_user_id" });
  if (error) {
    console.error("[KAZAMA TELEGRAM] flow save failed.");
    throw new Error("Sesi generator gagal disimpan. Silakan mulai ulang dengan /video.");
  }
}

export async function claimMonitorResume(telegramId: number, chatId: number, expectedJobId: string): Promise<boolean> {
  const db = dbAdmin();
  const { data, error } = await db.from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) throw error;
  const raw = String(data?.pending_action || "");
  if (!raw) return false;
  let flow: any;
  try { flow = JSON.parse(raw); } catch { return false; }
  if (!flow || !["posbot", "kupe_sml"].includes(String(flow.provider || "")) ||
      flow.step !== "generating" || String(flow.job_id || "") !== expectedJobId) return false;
  const lastResume = Number(flow.monitor_resume_at || 0);
  if (Date.now() - lastResume < 45000) return false;
  const claimed = { ...flow, monitor_resume_at: Date.now() };
  const { data: updated, error: updateError } = await db.from("telegram_video_sessions")
    .update({ pending_action: JSON.stringify(claimed), telegram_chat_id: chatId })
    .eq("telegram_user_id", telegramId).eq("pending_action", raw)
    .select("telegram_user_id").maybeSingle();
  if (updateError) throw updateError;
  return Boolean(updated);
}

export async function claimPosbotGeneration(telegramId: number, chatId: number): Promise<any | null> {
  const db = dbAdmin();
  const { data, error } = await db.from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) {
    console.error("[KAZAMA GENERATOR] session claim read failed", { errorCode: String((error as any)?.code || "DB_ERROR") });
    throw error;
  }
  const raw = String(data?.pending_action || "");
  if (!raw) {
    console.warn("[KAZAMA GENERATOR] submit blocked: no pending session", { telegramId });
    return null;
  }
  let flow: any;
  try { flow = JSON.parse(raw); } catch {
    console.error("[KAZAMA GENERATOR] submit blocked: invalid session payload", { telegramId });
    return null;
  }
  if (!flow || flow.provider !== "posbot" || flow.step !== "confirm" || isVideoSessionExpired(flow)) {
    console.warn("[KAZAMA GENERATOR] submit blocked: session state mismatch", {
      telegramId, provider: String(flow?.provider || "none"), step: String(flow?.step || "none"),
      expired: Boolean(flow && isVideoSessionExpired(flow))
    });
    return null;
  }
  const claimed = { ...flow, step: "submitting", request_idempotency_key: String(flow.request_idempotency_key || crypto.randomUUID()), last_activity_at: Date.now() };
  const { data: updated, error: updateError } = await db.from("telegram_video_sessions")
    .update({ pending_action: JSON.stringify(claimed), telegram_chat_id: chatId })
    .eq("telegram_user_id", telegramId).eq("pending_action", raw)
    .select("telegram_user_id").maybeSingle();
  if (updateError) {
    console.error("[KAZAMA GENERATOR] session claim update failed", { errorCode: String((updateError as any)?.code || "DB_ERROR") });
    throw updateError;
  }
  if (!updated) {
    console.warn("[KAZAMA GENERATOR] submit blocked: session claim conflict", { telegramId });
    return null;
  }
  console.info("[KAZAMA GENERATOR] session claimed", {
    telegramId, modelId: String(claimed.model_id || ""), imageCount: Array.isArray(claimed.refs?.images) ? claimed.refs.images.length : 0,
    videoCount: Array.isArray(claimed.refs?.videos) ? claimed.refs.videos.length : 0, audioCount: Array.isArray(claimed.refs?.audios) ? claimed.refs.audios.length : 0
  });
  return claimed;
}

export async function readFlow(telegramId: number): Promise<Flow | null> {
  const { data, error } = await dbAdmin().from("telegram_video_sessions")
    .select("pending_action").eq("telegram_user_id", telegramId).maybeSingle();
  if (error) throw error;
  const raw = String(data?.pending_action || "");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.provider === "posbot" && isVideoSessionExpired(parsed)) {
      await dbAdmin().from("telegram_video_sessions").delete().eq("telegram_user_id", telegramId);
      return { provider: "posbot_expired" };
    }
    if (parsed.provider === "universeai" || parsed.provider === "seedance") return { provider: "posbot_expired" };
    return parsed;
  } catch {
    return null;
  }
}

let telegramCommandsConfiguredUntil = 0;
let telegramCommandsSetupPromise: Promise<void> | null = null;
export async function setCommands() {
  if (Date.now() < telegramCommandsConfiguredUntil) return;
  if (!telegramCommandsSetupPromise) {
    telegramCommandsSetupPromise = telegram("setMyCommands", {
      commands: [
        { command: "start", description: "Buka menu utama KAZAMA AI" }
      ]
    }).then(() => {
      telegramCommandsConfiguredUntil = Date.now() + 6 * 60 * 60 * 1000;
    }).finally(() => {
      telegramCommandsSetupPromise = null;
    });
  }
  await telegramCommandsSetupPromise;
}

export async function telegramAccount(telegramId: number, includeLedger = false) {
  const userId = await telegramUserId(telegramId);
  const db = dbAdmin();
  const profilePromise = db.from("profiles")
    .select("id,email,balance,created_at,is_admin").eq("id", userId).single();
  const ledgerPromise = includeLedger ? db.from("rupiah_ledger")
    .select("amount_idr,note,entry_type,created_at")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(5) : Promise.resolve({ data: [] as any[], error: null as any });
  const [{ data: profile, error: profileError }, ledgerResult] = await Promise.all([profilePromise, ledgerPromise]);
  if (profileError) throw profileError;
  let ledger: any[] = [];
  if (includeLedger) {
    if (ledgerResult.error) throw ledgerResult.error;
    ledger = (ledgerResult.data || []).map((item: any) => ({
      ...item,
      note: item.entry_type === "refund"
        ? "Pengembalian saldo"
        : item.entry_type === "topup"
          ? "Penambahan saldo"
          : item.entry_type === "admin_adjustment"
            ? "Penyesuaian saldo"
            : item.entry_type === "generation"
              ? "Penggunaan saldo"
              : "Mutasi saldo"
    }));
  }
  return { userId, profile, ledger, credits: Math.round(Number(profile.balance || 0)), isAdmin: isKazamaAdmin(profile) };
}

export async function rememberTelegramProgressMessage(telegramId:number, jobId:string, messageId:number) {
  if (!jobId || !messageId) return;
  try {
    const userId = await telegramUserId(telegramId);
    const db = dbAdmin();
    let lookup = await db.from("generation_jobs").select("id,generation_options").eq("provider_job_id", jobId).eq("user_id", userId).maybeSingle();
    if (lookup.error) throw lookup.error;
    if (!lookup.data) {
      lookup = await db.from("generation_jobs").select("id,generation_options").eq("provider_task_id", jobId).eq("user_id", userId).maybeSingle();
      if (lookup.error) throw lookup.error;
    }
    if (!lookup.data) {
      lookup = await db.from("generation_jobs").select("id,generation_options").eq("id", jobId).eq("user_id", userId).maybeSingle();
      if (lookup.error) throw lookup.error;
    }
    if (!lookup.data) { console.warn("[KAZAMA TELEGRAM] Progress message could not be linked to a task."); return; }
    const current = lookup.data.generation_options;
    const options = current && typeof current === "object" && !Array.isArray(current) ? { ...current } : {};
    options._kazama_telegram_progress_message_id = messageId;
    options._kazama_telegram_chat_id = telegramId;
    const saved = await db.from("generation_jobs").update({ generation_options: options }).eq("id", lookup.data.id).eq("user_id", userId).select("id").maybeSingle();
    if (saved.error || !saved.data) throw saved.error || new Error("Progress message link was not saved.");
  } catch (error) { console.warn("[KAZAMA TELEGRAM] Progress message tracking failed.", { errorName: error instanceof Error ? error.name : "UnknownError" }); }
}
