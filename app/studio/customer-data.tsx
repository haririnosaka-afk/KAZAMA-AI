"use client";

import { useEffect, useState } from "react";

export type CustomerOverview = {
  profile: { id: string; email: string; balance: number; created_at: string };
  jobs: Array<{ id: string; job_kind?: "video" | "creator" | "legacy"; recovery_available?: boolean; model: string | null; status: string | null; status_message?: string | null; result_url: string | null; created_at: string; customer_price_idr: number | null; duration_seconds: number | null; prompt: string | null; reference_counts?: { images: number; videos: number; audios: number }; progress?: number }>;
  ledger: Array<{ amount_idr: number; note: string | null; entry_type: string | null; created_at: string }>;
  totals: { jobs: number; ledger: number };
};

export function useCustomerOverview() {
  const [data, setData] = useState<CustomerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let running = false;
    const recoveryChecks = new Map<string, number>();
    const statusChecks = new Map<string, number>();
    const refresh = async () => {
      if (running || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
      running = true;
      try {
        const response = await fetch("/api/customer/overview", { cache: "no-store" });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || "Data akun belum dapat dimuat.");
        const value = payload as CustomerOverview;
        if (active) setData(value);
        const now = Date.now();
        const isPending = (job: CustomerOverview["jobs"][number]) =>
          ["submitted","queued","processing","submission_unknown"].includes(String(job.status||"").toLowerCase()) && Boolean(job.id);
        const activeJobs = value.jobs.filter(job => job.job_kind === "video" && isPending(job) && now - (statusChecks.get(job.id) || 0) >= 15000).slice(0, 10);
        const activeCreatorJobs = value.jobs.filter(job => job.job_kind === "creator" && isPending(job) && now - (statusChecks.get(job.id) || 0) >= 15000).slice(0, 10);
        const recoverableJobs = value.jobs.filter(job => job.job_kind === "video" && String(job.status||"").toLowerCase() === "failed" && job.recovery_available === true && now - (recoveryChecks.get(job.id) || 0) >= 60000).slice(0, 10);
        for (const job of [...activeJobs, ...activeCreatorJobs]) statusChecks.set(job.id, now);
        for (const job of recoverableJobs) recoveryChecks.set(job.id, now);
        await Promise.all([
          ...activeJobs.map(job => fetch("/api/studio/generate?id="+encodeURIComponent(job.id), { cache: "no-store" }).catch(() => null)),
          ...recoverableJobs.map(job => fetch("/api/studio/generate?id="+encodeURIComponent(job.id), { cache: "no-store" }).catch(() => null)),
          ...activeCreatorJobs.map(job => fetch("/api/studio/generate?id="+encodeURIComponent(job.id), { cache: "no-store" }).catch(() => null))
        ]);
        if (active) setError("");
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Data akun belum dapat dimuat.");
      } finally {
        running = false;
        if (active) setLoading(false);
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 15000);
    const onVisibilityChange = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => { active = false; clearInterval(timer); document.removeEventListener("visibilitychange", onVisibilityChange); };
  }, []);
  return { data, loading, error };
}

export function customerResultUrl(job: { id: string; job_kind?: "video" | "creator" | "legacy"; result_url?: string | null }) {
  if (job.job_kind === "creator" || job.job_kind === "video") return "/api/studio/result?id=" + encodeURIComponent(job.id);
  return String(job.result_url || "");
}
export function customerDownloadUrl(job: { id: string; job_kind?: "video" | "creator" | "legacy"; result_url?: string | null }) {
  const url = customerResultUrl(job);
  if (!url) return "";
  return url + (url.includes("?") ? "&" : "?") + "download=1";
}

export function formatRupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value || 0));
}
export function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function formatModelName(value: string | null) {
  return String(value || "Video AI").replace(/\s+(?:480p|720p|1080p)\b/gi, "").replace(/\s+/g, " ").trim();
}
export function formatStatus(value: string | null) {
  const labels: Record<string, string> = { completed: "Berhasil", succeeded: "Berhasil", processing: "Diproses", submission_unknown: "Memeriksa permintaan", queued: "Menunggu", submitted: "Dikirim", failed: "Gagal", cancelled: "Dibatalkan", legacy_review: "Perlu pemeriksaan admin" };
  const key = String(value || "").toLowerCase();
  return labels[key] || "Diproses";
}
