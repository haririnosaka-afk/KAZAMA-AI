"use client";

import { useEffect, useState } from "react";

type Model = { id: string; name: string; is_enabled: boolean; default_price_idr: number; price_idr: number; draft_price: string };

export default function AdminModelsPage() {
  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    setLoading(true); setError("");
    try {
      const [visibilityResponse, priceResponse] = await Promise.all([
        fetch("/api/admin/model-visibility", { cache: "no-store" }),
        fetch("/api/admin/model-pricing", { cache: "no-store" })
      ]);
      const [visibility, pricing] = await Promise.all([
        visibilityResponse.json().catch(() => ({})), priceResponse.json().catch(() => ({}))
      ]);
      if (!visibilityResponse.ok || !visibility.ok || !priceResponse.ok || !pricing.ok) {
        throw new Error(visibility.error || pricing.error || "Pengaturan model belum dapat dimuat.");
      }
      const enabledById = new Map((visibility.models || []).map((m: any) => [m.id, m.is_enabled]));
      setModels((pricing.models || []).map((m: any) => ({
        ...m, is_enabled: enabledById.get(m.id) !== false, draft_price: String(m.price_idr)
      })));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Pengaturan model belum dapat dimuat."); }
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

  async function savePrice(model: Model) {
    const price = Number(model.draft_price);
    if (!Number.isSafeInteger(price) || price < 0 || price > 1000000000) {
      setError("Harga harus berupa nominal Rupiah bulat antara Rp0 dan Rp1.000.000.000.");
      return;
    }
    setBusy(model.id + ":price"); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/model-pricing", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_id: model.id, price_idr: price }), cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Harga belum berhasil disimpan.");
      setModels(current => current.map(item => item.id === model.id ? { ...item, price_idr: price, draft_price: String(price) } : item));
      setNotice("Harga " + model.name + " berhasil diperbarui menjadi Rp" + price.toLocaleString("id-ID") + ".");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Harga belum berhasil disimpan."); }
    finally { setBusy(""); }
  }

  return <div className="admin-dashboard-page">
    <div className="eyebrow">AREA ADMIN · KAZAMA AI</div>
    <h1 style={{ fontSize: "clamp(34px,6vw,52px)", margin: "12px 0" }}>Pengaturan Model</h1>
    <p className="notice">Atur harga jual dan status tampil setiap model. Harga baru berlaku untuk generator website dan Telegram.</p>
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <section className="panel admin-section">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <h2>Daftar model</h2>
        <button className="button secondary" type="button" onClick={() => void refresh()} disabled={loading || !!busy}>Muat ulang</button>
      </div>
      {loading ? <p className="notice">Memuat daftar model...</p> : <div style={{ display: "grid", gap: 14 }}>
        {models.map(model => <div key={model.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 14, display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div><strong>{model.name}</strong><div className="notice">{model.is_enabled ? "Tampil di daftar" : "Disembunyikan"} · Harga saat ini Rp{model.price_idr.toLocaleString("id-ID")}</div></div>
            <button type="button" className={"button " + (model.is_enabled ? "secondary" : "")} disabled={!!busy} onClick={() => void toggle(model)}>
              {busy === model.id ? "Menyimpan..." : model.is_enabled ? "ON · Sembunyikan" : "OFF · Aktifkan"}
            </button>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
            <label className="form" style={{ flex: "1 1 180px", margin: 0 }}>Harga jual (Rupiah)
              <input type="number" min="0" max="1000000000" step="1000" inputMode="numeric" value={model.draft_price}
                onChange={event => setModels(current => current.map(item => item.id === model.id ? { ...item, draft_price: event.target.value } : item))} />
            </label>
            <button type="button" className="button" disabled={!!busy || String(model.price_idr) === model.draft_price} onClick={() => void savePrice(model)}>
              {busy === model.id + ":price" ? "Menyimpan..." : "Simpan Harga"}
            </button>
          </div>
          <p className="notice">Harga katalog awal: Rp{model.default_price_idr.toLocaleString("id-ID")}. Mengembalikan angka awal akan mengatur harga ke angka tersebut.</p>
        </div>)}
        {!models.length && <p className="notice">Belum ada model.</p>}
      </div>}
    </section>
  </div>;
}