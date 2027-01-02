import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { UNIVERSE_VIDEO_MODELS } from "@/lib/universeai-video-catalog";

export function monitoringDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Monitoring service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

export function verifyMonitoringRequest(request: Request) {
  const expected = String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET || "");
  const supplied = String(request.headers.get("x-kazama-monitor-secret") || "");
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(supplied, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function resolveKazamaModelName(
  model: unknown,
  modelId: unknown,
  savedNames: Record<string, string> = {}
) {
  const id = String(modelId || "").trim().replace(/^universal:/, "");
  const rawModel = String(model || "").trim();
  const candidates = [
    id ? "universal:" + id : "",
    id,
    id ? "sml:" + id : "",
    rawModel
  ].filter(Boolean);
  const saved = candidates.map((key) => savedNames[key]).find(Boolean);
  const catalogById = id ? UNIVERSE_VIDEO_MODELS[id] : null;
  const catalogByName = Object.values(UNIVERSE_VIDEO_MODELS).find((item) => item.name === rawModel);
  let label = String(saved || catalogById?.name || catalogByName?.name || "");
  label = label
    .replace(/\b(?:240p|360p|480p|720p|1080p|1440p|2160p|2k|4k)\b/gi, "")
    .replace(/\s*[·|–-]?\s*(?:Rp\s*)?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?(?:\s*[-–]\s*(?:Rp\s*)?\d{1,3}(?:[.,]\d{3})+)?\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!label || /\bSML(?:GEN\d*)?\b|\bPOSBOT\b|\bPROVIDER\b|https?:\/\//i.test(label)) return "Model KAZAMA AI";
  return label.slice(0, 80);
}

export function maskMonitoringName(value: unknown) {
  const name = String(value || "").trim().replace(/\s+/g, " ");
  if (!name) return "Pengguna KAZAMA AI";
  const first = Array.from(name)[0] || "P";
  return first.toUpperCase() + "***";
}

export function formatRupiah(value: unknown) {
  const amount = Number(value || 0);
  return (amount < 0 ? "-Rp" : "Rp") + Math.abs(amount).toLocaleString("id-ID");
}

export function formatMonitoringReference(value: unknown) {
  const raw = String(value || "").trim();
  if (!raw) return "KZ-••••";
  const suffix = raw.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase();
  return "KZ-••••" + (suffix ? "-" + suffix : "");
}

export function formatMonitoringTime(value: unknown) {
  const date = value ? new Date(String(value)) : new Date();
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
}

export function monitoringEventMessage(
  row: any,
  userLabels: Record<string, string>,
  modelNames: Record<string, string>
) {
  const payload = row?.payload && typeof row.payload === "object" ? row.payload : {};
  const userId = String(payload.user_id || payload.affiliate_user_id || "");
  const account = userLabels[userId] || "Pengguna KAZAMA AI";
  const when = formatMonitoringTime(payload.updated_at || payload.credited_at || payload.created_at || row.created_at);
  const event = String(row.event_type || "");
  const lines: string[] = [];

  if (event === "monitoring_test") {
    const topic = row.target_topic === "activity" ? "ACTIVITY CENTER" : "LOG TOPUP";
    return "🧪 TES KONEKSI MONITORING KAZAMA AI\nTopik: " + topic + "\nStatus: Pengiriman otomatis aktif.\nWaktu: " + when + "\nCatatan: Ini pesan uji, bukan transaksi pelanggan.";
  }

  if (event.startsWith("generation_")) {
    const status = event.replace("generation_", "");
    const source = String(payload.source || "").toLowerCase() === "telegram" ? "🤖 Bot Telegram" : "🌐 Website";
    const model = resolveKazamaModelName(payload.model, payload.model_id, modelNames);
    const rawCode = String(payload.job_code || payload.public_code || payload.code || payload.job_id || row.source_id || "");
    const code = rawCode.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "—";

    if (status === "succeeded") {
      lines.push("💫 Video Kamu Sudah Siap! 💫");
      lines.push("Sukses");
      lines.push("━━━━━━━━━━━━━━━━━━");
      lines.push("📌 Kode      : " + code);
      lines.push("🥇 Kreator   : " + account);
      lines.push("📍 Dibuat di : " + source);
      lines.push("🎬 Model     : " + model);
      lines.push("⏰ Waktu     : " + when);
      lines.push("━━━━━━━━━━━━━━━━━━");
      lines.push("🤖 Powered by @KazamaAIBot");
      return lines.join("\n");
    }

    const statusMessages: Record<string, [string, string]> = {
      queued: ["🆕 Generate Video Dimulai", "Menunggu proses"],
      pending: ["🕓 Generate Video Menunggu", "Menunggu konfirmasi"],
      submission_unknown: ["⚠️ Pengiriman Perlu Rekonsiliasi", "Pengiriman belum terkonfirmasi; perlu pemeriksaan admin"],
      running: ["⏳ Video Sedang Diproses", "Sedang diproses"],
      submitted: ["📨 Permintaan Generate Diterima", "Permintaan diterima"],
      processing: ["⏳ Video Sedang Diproses", "Sedang diproses"],
      failed: ["❌ Generate Video Gagal", "Gagal"],
      blocked: ["⚠️ Generate Video Dibatalkan", "Dibatalkan"]
    };
    const [heading, label] = statusMessages[status] || ["🎬 Aktivitas Generator KAZAMA AI", "Aktivitas generator"];
    lines.push(heading);
    lines.push(label);
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("📌 Kode      : " + code);
    lines.push("🥇 Kreator   : " + account);
    lines.push("📍 Dibuat di : " + source);
    lines.push("🎬 Model     : " + model);
    lines.push("⏰ Waktu     : " + when);
    if (["failed", "blocked"].includes(status)) lines.push("Silakan periksa riwayat aktivitas di KAZAMA AI.");
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("🤖 Powered by @KazamaAIBot");
    return lines.join("\n");
  }

  if (event.startsWith("casaku_payment_")) {
    const status = event.replace("casaku_payment_", "");
    const labels: Record<string, string> = {
      pending: "MENUNGGU PEMBAYARAN",
      paid: payload.credited_at ? "PEMBAYARAN BERHASIL · SALDO MASUK" : "PEMBAYARAN TERKONFIRMASI",
      cancel: "TRANSAKSI DIBATALKAN",
      expired: "TRANSAKSI KEDALUWARSA"
    };
    lines.push("💳 TOPUP SALDO KAZAMA AI");
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("Status       : " + (labels[status] || "PEMBARUAN TRANSAKSI"));
    lines.push("Akun         : " + account);
    lines.push("Pembayaran   : " + formatRupiah(payload.amount_idr));
    if (payload.credit_amount_idr !== null && payload.credit_amount_idr !== undefined) {
      lines.push("Saldo masuk  : " + formatRupiah(payload.credit_amount_idr));
    }
    lines.push("Sumber       : " + (String(payload.source || "").toLowerCase() === "telegram" ? "Telegram" : "Website"));
    lines.push("Waktu        : " + when);
    lines.push("Referensi    : " + formatMonitoringReference(payload.transaction_id || row.source_id));
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("Laporan transaksi KAZAMA AI");
    return lines.join("\n");
  }

  if (event.startsWith("manual_topup_")) {
    const status = event.replace("manual_topup_", "");
    const labels: Record<string, string> = { pending: "TOPUP MENUNGGU PEMERIKSAAN", approved: "TOPUP DISETUJUI", rejected: "TOPUP DITOLAK" };
    lines.push("💳 TOPUP MANUAL KAZAMA AI");
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("Status       : " + (labels[status] || "PEMBARUAN TOPUP"));
    lines.push("Akun         : " + account);
    lines.push("Nominal      : " + formatRupiah(payload.amount_idr));
    lines.push("Metode       : " + String(payload.payment_method || "Manual"));
    lines.push("Waktu        : " + when);
    lines.push("Referensi    : " + formatMonitoringReference(payload.request_id || row.source_id));
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("Laporan transaksi KAZAMA AI");
    return lines.join("\n");
  }

  if (event === "ledger_refund" || event === "ledger_adjustment") {
    lines.push(event === "ledger_refund" ? "↩️ PENGEMBALIAN SALDO" : "💳 PENYESUAIAN SALDO");
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("Status       : " + (event === "ledger_refund" ? "REFUND BERHASIL" : "PENYESUAIAN ADMIN"));
    lines.push("Akun         : " + account);
    lines.push("Nominal      : " + formatRupiah(payload.amount_idr));
    lines.push("Waktu        : " + when);
    lines.push("Referensi    : " + formatMonitoringReference(payload.reference_id || row.source_id));
    lines.push("━━━━━━━━━━━━━━━━━━");
    lines.push("Mutasi saldo KAZAMA AI");
    return lines.join("\n");
  }

  if (event.startsWith("affiliate_withdrawal_")) {
    const status = event.replace("affiliate_withdrawal_", "").toUpperCase();
    lines.push("⭐ AKTIVITAS AFFILIATE KAZAMA AI");
    lines.push("Penarikan komisi: " + status);
    lines.push("Akun: " + account);
    lines.push("Nominal: " + formatRupiah(payload.amount_idr));
    lines.push("Metode: " + String(payload.payout_method || "—").toUpperCase());
    lines.push("Waktu: " + when);
    lines.push("Referensi: " + formatMonitoringReference(payload.withdrawal_id || row.source_id));
    return lines.join("\n");
  }

  if (event === "affiliate_commission") {
    lines.push("⭐ KOMISI AFFILIATE KAZAMA AI");
    lines.push("Affiliate: " + account);
    lines.push("Komisi: " + formatRupiah(payload.amount_idr));
    lines.push("Waktu: " + when);
    lines.push("Referensi: " + formatMonitoringReference(payload.commission_id || row.source_id));
    return lines.join("\n");
  }

  return "📋 AKTIVITAS KAZAMA AI\nWaktu: " + when + "\nReferensi: " + formatMonitoringReference(row.source_id || row.id);
}
