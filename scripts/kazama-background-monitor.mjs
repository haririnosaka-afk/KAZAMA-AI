const base = String(process.env.NEXT_PUBLIC_SITE_URL || "https://kazamaai.my.id").replace(/\/$/, "");
const secret = String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET || "");
const intervalMs = 45_000;

if (!secret) {
  console.error("[KAZAMA] Background monitor is not configured.");
  process.exit(1);
}

async function run(path) {
  try {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "x-kazama-monitor-secret": secret, "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(280_000)
    });
    if (!response.ok) {
      console.error("[KAZAMA] Background task deferred", { task: path, status: response.status });
      return;
    }
    const result = await response.json().catch(() => ({}));
    console.info("[KAZAMA] Background task checked", { task: path, ok: result.ok === true });
  } catch {
    console.error("[KAZAMA] Background task connection deferred", { task: path });
  }
}

async function cycle() {
  await run("/api/activity-monitor/generations");
  await run("/api/activity-monitor/dispatch");
}

async function main() {
  console.info("[KAZAMA] Background monitoring started.");
  while (true) {
    await cycle();
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

main().catch(() => process.exit(1));
