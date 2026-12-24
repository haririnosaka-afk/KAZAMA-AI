"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CREATOR_MODELS, getCreatorModel, qualityLabel } from "@/lib/creator-catalog";

const rupiah = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value || 0);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function CreatorVideoPage() {
  const [modelId, setModelId] = useState(CREATOR_MODELS[0].id);
  const [quality, setQuality] = useState(CREATOR_MODELS[0].defaultQuality);
  const [duration, setDuration] = useState(String(CREATOR_MODELS[0].defaultDuration));
  const [aspect, setAspect] = useState(CREATOR_MODELS[0].defaultAspect);
  const [prompt, setPrompt] = useState("");
  const [images, setImages] = useState<File[]>([]);
  const [videos, setVideos] = useState<File[]>([]);
  const [audios, setAudios] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [disabledIds, setDisabledIds] = useState<string[]>([]);
  const [smlPrices, setSmlPrices] = useState<Record<string, number>>({});

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/model-visibility", { cache: "no-store" }).then(r => r.json()).catch(() => ({})),
      fetch("/api/model-pricing", { cache: "no-store" }).then(r => r.json()).catch(() => ({}))
    ]).then(([visibility, pricing]) => {
      if (!active) return;
      const disabled = Array.isArray(visibility.disabled) ? visibility.disabled : [];
      setDisabledIds(disabled);
      setSmlPrices(pricing.prices || {});
      const available = CREATOR_MODELS.filter(item => !disabled.includes("sml:" + item.id));
      if (available.length && !available.some(item => item.id === modelId)) chooseModel(available[0].id);
    });
    return () => { active = false; };
  }, []);

  const availableModels = useMemo(() => CREATOR_MODELS.filter(item => !disabledIds.includes("sml:" + item.id)), [disabledIds]);
  const model = useMemo(() => getCreatorModel(modelId) || availableModels[0] || CREATOR_MODELS[0], [modelId, availableModels]);
  const price = Number(smlPrices["sml:" + model.id] ?? (model.retailPrice[quality] || 0));

  function chooseModel(id: string) {
    const next = getCreatorModel(id);
    if (!next) return;
    setModelId(id);
    setQuality(next.defaultQuality);
    setDuration(String(next.defaultDuration));
    setAspect(next.defaultAspect);
    setPrompt("");
    setImages([]);
    setVideos([]);
    setAudios([]);
    setResult("");
    setProgress(0);
    setError("");
    setStatus("");
  }

  async function upload(file: File) {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/creator/upload", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok || !payload.url) throw new Error(payload.error || "File referensi belum berhasil diunggah.");
    return String(payload.url);
  }

  async function mediaDuration(file: File): Promise<number> {
    return new Promise((resolve, reject) => {
      const element = document.createElement("video");
      const objectUrl = URL.createObjectURL(file);
      const cleanup = () => URL.revokeObjectURL(objectUrl);
      element.preload = "metadata";
      element.onloadedmetadata = () => {
        const seconds = Number(element.duration);
        cleanup();
        if (Number.isFinite(seconds) && seconds > 0) resolve(seconds);
        else reject(new Error("Durasi video referensi tidak dapat dibaca."));
      };
      element.onerror = () => { cleanup(); reject(new Error("Video referensi tidak dapat dibaca.")); };
      element.src = objectUrl;
    });
  }
  async function audioDuration(file: File): Promise<number> {
    return new Promise((resolve, reject) => {
      const element = document.createElement("audio");
      const objectUrl = URL.createObjectURL(file);
      const cleanup = () => URL.revokeObjectURL(objectUrl);
      element.preload = "metadata";
      element.onloadedmetadata = () => {
        const seconds = Number(element.duration);
        cleanup();
        if (Number.isFinite(seconds) && seconds > 0) resolve(seconds);
        else reject(new Error("Durasi audio referensi tidak dapat dibaca."));
      };
      element.onerror = () => { cleanup(); reject(new Error("Audio referensi tidak dapat dibaca.")); };
      element.src = objectUrl;
    });
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setResult("");
    setProgress(0);
    if (!prompt.trim()) { setError("Silakan isi prompt terlebih dahulu."); return; }
    if (prompt.length > model.promptMax) { setError("Prompt melebihi batas karakter model."); return; }
    if (images.length > model.maxImages || videos.length > model.maxVideos || audios.length > model.maxAudios) {
      setError("Jumlah file referensi melebihi batas model."); return;
    }
    if (images.length < Number(model.minImages || 0)) {
      setError("Model ini memerlukan minimal " + model.minImages + " foto referensi."); return;
    }

    try {
      if (videos.length) {
        const lengths = await Promise.all(videos.map(mediaDuration));
        if (model.id === "wan30_premium" && lengths.reduce((sum, value) => sum + value, 0) > 15) {
          setError("Total durasi video referensi untuk model ini maksimal 15 detik."); return;
        }
        if (model.id.startsWith("seedance25") && lengths.reduce((sum, value) => sum + value, 0) > 30) {
          setError("Total durasi video referensi maksimal 30 detik."); return;
        }
        if (model.id.startsWith("happywan") && lengths.some((value) => value > 45)) {
          setError("Durasi setiap video referensi maksimal 45 detik."); return;
        }
      }
      if (audios.length) {
        const lengths = await Promise.all(audios.map(audioDuration));
        const max = model.id.startsWith("happywan") ? 45 : 30;
        if (lengths.some((value) => value < 2 || value > max)) {
          setError("Durasi audio referensi harus 2–" + max + " detik."); return;
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Media referensi tidak dapat diperiksa.");
      return;
    }

    setBusy(true);
    setStatus("Menyiapkan file referensi...");
    try {
      const [imageUrls, videoUrls, audioUrls] = await Promise.all([
        Promise.all(images.map(upload)), Promise.all(videos.map(upload)), Promise.all(audios.map(upload))
      ]);
      setStatus("Memulai pembuatan video...");
      const idem = crypto.randomUUID();
      const response = await fetch("/api/creator/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idem },
        body: JSON.stringify({
          model: model.id, prompt, duration: Number(duration), resolution: quality,
          aspect_ratio: aspect, images: imageUrls, videos: videoUrls, audios: audioUrls
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.error || "Video belum dapat dimulai.");
      setStatus("Video sedang diproses. Pembaruan diperiksa berkala...");
      for (let attempt = 0; attempt < 120; attempt++) {
        await wait(30000);
        const poll = await fetch("/api/creator/generate?id=" + encodeURIComponent(String(payload.job_id)), { cache: "no-store" });
        const state = await poll.json().catch(() => ({}));
        if (!poll.ok || !state.ok) continue;
        const job = state.job || {};
        setProgress((current) => Math.max(current, Math.min(99, Number(job.progress || 10))));
        if (job.status === "succeeded" && job.url) {
          setProgress(100);
          setResult(String(job.url));
          setStatus("Video berhasil dibuat dan siap diputar.");
          return;
        }
        if (job.status === "failed") throw new Error(job.error || "Video belum berhasil dibuat.");
        setStatus("Video sedang diproses...");
      }
      setStatus("Pekerjaan masih berjalan. Status dapat diperiksa kembali melalui menu Riwayat.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Video belum berhasil diproses.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  return <main className="shell customer-page">
    <section className="customer-page-heading">
      <div className="eyebrow">STUDIO KREATIF KAZAMA AI</div>
      <h1>Video Generator</h1>
      <p className="notice">Pilih model, kualitas, durasi, dan media referensi. Harga ditampilkan sebelum video dibuat.</p>
    </section>
    {error && <p className="notice" role="alert">{error}</p>}
    {availableModels.length === 0 ? <p className="notice">Saat ini belum ada model yang tersedia.</p> : <form className="panel" onSubmit={generate}>
      <label>Model video
        <select value={modelId} disabled={busy} onChange={(event) => chooseModel(event.target.value)}>
          {availableModels.map((item) => <option key={item.id} value={item.id}>{item.label} — mulai {rupiah(smlPrices["sml:" + item.id] ?? Math.min(...Object.values(item.retailPrice)))}</option>)}
        </select>
      </label>
      <div className="form-grid">
        <label>Kualitas
          <select value={quality} disabled={busy} onChange={(event) => setQuality(event.target.value as typeof quality)}>
            {model.qualities.map((item) => <option key={item} value={item}>{qualityLabel(item)}</option>)}
          </select>
        </label>
        <label>Durasi
          <select value={duration} disabled={busy} onChange={(event) => setDuration(event.target.value)}>
            {model.durations.map((item) => <option key={item} value={item}>{item} detik</option>)}
          </select>
        </label>
      </div>
      <p className="notice">Harga pembuatan: <strong>{rupiah(price)}</strong></p>
      <label>Rasio video
        <select value={aspect} disabled={busy} onChange={(event) => setAspect(event.target.value)}>
          {model.aspectRatios.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label>Prompt
        <textarea rows={5} value={prompt} disabled={busy} maxLength={model.promptMax} onChange={(event) => setPrompt(event.target.value)} placeholder="Jelaskan adegan, subjek, gerakan, suasana, dan gaya video yang diinginkan."/>
        <span className="notice">{prompt.length.toLocaleString("id-ID")} / {model.promptMax.toLocaleString("id-ID")} karakter</span>
      </label>
      {model.maxImages > 0 && <label>Foto referensi {model.minImages ? "(minimal " + model.minImages + ")" : "(opsional)"} · maksimal {model.maxImages}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(event) => setImages(Array.from(event.target.files || []).slice(0, model.maxImages))}/>
        <span className="notice">{images.length} foto dipilih</span>
      </label>}
      {model.maxVideos > 0 && <label>Video referensi (opsional) · maksimal {model.maxVideos}
        <input type="file" accept="video/mp4,video/quicktime,video/webm" multiple disabled={busy} onChange={(event) => setVideos(Array.from(event.target.files || []).slice(0, model.maxVideos))}/>
        <span className="notice">{videos.length} video dipilih</span>
      </label>}
      {model.maxAudios > 0 && <label>Audio referensi (opsional) · maksimal {model.maxAudios}
        <input type="file" accept="audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav" multiple disabled={busy} onChange={(event) => setAudios(Array.from(event.target.files || []).slice(0, model.maxAudios))}/>
        <span className="notice">{audios.length} audio dipilih</span>
      </label>}
      <div className="actions">
        <button className="button" type="submit" disabled={busy}>{busy ? "Sedang memproses..." : "Buat Video"}</button>
      </div>
      {status && <section className="panel" aria-live="polite">
        <p className="notice">{status}</p>
        <div className="progress-track"><div className="progress-fill" style={{ width: progress + "%" }}/></div>
        <p className="notice">{progress}%</p>
      </section>}
      {result && <section className="panel">
        <h2>Hasil Video</h2>
        <video controls playsInline preload="metadata" src={result} style={{ width: "100%", borderRadius: 12, background: "#000" }}/>
      </section>}
    </form>}
  </main>;
}
