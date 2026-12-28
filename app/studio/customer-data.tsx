"use client";

import { useEffect, useState } from "react";

export type CustomerOverview = {
  profile: { id: string; email: string; balance: number; created_at: string };
  jobs: Array<{ id: string; provider?: string | null; provider_job_id?: string | null; provider_task_id?: string | null; model: string | null; status: string | null; result_url: string | null; created_at: string; customer_price_idr: number | null; duration_seconds: number | null; prompt: string | null; progress?: number; error_message?: string | null }>;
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
    const refresh = async () => {
      if (running) return;
      running = true;
      try {
        const response = await fetch("/api/customer/overview", { cache: "no-store" });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || "Data akun belum dapat dimuat.");
        const value = payload as CustomerOverview;
        if (active) setData(value);
        const activeJobs = value.jobs.filter(job => job.provider === "posbot" && ["submitted","queued","processing","submission_unknown"].includes(String(job.status||"").toLowerCase()) && job.id);
        const activeCreatorJobs = value.jobs.filter(job => ["creator","kupe_sml"].includes(String(job.provider||"")) && ["submitted","queued","processing","submission_unknown"].includes(String(job.status||"").toLowerCase()) && job.id);
        const now = Date.now();
        const recoverableJobs = value.jobs.filter(job => job.provider === "posbot" && String(job.status||"").toLowerCase() === "failed" && Boolean(job.provider_job_id || job.provider_task_id) && now - (recoveryChecks.get(job.id) || 0) >= 60000).slice(0, 10);
        for (const job of recoverableJobs) recoveryChecks.set(job.id, now);
        const creatorPending = activeCreatorJobs.filter(job => now - (recoveryChecks.get(job.id) || 0) >= 30000).slice(0, 10);
        for (const job of creatorPending) recoveryChecks.set(job.id, now);
        const pending = [...activeJobs, ...recoverableJobs];
        await Promise.all([
          ...pending.map(job => fetch("/api/posbot/generate?id="+encodeURIComponent(job.id), { cache: "no-store" }).catch(() => null)),
          ...creatorPending.map(job => fetch("/api/creator/generate?id="+encodeURIComponent(job.id), { cache: "no-store" }).catch(() => null))
        ]);
        if (pending.length || creatorPending.length) {
          const latest = await fetch("/api/customer/overview", { cache: "no-store" });
          const updated = await latest.json().catch(() => ({}));
          if (active && latest.ok && updated.ok) setData(updated as CustomerOverview);
        }
        if (active) setError("");
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Data akun belum dapat dimuat.");
      } finally {
        running = false;
        if (active) setLoading(false);
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 5000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return { data, loading, error };
}

export function customerResultUrl(job: { id: string; provider?: string | null; result_url?: string | null }) {
  if (job.provider === "kupe_sml") return "/api/creator/result?id=" + encodeURIComponent(job.id);
  return String(job.result_url || "");
}
export function customerDownloadUrl(job: { id: string; provider?: string | null; result_url?: string | null }) {
  const url = customerResultUrl(job);
  if (!url) return "";
  return job.provider === "kupe_sml" || job.provider === "creator" ? url + "&download=1" : url;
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
  const labels: Record<string, string> = { completed: "Berhasil", succeeded: "Berhasil", processing: "Diproses", submission_unknown: "Memeriksa permintaan", queued: "Menunggu", submitted: "Dikirim", failed: "Gagal", cancelled: "Dibatalkan" };
  const key = String(value || "").toLowerCase();
  return labels[key] || "Diproses";
}
