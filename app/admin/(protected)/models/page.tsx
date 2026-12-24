"use client";

import { useEffect, useState } from "react";

type Model = { id: string; name: string; is_enabled: boolean };

export default function AdminModelsPage() {
  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/model-visibility", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Daftar model belum dapat dimuat.");
      setModels(data.models || []);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Daftar model belum dapat dimuat."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  async function toggle(model: Model) {
    const next = !model.is_enabled;
    setBusy(model.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/model-visibility", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_id: model.id, is_enabled: next }), cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Status model belum berhasil disimpan.");
      setModels(current => current.map(item => item.id === model.id ? { ...item, is_enabled: next } : item));
      setNotice(model.name + (next ? " diaktifkan." : " disembunyikan dari daftar."));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Status model belum berhasil disimpan."); }
    finally { setBusy(""); }
  }

  return <div className="admin-dashboard-page">
    <div className="eyebrow">AREA ADMIN · KAZAMA AI</div>
    <h1 style={{ fontSize: "clamp(34px,6vw,52px)", margin: "12px 0" }}>Pengaturan Model</h1>
    <p className="notice">Aktifkan model agar tampil di daftar generator website dan Telegram. Nonaktifkan untuk menyembunyikannya dari kedua daftar.</p>
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <section className="panel admin-section">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <h2>Daftar model</h2>
        <button className="button secondary" type="button" onClick={() => void refresh()} disabled={loading || !!busy}>Muat ulang</button>
      </div>
      {loading ? <p className="notice">Memuat daftar model...</p> : <div style={{ display: "grid", gap: 10 }}>
        {models.map(model => <div key={model.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
          <div><strong>{model.name}</strong><div className="notice">{model.is_enabled ? "Tampil di daftar" : "Disembunyikan"}</div></div>
          <button type="button" className={"button " + (model.is_enabled ? "secondary" : "")} disabled={!!busy} onClick={() => void toggle(model)}>
            {busy === model.id ? "Menyimpan..." : model.is_enabled ? "ON · Sembunyikan" : "OFF · Aktifkan"}
          </button>
        </div>)}
        {!models.length && <p className="notice">Belum ada model.</p>}
      </div>}
    </section>
  </div>;
}