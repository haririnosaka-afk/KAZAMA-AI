"use client";

import { useEffect, useState } from "react";

export type CustomerOverview = {
  profile: { id: string; email: string; balance: number; created_at: string };
  jobs: Array<{ id: string; model: string | null; status: string | null; result_url: string | null; created_at: string; customer_price_idr: number | null; duration_seconds: number | null; prompt: string | null }>;
  ledger: Array<{ amount_idr: number; note: string | null; entry_type: string | null; created_at: string }>;
  totals: { jobs: number; ledger: number };
};

export function useCustomerOverview() {
  const [data, setData] = useState<CustomerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/customer/overview", { cache: "no-store" })
      .then(async response => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || "Data akun belum dapat dimuat.");
        return payload as CustomerOverview;
      })
      .then(value => { if (active) setData(value); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Data akun belum dapat dimuat."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return { data, loading, error };
}

export function formatRupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value || 0));
}
export function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function formatModelName(value: string | null) {
  return String(value || "Video AI").replace(/\\s+(?:480p|720p|1080p)\\b/gi, "").replace(/\\s+/g, " ").trim();
}
export function formatStatus(value: string | null) {
  const labels: Record<string, string> = { completed: "Berhasil", succeeded: "Berhasil", processing: "Diproses", queued: "Menunggu", submitted: "Dikirim", failed: "Gagal", cancelled: "Dibatalkan" };
  const key = String(value || "").toLowerCase();
  return labels[key] || "Diproses";
}
