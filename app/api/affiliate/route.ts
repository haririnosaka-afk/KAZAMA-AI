import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan Affiliate belum tersedia.");
  return createClient(url, key, { auth: { persistSession: false } });
}
async function identity(req: NextRequest) {
  const secret = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const supplied = String(req.headers.get("x-kazama-internal-secret") || "");
  const telegramId = Number(req.headers.get("x-kazama-telegram-user-id") || 0);
  const db = dbAdmin();
  if (secret && supplied === secret && Number.isSafeInteger(telegramId) && telegramId > 0) {
    const [linked, native] = await Promise.all([
      db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramId).maybeSingle(),
      db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle()
    ]);
    if (linked.error || native.error) throw new Error("Akun Telegram belum dapat diperiksa.");
    const userId = String(linked.data?.user_id || native.data?.user_id || "");
    if (!userId) throw Object.assign(new Error("Akun Telegram belum siap. Ketik /start terlebih dahulu."), { status: 401 });
    const { data: profile, error: profileError } = await db.from("profiles").select("is_admin,email").eq("id", userId).maybeSingle();
    if (profileError) throw profileError;
    const adminEmail = String(process.env.KAZAMA_ADMIN_EMAIL || "").toLowerCase();
    const isAdmin = profile?.is_admin === true || (!!adminEmail && String(profile?.email || "").toLowerCase() === adminEmail);
    return { db, userId, source: "telegram" as const, isAdmin };
  }
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk terlebih dahulu."), { status: 401 });
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw profileError;
  return { db, userId: user.id, source: "website" as const, isAdmin: isKazamaAdmin(user, profile) };
}
async function ensureAccount(db: any, userId: string, source: "website" | "telegram") {
  const existing = await db.from("kazama_affiliate_accounts").select("*").eq("user_id", userId).eq("source", source).maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;
  for (let i = 0; i < 4; i++) {
    const referral_code = randomBytes(5).toString("hex").toUpperCase();
    const inserted = await db.from("kazama_affiliate_accounts").insert({ user_id: userId, source, referral_code, available_balance_idr: 0 }).select("*").single();
    if (!inserted.error) return inserted.data;
    if (inserted.error.code !== "23505") throw inserted.error;
  }
  throw new Error("Kode referral belum dapat dibuat. Coba kembali.");
}
function safeError(error: unknown) {
  const status = Number((error as any)?.status) || 500;
  const message = error instanceof Error ? error.message : "Permintaan belum dapat diproses.";
  return NextResponse.json({ ok: false, error: status === 500 ? "Layanan Affiliate belum dapat memproses permintaan." : message }, { status, headers: { "Cache-Control": "no-store" } });
}
export async function GET(req: NextRequest) {
  try {
    const ctx = await identity(req);
    const account = await ensureAccount(ctx.db, ctx.userId, ctx.source);
    const [{ data: referrals, error: re }, { data: commissions, error: ce }, { data: withdrawals, error: we }, { count: referralCount, error: countError }] = await Promise.all([
      ctx.db.from("kazama_affiliate_referrals").select("id,source,referrer_user_id,referred_user_id,referral_code,status,first_topup_idr,commission_idr,created_at,qualified_at").eq("source", ctx.source).eq("referrer_user_id", ctx.userId).order("created_at", { ascending: false }).limit(300),
      ctx.db.from("kazama_affiliate_commissions").select("id,source,referred_user_id,referral_id,amount_idr,topup_amount_idr,commission_rate_percent,topup_reference,created_at").eq("source", ctx.source).eq("affiliate_user_id", ctx.userId).order("created_at", { ascending: false }).limit(300),
      ctx.db.from("kazama_affiliate_withdrawals").select("id,amount_idr,payout_method,account_name,account_number,bank_name,status,admin_note,requested_at,reviewed_at,paid_at").eq("source", ctx.source).eq("user_id", ctx.userId).order("requested_at", { ascending: false }).limit(100),
      ctx.db.from("kazama_affiliate_referrals").select("id", { count: "exact", head: true }).eq("source", ctx.source).eq("referrer_user_id", ctx.userId)
    ]);
    if (re || ce || we || countError) throw re || ce || we || countError;
    const earned = (commissions || []).reduce((n: number, x: any) => n + Number(x.amount_idr || 0), 0);
    const locked = (withdrawals || []).filter((x: any) => ["pending", "approved"].includes(x.status)).reduce((n: number, x: any) => n + Number(x.amount_idr || 0), 0);
    const origin = process.env.NEXT_PUBLIC_SITE_URL || req.nextUrl.origin;
    const link = ctx.source === "telegram"
      ? "https://t.me/KazamaAIBot?start=ref_" + account.referral_code
      : new URL("/login?ref=" + account.referral_code, origin).toString();
    const result: any = {
      ok: true,
      account: { ...account, balance_idr: Number(account.available_balance_idr || 0), link },
      stats: { friends: Number(referralCount || 0), earned_idr: earned, locked_idr: locked },
      referrals: referrals || [], commissions: commissions || [], withdrawals: withdrawals || []
    };
    if (ctx.isAdmin) {
      const [{ data: accounts, error: ae }, { data: allRefs, error: are }, { data: allCommissions, error: ace }, { data: allWithdrawals, error: awe }] = await Promise.all([
        ctx.db.from("kazama_affiliate_accounts").select("id,user_id,source,referral_code,available_balance_idr,created_at").order("created_at", { ascending: false }).limit(500),
        ctx.db.from("kazama_affiliate_referrals").select("id,source,referrer_user_id,referred_user_id,referral_code,status,first_topup_idr,commission_idr,created_at").order("created_at", { ascending: false }).limit(1000),
        ctx.db.from("kazama_affiliate_commissions").select("id,source,affiliate_user_id,referred_user_id,referral_id,amount_idr,topup_amount_idr,commission_rate_percent,topup_reference,created_at").order("created_at", { ascending: false }).limit(1000),
        ctx.db.from("kazama_affiliate_withdrawals").select("id,source,user_id,amount_idr,payout_method,account_name,account_number,bank_name,status,admin_note,requested_at,reviewed_at,paid_at").order("requested_at", { ascending: false }).limit(500)
      ]);
      if (ae || are || ace || awe) throw ae || are || ace || awe;
      const ids = [...new Set([...(accounts || []).map((x: any) => x.user_id), ...(allRefs || []).flatMap((x: any) => [x.referrer_user_id, x.referred_user_id]), ...(allCommissions || []).flatMap((x: any) => [x.affiliate_user_id, x.referred_user_id]), ...(allWithdrawals || []).map((x: any) => x.user_id)])];
      const { data: profiles, error: pe } = ids.length ? await ctx.db.from("profiles").select("id,email,display_name").in("id", ids) : { data: [], error: null };
      const { data: native } = ids.length ? await ctx.db.from("telegram_native_accounts").select("user_id,telegram_username").in("user_id", ids) : { data: [] };
      const { data: linked } = ids.length ? await ctx.db.from("telegram_account_links").select("user_id,telegram_username").in("user_id", ids) : { data: [] };
      if (pe) throw pe;
      const names = new Map((profiles || []).map((p: any) => [String(p.id), p.display_name || p.email || "Akun"]));
      const tg = new Map<string, string>();
      for (const row of [...(native || []), ...(linked || [])]) tg.set(String(row.user_id), row.telegram_username ? "@" + String(row.telegram_username).replace(/^@/, "") : String(names.get(String(row.user_id)) || "Akun Telegram"));
      const label = (id: string, source: string) => source === "telegram" ? (tg.get(id) || String(names.get(id) || "Akun Telegram")) : String(names.get(id) || "Akun Website");
      result.admin_accounts = (accounts || []).map((x: any) => ({ ...x, member_name: label(x.user_id, x.source), friends: (allRefs || []).filter((r: any) => r.source === x.source && r.referrer_user_id === x.user_id).length, earned_idr: (allCommissions || []).filter((c: any) => c.source === x.source && c.affiliate_user_id === x.user_id).reduce((n: number, c: any) => n + Number(c.amount_idr || 0), 0) }));
      result.admin_referrals = (allRefs || []).map((x: any) => ({ ...x, referrer_name: label(x.referrer_user_id, x.source), referred_name: label(x.referred_user_id, x.source) }));
      result.admin_commissions = (allCommissions || []).map((x: any) => ({ ...x, affiliate_name: label(x.affiliate_user_id, x.source), referred_name: label(x.referred_user_id, x.source) }));
      result.admin_withdrawals = (allWithdrawals || []).map((x: any) => ({ ...x, member_name: label(x.user_id, x.source) }));
      result.admin_totals = {
        affiliates: (accounts || []).length, friends: (allRefs || []).length,
        available_idr: (accounts || []).reduce((n: number, x: any) => n + Number(x.available_balance_idr || 0), 0),
        earned_idr: (allCommissions || []).reduce((n: number, x: any) => n + Number(x.amount_idr || 0), 0),
        pending_withdrawal_idr: (allWithdrawals || []).filter((x: any) => ["pending", "approved"].includes(x.status)).reduce((n: number, x: any) => n + Number(x.amount_idr || 0), 0)
      };
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return safeError(error); }
}
export async function POST(req: NextRequest) {
  try {
    const ctx = await identity(req);
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "withdraw");
    if (action === "attach_referral") {
      if (ctx.source !== "website") return NextResponse.json({ ok: true, attached: false });
      const code = String(body.referralCode || "").trim().toUpperCase();
      if (!/^[A-F0-9]{10}$/.test(code)) return NextResponse.json({ ok: true, attached: false });
      const { data: referrer, error } = await ctx.db.from("kazama_affiliate_accounts").select("user_id").eq("source", "website").eq("referral_code", code).maybeSingle();
      if (error) throw error;
      if (!referrer || referrer.user_id === ctx.userId) return NextResponse.json({ ok: true, attached: false });
      const { error: insertError } = await ctx.db.from("kazama_affiliate_referrals").insert({ source: "website", referrer_user_id: referrer.user_id, referred_user_id: ctx.userId, referral_code: code });
      if (insertError && insertError.code !== "23505") throw insertError;
      return NextResponse.json({ ok: true, attached: !insertError });
    }
    if (action !== "withdraw") return NextResponse.json({ ok: false, error: "Aksi tidak dikenali." }, { status: 400 });
    const amount = Number(body.amountIdr);
    const method = String(body.method || "");
    const accountName = String(body.accountName || "").trim();
    const accountNumber = String(body.accountNumber || "").trim();
    const bankName = String(body.bankName || "").trim();
    if (!Number.isSafeInteger(amount) || amount < 50000 || amount > 100000000 || !["dana", "bank"].includes(method) || accountName.length < 2 || accountName.length > 100 || accountNumber.length < 5 || accountNumber.length > 40 || (method === "bank" && (bankName.length < 2 || bankName.length > 80))) {
      return NextResponse.json({ ok: false, error: "Data penarikan tidak valid. Minimal penarikan Rp50.000." }, { status: 400 });
    }
    const { data: withdrawalId, error } = await ctx.db.rpc("kazama_affiliate_request_withdrawal", { p_user_id: ctx.userId, p_source: ctx.source, p_amount_idr: amount, p_method: method, p_account_name: accountName, p_account_number: accountNumber, p_bank_name: method === "bank" ? bankName : null });
    if (error) {
      const message = String(error.message || "");
      if (message.includes("insufficient_affiliate_balance")) return NextResponse.json({ ok: false, error: "Saldo Affiliate tersedia tidak mencukupi." }, { status: 409 });
      throw error;
    }
    return NextResponse.json({ ok: true, withdrawalId, withdrawal_id: withdrawalId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return safeError(error); }
}
