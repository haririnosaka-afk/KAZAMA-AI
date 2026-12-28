import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function adminDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Layanan akun belum tersedia.");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function requireAdmin() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const db = adminDb();
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return { user, db };
}

function neutralizeProviderIds(value: any): any {
  if (typeof value === "string") return value.replace(/sml:/gi, "creator:");
  if (Array.isArray(value)) return value.map(neutralizeProviderIds);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, neutralizeProviderIds(item)]));
  }
  return value;
}

function responseError(error: unknown) {
  const status = Number((error as any)?.status) || 500;
  const message = error instanceof Error ? error.message : "Permintaan belum dapat diproses.";
  return NextResponse.json({ ok: false, error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest) {
  try {
    const { db } = await requireAdmin();
    const action = req.nextUrl.searchParams.get("action") || "overview";
    if (action === "users") {
      const page = Math.max(1, Math.min(100000, Number.parseInt(req.nextUrl.searchParams.get("page") || "1", 10) || 1));
      const pageSize = Math.max(1, Math.min(100, Number.parseInt(req.nextUrl.searchParams.get("page_size") || "50", 10) || 50));
      const search = String(req.nextUrl.searchParams.get("search") || "").trim().slice(0, 120);
      const filter = String(req.nextUrl.searchParams.get("filter") || "all");
      let profileQuery = db.from("profiles")
        .select("id,email,display_name,balance,created_at,is_admin", { count: "exact" })
        .order("created_at", { ascending: false });
      if (filter === "admins") profileQuery = profileQuery.eq("is_admin", true);
      else if (filter === "customers") profileQuery = profileQuery.or("is_admin.is.false,is_admin.is.null");
      else if (filter === "has_balance") profileQuery = profileQuery.gt("balance", 0);
      else if (filter === "zero_balance") profileQuery = profileQuery.eq("balance", 0);
      else if (filter !== "all") return NextResponse.json({ ok: false, error: "Filter pelanggan tidak valid." }, { status: 400 });
      if (search) {
        const safeSearch = search.replace(/[%,()_*"\\]/g, " ").replace(/ +/g, " ").trim();
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(search);
        if (uuid) {
          profileQuery = profileQuery.eq("id", search);
        } else if (!safeSearch) {
          profileQuery = profileQuery.eq("id", "00000000-0000-0000-0000-000000000000");
        } else {
          const telegramSearch = safeSearch.replace(/^@/, "");
          const telegramFilter = /^[0-9]+$/.test(search)
            ? "telegram_username.ilike.%"+telegramSearch+"%,telegram_user_id.eq."+search
            : "telegram_username.ilike.%"+telegramSearch+"%";
          const [{ data: nativeMatches, error: nativeSearchError }, { data: linkedMatches, error: linkedSearchError }] = await Promise.all([
            db.from("telegram_native_accounts").select("user_id").or(telegramFilter).limit(1000),
            db.from("telegram_account_links").select("user_id").or(telegramFilter).limit(1000)
          ]);
          if (nativeSearchError || linkedSearchError) throw nativeSearchError || linkedSearchError;
          const telegramIds = [...new Set([...(nativeMatches || []), ...(linkedMatches || [])].map((item: any) => String(item.user_id)))];
          const filters = ["email.ilike.%"+safeSearch+"%", "display_name.ilike.%"+safeSearch+"%"];
          if (telegramIds.length) filters.push("id.in.("+telegramIds.join(",")+")");
          profileQuery = profileQuery.or(filters.join(","));
        }
      }
      const from = (page - 1) * pageSize;
      const { data: profiles, error: pe, count } = await profileQuery.range(from, from + pageSize - 1);
      if (pe) throw pe;
      const userIds = (profiles || []).map((p: any) => String(p.id));
      const [{ data: native, error: ne }, { data: linked, error: le }] = await Promise.all([
        userIds.length ? db.from("telegram_native_accounts").select("user_id,telegram_username,telegram_user_id").in("user_id", userIds) : Promise.resolve({ data: [], error: null }),
        userIds.length ? db.from("telegram_account_links").select("user_id,telegram_username,telegram_user_id").in("user_id", userIds) : Promise.resolve({ data: [], error: null })
      ]);
      if (ne || le) throw ne || le;
      const telegram = new Map<string, any>();
      for (const item of [...(native || []), ...(linked || [])]) if (!telegram.has(String(item.user_id))) telegram.set(String(item.user_id), item);
      const users = (profiles || []).map((p: any) => {
        const tg = telegram.get(String(p.id));
        const isTelegram = !!tg || String(p.email || "").endsWith("@telegram.kazamaai.my.id");
        return { id: p.id, email: p.email || "", display_name: p.display_name || "", balance: Number(p.balance || 0), created_at: p.created_at, is_admin: p.is_admin === true, account_type: isTelegram ? "Telegram" : "Website", label: tg?.telegram_username ? "@" + String(tg.telegram_username).replace(/^@/, "") : (p.display_name || p.email || "Akun Telegram"), detail: tg?.telegram_user_id ? "Telegram ID " + String(tg.telegram_user_id) : (p.email || "Akun Telegram") };
      });
      return NextResponse.json({ ok: true, users, total: count || 0, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil((count || 0) / pageSize)) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "admin-audit") {
      const page = Math.max(1, Math.min(100000, Number.parseInt(req.nextUrl.searchParams.get("page") || "1", 10) || 1));
      const pageSize = Math.max(1, Math.min(100, Number.parseInt(req.nextUrl.searchParams.get("page_size") || "50", 10) || 50));
      const from = (page - 1) * pageSize;
      const { data: rows, error, count } = await db.from("admin_audit_log")
        .select("id,admin_user_id,action,target_type,target_id,before_value,after_value,description,created_at", { count: "exact" })
        .order("created_at", { ascending: false }).range(from, from + pageSize - 1);
      if (error) throw error;
      const adminIds = [...new Set((rows || []).map((row: any) => String(row.admin_user_id || "")).filter(Boolean))];
      const { data: profiles, error: profileError } = adminIds.length
        ? await db.from("profiles").select("id,email,display_name").in("id", adminIds)
        : { data: [], error: null };
      if (profileError) throw profileError;
      const profileMap = new Map((profiles || []).map((profile: any) => [String(profile.id), profile]));
      const events = (rows || []).map((row: any) => {
        const profile: any = profileMap.get(String(row.admin_user_id || ""));
        return { ...neutralizeProviderIds(row), admin_label: profile?.display_name || profile?.email || "Admin tidak diketahui" };
      });
      return NextResponse.json({ ok: true, events, total: count || 0, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil((count || 0) / pageSize)) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "ledger") {
      const page = Math.max(1, Math.min(100000, Number.parseInt(req.nextUrl.searchParams.get("page") || "1", 10) || 1));
      const pageSize = Math.max(1, Math.min(100, Number.parseInt(req.nextUrl.searchParams.get("page_size") || "50", 10) || 50));
      const from = (page - 1) * pageSize;
      const { data: entries, error, count } = await db.from("rupiah_ledger")
        .select("id,user_id,amount_idr,entry_type,reference_id,note,created_at", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const ids = [...new Set((entries || []).map((entry: any) => String(entry.user_id || "")).filter(Boolean))];
      const { data: profiles, error: profileError } = ids.length
        ? await db.from("profiles").select("id,email,display_name").in("id", ids)
        : { data: [], error: null };
      if (profileError) throw profileError;
      const profileMap = new Map((profiles || []).map((profile: any) => [String(profile.id), profile]));
      const transactions = (entries || []).map((entry: any) => {
        const profile: any = profileMap.get(String(entry.user_id));
        return { ...entry, account_label: profile?.display_name || profile?.email || "Akun tidak diketahui", email: profile?.email || "" };
      });
      return NextResponse.json({ ok: true, transactions, total: count || 0, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil((count || 0) / pageSize)) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "activity") {
      const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 100)));
      const { data: jobs, error } = await db.from("generation_jobs")
        .select("id,user_id,provider_job_id,provider_task_id,source,model,status,duration_seconds,error_message,created_at,token_reference,customer_price_idr,result_url")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw error;
      const ids = [...new Set((jobs || []).map((j: any) => String(j.user_id || "")).filter(Boolean))];
      const refs = [...new Set((jobs || []).map((j: any) => String(j.token_reference || "")).filter(Boolean))];
      const [{ data: profiles, error: pe }, { data: native, error: ne }, { data: linked, error: le }, { data: ledger, error: le2 }] = await Promise.all([
        ids.length ? db.from("profiles").select("id,email,display_name").in("id", ids) : Promise.resolve({ data: [], error: null }),
        ids.length ? db.from("telegram_native_accounts").select("user_id,telegram_username").in("user_id", ids) : Promise.resolve({ data: [], error: null }),
        ids.length ? db.from("telegram_account_links").select("user_id,telegram_username").in("user_id", ids) : Promise.resolve({ data: [], error: null }),
        refs.length ? db.from("rupiah_ledger").select("reference_id,entry_type,amount_idr").in("reference_id", refs) : Promise.resolve({ data: [], error: null })
      ]);
      if (pe || ne || le || le2) throw pe || ne || le || le2;
      const profileMap = new Map((profiles || []).map((p: any) => [String(p.id), p]));
      const telegram = new Map<string, any>();
      for (const item of [...(native || []), ...(linked || [])]) if (!telegram.has(String(item.user_id))) telegram.set(String(item.user_id), item);
      const money = new Map<string, { charged: number; refunded: number }>();
      for (const row of ledger || []) {
        const key = String(row.reference_id || "");
        const value = money.get(key) || { charged: 0, refunded: 0 };
        if (row.entry_type === "generate_charge") value.charged += Math.abs(Number(row.amount_idr || 0));
        if (row.entry_type === "refund") value.refunded += Math.max(0, Number(row.amount_idr || 0));
        money.set(key, value);
      }
      const activities = (jobs || []).map((job: any) => {
        const profile: any = profileMap.get(String(job.user_id));
        const tg = telegram.get(String(job.user_id));
        const totals = money.get(String(job.token_reference || "")) || { charged: 0, refunded: 0 };
        const state = String(job.status || "").toLowerCase();
        const refund_status = ["failed", "blocked"].includes(state) ? (totals.charged <= 0 ? "not_charged" : totals.refunded >= totals.charged ? "refunded" : "pending") : ["queued", "processing", "submitted"].includes(state) ? "pending" : "not_applicable";
        return { ...job, account_label: tg?.telegram_username ? "@" + String(tg.telegram_username).replace(/^@/, "") : (profile?.email || "Akun tidak diketahui"), display_name: profile?.display_name || "", charged_amount_idr: totals.charged, refunded_amount_idr: totals.refunded, refund_status, error_message: job.error_message ? String(job.error_message).replace(/https?:\/\/\S+/g, "").replace(/(api[_-]?key|token|secret)(\s*[:=]\s*)\S+/ig, "$1$2[disembunyikan]").replace(/posbot|sml/ig, "layanan").slice(0, 500) : null };
      });
      return NextResponse.json({ ok: true, activities }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "customer-activity") {
      const userId = String(req.nextUrl.searchParams.get("user_id") || "").trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
        return NextResponse.json({ ok: false, error: "Pilih pelanggan yang valid." }, { status: 400 });
      }
      const { data: jobs, error } = await db.from("generation_jobs")
        .select("id,user_id,provider,model,status,source,prompt,reference_files,created_at,duration_seconds,result_url")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const storageOrigin = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || "")).origin;
      const activities = await Promise.all((jobs || []).map(async (job: any) => {
        const references = job.reference_files && typeof job.reference_files === "object" ? job.reference_files : {};
        const media: Array<{ kind: string; name: string; available: boolean; url: string | null }> = [];
        for (const [kind, values] of [["foto", references.images], ["video", references.videos], ["audio", references.audios]] as const) {
          const list = Array.isArray(values) ? values : [];
          for (const raw of list) {
            let name = "File referensi";
            let signedUrl: string | null = null;
            try {
              const parsed = new URL(String(raw));
              const marker = "/storage/v1/object/sign/universeai-inputs/";
              const index = parsed.pathname.indexOf(marker);
              if (parsed.origin === storageOrigin && index >= 0) {
                const objectPath = decodeURIComponent(parsed.pathname.slice(index + marker.length));
                const segments = objectPath.split("/");
                name = segments[segments.length - 1] || name;
                if (objectPath.startsWith(userId + "/") && objectPath.includes("/kupe-sml/") && !segments.includes("..")) {
                  const { data: signed } = await db.storage.from("universeai-inputs").createSignedUrl(objectPath, 900);
                  signedUrl = signed?.signedUrl || null;
                }
              }
            } catch {}
            media.push({ kind, name, available: Boolean(signedUrl), url: signedUrl });
          }
        }
        return {
          id: String(job.id),
          model: String(job.model || "Model video"),
          status: String(job.status || "unknown"),
          source: String(job.source || "website"),
          prompt: String(job.prompt || ""),
          created_at: String(job.created_at || ""),
          duration_seconds: Number(job.duration_seconds || 0),
          result_url: ["posbot", "kupe_sml"].includes(String(job.provider || "")) ? "/api/studio/result?id=" + encodeURIComponent(String(job.id)) : (typeof job.result_url === "string" && /^https:\/\//i.test(job.result_url) ? job.result_url : null),
          media
        };
      }));
      return NextResponse.json({ ok: true, activities }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "tickets") {
      const { data, error } = await db.from("support_tickets").select("id,user_id,email,category,subject,message,status,admin_reply,created_at,updated_at").order("created_at", { ascending: false }).limit(300);
      if (error) throw error;
      return NextResponse.json({ ok: true, tickets: data || [] }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ ok: false, error: "Permintaan tidak dikenal." }, { status: 400 });
  } catch (error) { return responseError(error); }
}

export async function POST(req: NextRequest) {
  try {
    const { db, user } = await requireAdmin();
    let body: any;
    try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "Data permintaan tidak valid." }, { status: 400 }); }
    const action = String(body.action || "");
    const userId = String(body.user_id || "").trim();
    if (action === "credit" || action === "deduct") {
      const amount = Number(body.amount_idr);
      const reason = String(body.reason || "").trim();
      if (!userId || !Number.isSafeInteger(amount) || amount < 1000 || amount > 100000000) return NextResponse.json({ ok: false, error: "Pilih pelanggan dan nominal Rupiah minimal Rp1.000." }, { status: 400 });
      if (action === "deduct" && (reason.length < 5 || reason.length > 160)) return NextResponse.json({ ok: false, error: "Alasan koreksi wajib diisi (5–160 karakter)." }, { status: 400 });
      const requestedReference = String(body.reference_id || "").trim();
      if (requestedReference && !/^admin-(?:topup|adjust)-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedReference)) {
        return NextResponse.json({ ok: false, error: "Referensi transaksi tidak valid." }, { status: 400 });
      }
      const { data: profile, error: profileError } = await db.from("profiles").select("id").eq("id", userId).maybeSingle();
      if (profileError || !profile) return NextResponse.json({ ok: false, error: "Akun pelanggan tidak ditemukan." }, { status: 404 });
      const adminAuditTag = " [admin:" + user.id + "]";
      const description = adminAuditTag + " " + (action === "credit" ? "Penambahan saldo manual oleh admin setelah pembayaran diterima" : "Koreksi saldo admin: " + reason);
      let balance: number | string | null;
      if (action === "credit") {
        const source = String(body.source || "");
        if (source !== "website" && source !== "telegram") return NextResponse.json({ ok: false, error: "Pilih sumber top-up Website atau Telegram." }, { status: 400 });
        const referenceId = requestedReference || ("admin-topup-" + randomUUID());
        const { data, error } = await db.rpc("admin_manual_topup_with_affiliate", {
          p_user_id: userId,
          p_amount_idr: amount,
          p_description: description,
          p_source: source,
          p_reference_id: referenceId
        });
        if (error) {
          if (String(error.message || "").includes("duplicate_manual_topup_reference")) {
            const { data: existing, error: ledgerError } = await db.from("rupiah_ledger")
              .select("amount_idr").eq("user_id", userId).eq("entry_type", "topup").eq("reference_id", referenceId).maybeSingle();
            if (ledgerError) throw ledgerError;
            if (existing && Number(existing.amount_idr) === amount) {
              const { data: current, error: balanceError } = await db.from("profiles").select("balance").eq("id", userId).single();
              if (balanceError) throw balanceError;
              return NextResponse.json({ ok: true, balance: Number(current.balance || 0), duplicate: true }, { headers: { "Cache-Control": "no-store" } });
            }
            return NextResponse.json({ ok: false, error: "Referensi top-up sudah pernah digunakan untuk transaksi berbeda." }, { status: 409 });
          }
          throw error;
        }
        balance = data;
      } else {
        const referenceId = requestedReference || ("admin-adjust-" + randomUUID());
        const { data, error } = await db.rpc("admin_adjust_rupiah_idempotent", { p_user_id: userId, p_amount_idr: -amount, p_description: description, p_reference_id: referenceId });
        if (error) {
          const message = String(error.message || "");
          if (message.includes("insufficient_balance")) return NextResponse.json({ ok: false, error: "Saldo pelanggan tidak cukup untuk dikurangi sebesar itu." }, { status: 409 });
          if (message.includes("duplicate_admin_adjustment_reference")) {
            const { data: existing, error: ledgerError } = await db.from("rupiah_ledger").select("amount_idr").eq("user_id", userId).eq("entry_type", "admin_adjustment").eq("reference_id", referenceId).maybeSingle();
            if (ledgerError) throw ledgerError;
            if (existing && Number(existing.amount_idr) === -amount) {
              const { data: current, error: balanceError } = await db.from("profiles").select("balance").eq("id", userId).single();
              if (balanceError) throw balanceError;
              return NextResponse.json({ ok: true, balance: Number(current.balance || 0), duplicate: true }, { headers: { "Cache-Control": "no-store" } });
            }
            return NextResponse.json({ ok: false, error: "Referensi koreksi saldo sudah pernah digunakan untuk transaksi berbeda." }, { status: 409 });
          }
          if (message.includes("admin_adjustment_reference_conflict")) return NextResponse.json({ ok: false, error: "Referensi koreksi saldo sudah digunakan." }, { status: 409 });
          throw error;
        }
        balance = data;
      }
      const remaining = Number(balance);
      const title = action === "credit" ? "Saldo berhasil ditambahkan" : "Penyesuaian saldo Rupiah";
      const message = action === "credit" ? "Rp" + amount.toLocaleString("id-ID") + " telah masuk ke saldo akunmu. Saldo terbaru: Rp" + remaining.toLocaleString("id-ID") + "." : "Rp" + amount.toLocaleString("id-ID") + " dikurangi dari saldo akun. Alasan: " + reason + ". Saldo terbaru: Rp" + remaining.toLocaleString("id-ID") + ".";
      const { error: noticeError } = await db.from("notifications").insert({ user_id: userId, title, message, kind: "system" });
      if (noticeError) console.error("[KAZAMA] Saldo notification failed", noticeError.message);
      return NextResponse.json({ ok: true, balance: remaining });
    }
    if (action === "notify") {
      const title = String(body.title || "").trim(), message = String(body.message || "").trim();
      if (!title || title.length > 100 || !message || message.length > 2000) return NextResponse.json({ ok: false, error: "Judul (maks. 100 karakter) dan pesan (maks. 2.000 karakter) wajib diisi." }, { status: 400 });
      if (userId) {
        const { data: profile, error } = await db.from("profiles").select("id").eq("id", userId).maybeSingle();
        if (error) throw error;
        if (!profile) return NextResponse.json({ ok: false, error: "Akun pelanggan tidak ditemukan." }, { status: 404 });
        const { error: insertError } = await db.from("notifications").insert({ user_id: profile.id, title, message, kind: "admin_message" });
        if (insertError) throw insertError;
        return NextResponse.json({ ok: true, sent: 1 });
      }
      let sent = 0;
      let offset = 0;
      while (true) {
        const { data: profiles, error } = await db.from("profiles").select("id").order("created_at", { ascending: true }).range(offset, offset + 499);
        if (error) {
          return NextResponse.json({ ok: false, error: sent ? "Pengiriman berhenti setelah "+sent+" akun. Periksa notifikasi sebelum mencoba lagi." : "Daftar pelanggan belum dapat dibaca." }, { status: 503 });
        }
        if (!profiles?.length) break;
        const rows = profiles.map((profile: any) => ({ user_id: profile.id, title, message, kind: "admin_message" }));
        const { error: insertError } = await db.from("notifications").insert(rows);
        if (insertError) {
          return NextResponse.json({ ok: false, error: sent ? "Pengiriman berhenti setelah "+sent+" akun. Periksa notifikasi sebelum mencoba lagi." : "Notifikasi belum dapat disimpan." }, { status: 503 });
        }
        sent += rows.length;
        if (rows.length < 500) break;
        offset += 500;
      }
      return NextResponse.json({ ok: true, sent });
    }
    if (action === "reply-ticket") {
      const id = String(body.id || ""), status = String(body.status || "open"), reply = String(body.admin_reply || "").trim();
      if (!id || !["open", "in_progress", "resolved"].includes(status) || reply.length > 3000) return NextResponse.json({ ok: false, error: "Data laporan tidak valid." }, { status: 400 });
      const { data: ticket, error } = await db.from("support_tickets").update({ status, admin_reply: reply || null, updated_at: new Date().toISOString() }).eq("id", id).select("id,user_id,subject,status,admin_reply").single();
      if (error) throw error;
      if (reply) {
        const { error: noticeError } = await db.from("notifications").insert({ user_id: ticket.user_id, title: "Balasan laporan bantuan", message: "Admin membalas laporan: " + ticket.subject + " — " + reply.slice(0, 1500), kind: "support_reply" });
        if (noticeError) console.error("[KAZAMA] Support reply notification failed", noticeError.message);
      }
      return NextResponse.json({ ok: true, ticket });
    }
    return NextResponse.json({ ok: false, error: "Aksi tidak dikenal." }, { status: 400 });
  } catch (error) { return responseError(error); }
}
