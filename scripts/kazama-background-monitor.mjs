const base = String(process.env.NEXT_PUBLIC_SITE_URL || "https://kazamaai.my.id").replace(/\/$/, "");
const secret = String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET || "");

if (!secret) {
  console.error("[KAZAMA] Background monitor is not configured.");
  process.exit(1);
}

async function run(path, method = "POST") {
  try {
    const response = await fetch(base + path, {
      method,
      headers: { "x-kazama-monitor-secret": secret, "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(50_000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok !== true) {
      console.error("[KAZAMA] Background task deferred", { task: path, status: response.status });
      return false;
    }
    console.info("[KAZAMA] Background task checked", { task: path, ok: true });
    return true;
  } catch {
    console.error("[KAZAMA] Background task connection deferred", { task: path });
    return false;
  }
}

// Kosting invokes this command every minute; each invocation must exit after one cycle.
const results = await Promise.all([
  run("/api/activity-monitor/generations"),
  run("/api/activity-monitor/dispatch"),
  run("/api/telegram/progress", "GET")
]);
if (results.some((ok) => !ok)) process.exitCode = 1;
