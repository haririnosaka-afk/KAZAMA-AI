import { NextRequest, NextResponse } from "next/server";
import { monitoringDb, verifyMonitoringRequest } from "@/lib/kazama-monitoring";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 20;

export async function POST(request: NextRequest) {
  if (!verifyMonitoringRequest(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const db = monitoringDb();
    const [config, pending, failed] = await Promise.all([
      db.from("telegram_bot_config")
        .select("activity_group_chat_id,activity_group_thread_id,monitoring_group_chat_id,monitoring_group_thread_id")
        .eq("id", 1).maybeSingle(),
      db.from("kazama_monitoring_outbox").select("id", { count: "exact", head: true }).in("delivery_status", ["pending", "sending"]),
      db.from("kazama_monitoring_outbox").select("id", { count: "exact", head: true }).eq("delivery_status", "failed")
    ]);
    if (config.error || pending.error || failed.error) throw new Error("Monitoring status unavailable");

    const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
    let telegramReachable = false;
    if (token) {
      try {
        const response = await fetch("https://api.telegram.org/bot" + token + "/getMe", {
          cache: "no-store",
          signal: AbortSignal.timeout(8000)
        });
        const result = await response.json().catch(() => null);
        telegramReachable = Boolean(response.ok && result?.ok);
      } catch {
        telegramReachable = false;
      }
    }

    const value: any = config.data || {};
    const activityConfigured = Boolean(value.activity_group_chat_id && Number(value.activity_group_thread_id || 0) > 0);
    const topupConfigured = Boolean(value.monitoring_group_chat_id && Number(value.monitoring_group_thread_id || 0) > 0);
    return NextResponse.json({
      ok: true,
      checked_at: new Date().toISOString(),
      health: {
        telegram_token_configured: Boolean(token),
        telegram_api_reachable: telegramReachable,
        activity_topic_configured: activityConfigured,
        topup_topic_configured: topupConfigured,
        pending_events: Number(pending.count || 0),
        failed_events: Number(failed.count || 0)
      }
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Status monitoring belum dapat diperiksa." }, { status: 503 });
  }
}
