"use client";

import { useCallback, useEffect, useState } from "react";

type LabModel = {
  id: string;
  label: string;
  family: string;
  authorized: boolean;
  capabilityFound: boolean;
  resolutions: string[];
  durations: number[];
  selectedResolutions: string[];
  selectedDurationRange: number[];
  suggestedRetailPriceIdr: Record<string, number>;
  retailPriceStatus: "owner_set" | "pending";
  notes: string | null;
  readyForPaidTest: boolean;
};
type LabResult = { ok: boolean; error?: string; checkedAt?: string; generationEnabled?: boolean; models?: LabModel[] };

const money = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

export default function AdminVideoLabClient() {
  const [result, setResult] = useState<LabResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/video-lab/models", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "Pemeriksaan belum berhasil.");
      setResult(payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Pemeriksaan belum berhasil.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-muted-foreground">KAZAMA AI · Admin</p>
          <h1 className="text-2xl font-bold">Video Model Lab</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Pemeriksaan akses model dan spesifikasi API. Halaman ini hanya untuk admin dan belum menjalankan generate.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50">{loading ? "Memeriksa…" : "Periksa ulang"}</button>
      </header>

      <section className="rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>Status Lab</strong>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">READ ONLY · GENERATE NONAKTIF</span>
        </div>
        <p className="mt-2 text-sm">Tidak ada video berbayar yang dibuat dari pemeriksaan ini. Harga Muse Rp5.000 sudah ditetapkan pemilik; harga model lainnya masih menunggu keputusan.</p>
        {result?.checkedAt && <p className="mt-2 text-xs text-muted-foreground">Pemeriksaan terakhir: {new Date(result.checkedAt).toLocaleString("id-ID")}</p>}
        {loading && <p className="mt-3 text-sm">Memeriksa daftar izin dan spesifikasi…</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      </section>

      {result?.models && <section className="grid gap-3 md:grid-cols-2">
        {result.models.map(model => {
          const status = model.authorized && model.capabilityFound && model.resolutions.length > 0 && model.durations.length > 0;
          return <article key={model.id} className="rounded-xl border p-4">
            <div className="flex items-start justify-between gap-3">
              <div><h2 className="font-semibold">{model.label}</h2><p className="text-xs text-muted-foreground">{model.family}</p></div>
              <span className={status ? "rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800" : "rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900"}>{status ? "Siap diverifikasi" : "Belum siap"}</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-muted-foreground">Akses key</dt><dd>{model.authorized ? "Diizinkan" : "Belum terkonfirmasi"}</dd></div>
              <div><dt className="text-muted-foreground">Spesifikasi</dt><dd>{model.capabilityFound ? "Ditemukan" : "Tidak ditemukan"}</dd></div>
              <div><dt className="text-muted-foreground">Resolusi tersedia</dt><dd>{model.resolutions.join(", ") || "Belum terverifikasi"}</dd></div>
              <div><dt className="text-muted-foreground">Durasi tersedia</dt><dd>{model.durations.length === 2 ? model.durations[0] + "–" + model.durations[1] + " detik" : "Belum terverifikasi"}</dd></div>
            </dl>
            <div className="mt-3 border-t pt-3">
              <p className="text-xs text-muted-foreground">{model.retailPriceStatus === "owner_set" ? "Harga jual ditetapkan pemilik" : "Referensi harga sementara · belum ditetapkan"}</p>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">{Object.entries(model.suggestedRetailPriceIdr).map(([resolution, price]) => <span key={resolution}>{resolution}: <strong>{money(price)}</strong></span>)}</div>
            </div>
            {model.notes && <p className="mt-3 text-xs text-amber-800">{model.notes}</p>}
            <p className="mt-3 break-all text-[11px] text-muted-foreground">ID internal: {model.id}</p>
          </article>;
        })}
      </section>}
    </main>
  );
}
