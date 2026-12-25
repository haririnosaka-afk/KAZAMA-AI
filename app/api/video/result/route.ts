import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { fetchWithRetry } from "@/lib/universal-provider-engine";
import { verifyVideoShareToken } from "@/lib/video-share-token";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 180;

export async function GET(req: NextRequest) {
  try {
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 503 });
    const db = createClient(url, key, { auth: { persistSession: false } });

    let userId = "";
    const shareToken = String(req.nextUrl.searchParams.get("access") || "");
    if (shareToken) {
      const shared = verifyVideoShareToken(shareToken);
      if (!shared || shared.id !== id) return NextResponse.json({ ok: false, error: "Video tidak ditemukan atau tautan sudah kedaluwarsa." }, { status: 404 });
      userId = shared.userId;
    }
    const expectedSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
    const suppliedSecret = String(req.headers.get("x-kazama-internal-secret") || "");
    const telegramUserId = Number(req.headers.get("x-kazama-telegram-user-id") || 0);
    if (userId) {
      // The signed, expiring link is bound to this exact job and owner.
    } else if (expectedSecret && suppliedSecret === expectedSecret && Number.isSafeInteger(telegramUserId) && telegramUserId > 0) {
      const [{ data: linked }, { data: native }] = await Promise.all([
        db.from("telegram_account_links").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle(),
        db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id", telegramUserId).maybeSingle()
      ]);
      userId = String(linked?.user_id || native?.user_id || "");
      if (!userId) return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
    } else {
      const auth = await supabaseServer();
      const { data: { user }, error } = await auth.auth.getUser();
      if (error || !user) return NextResponse.json({ ok: false, error: "Silakan masuk terlebih dahulu." }, { status: 401 });
      userId = user.id;
    }
    const { data: job, error: jobError } = await db.from("generation_jobs")
      .select("user_id,status,generation_options,result_url")
      .eq("id", id).maybeSingle();
    if (jobError || !job || job.user_id !== userId || job.status !== "succeeded") {
      return NextResponse.json({ ok: false, error: "Video tidak ditemukan." }, { status: 404 });
    }

    // Backward compatibility for older jobs whose result was stored before direct-provider delivery.
    const storedPath = String(job.generation_options?.result_storage_path || "");
    if (storedPath) {
      const { data: stored, error: storedError } = await db.storage.from("universeai-results").download(storedPath);
      if (storedError || !stored) return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });
      return new NextResponse(stored, { headers: {
        "Content-Type": stored.type || "video/mp4",
        "Cache-Control": "private, no-store, max-age=0",
        "Content-Disposition": 'inline; filename="kazama-video.mp4"',
        "X-Content-Type-Options": "nosniff"
      } });
    }

    const source = String(job.result_url || job.generation_options?.provider_result_url || "");
    let parsed: URL;
    try { parsed = new URL(source); } catch {
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });
    }
    if (parsed.protocol !== "https:" || !(parsed.hostname === "cdn.posbot.web.id" || parsed.hostname.endsWith(".posbot.web.id"))) {
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 404 });
    }

    const headers = new Headers();
    const range = req.headers.get("range");
    if (range) headers.set("Range", range);
    const upstream = await fetchWithRetry(parsed.toString(), {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "follow",
      
    }, { attempts: 3, timeoutMs: 60000, baseDelayMs: 1000 });
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json({ ok: false, error: "Video sedang belum dapat diputar. Coba beberapa saat lagi." }, { status: 503 });
    }
    const finalHost = new URL(upstream.url || parsed.toString()).hostname.toLowerCase();
    if (finalHost !== "cdn.posbot.web.id" && !finalHost.endsWith(".posbot.web.id")) {
      await upstream.body.cancel().catch(() => undefined);
      return NextResponse.json({ ok: false, error: "Video belum tersedia." }, { status: 502 });
    }

    const responseHeaders = new Headers({
      "Content-Type": upstream.headers.get("content-type") || "video/mp4",
      "Cache-Control": "private, no-store, max-age=0",
      "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
      "Content-Disposition": "inline; filename=\"kazama-video.mp4\"",
      "X-Content-Type-Options": "nosniff"
    });
    for (const name of ["content-length", "content-range", "last-modified", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    console.error("[KAZAMA] Provider video proxy failed", error);
    return NextResponse.json({ ok: false, error: "Video belum dapat diputar." }, { status: 503 });
  }
}
