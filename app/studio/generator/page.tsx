"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

type Model = {
  id: string;
  name: string;
  max_images: number;
  max_videos: number;
  max_prompt_length: number;
  modes: string[];
  duration: number;
  price_idr: number;
  status?: string;
};

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export default function CustomerVideoGeneratorPage() {
  const router = useRouter();
  const [models, setModels] = useState<Model[]>([]);
  const [modelId, setModelId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [images, setImages] = useState<File[]>([]);
  const [videos, setVideos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [resultUrl, setResultUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const supabase = createSupabaseBrowserClient();
        const [auth] = await Promise.all([
          supabase.auth.getUser(),
          loadModels(active)
        ]);
        if (!active) return;
        if (!auth.data.user) { router.replace("/login?next=/studio/generator"); return; }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Studio belum dapat dibuka. Silakan coba kembali.");
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => { active = false; };
  }, [router]);

  async function loadModels(active = true) {
    const response = await fetch("/api/posbot/models", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error("Daftar model belum berhasil dimuat. Silakan muat ulang.");
    if (active) {
      const allowed = new Set(["kling_30_std", "happywan_ref_480p_30s"]);
      const visible = (payload.models || [])
        .filter((item: Model) => allowed.has(item.id))
        .map((item: Model) => ({
          ...item,
          name: item.id === "happywan_ref_480p_30s" ? "Seedance 2.5 R2V 30s" : "Motion Control 3.0 30s"
        }))
        .sort((a: Model, b: Model) => a.id === "kling_30_std" ? -1 : b.id === "kling_30_std" ? 1 : 0);
      setModels(visible);
      setModelId(current => current && visible.some((item: Model) => item.id === current) ? current : (visible[0]?.id || ""));
    }
  }

  const selected = useMemo(() => models.find(item => item.id === modelId) || null, [models, modelId]);
  const rupiah = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value || 0);

  function resetForm() {
    setImages([]);
    setVideos([]);
    setPrompt("");
    setResultUrl("");
    setError("");
    setProgress(0);
    setStatus("");
  }

  async function upload(file: File) {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/posbot/upload", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok || !payload.url) throw new Error(payload.error || "File referensi gagal diunggah. Periksa file, lalu coba kembali.");
    return String(payload.url);
  }

  async function getVideoDuration(file: File): Promise<number> {
    return await new Promise((resolve, reject) => {
      const video = document.createElement("video");
      const objectUrl = URL.createObjectURL(file);
      const cleanup = () => URL.revokeObjectURL(objectUrl);
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        const seconds = Number(video.duration);
        cleanup();
        if (Number.isFinite(seconds) && seconds > 0) resolve(Math.ceil(seconds));
        else reject(new Error("Durasi video tidak dapat dibaca."));
      };
      video.onerror = () => { cleanup(); reject(new Error("Video referensi tidak dapat dibaca.")); };
      video.src = objectUrl;
    });
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    setError("");
    setResultUrl("");
    setProgress(0);

    if (selected.id === "kling_30_std" && (images.length !== 1 || videos.length !== 1)) {
      setError("Motion Control memerlukan tepat 1 foto karakter dan 1 video gerakan.");
      return;
    }
    if (selected.id === "happywan_ref_480p_30s" && (!prompt.trim() || images.length < 1 || images.length > 50)) {
      setError("Seedance 2.5 memerlukan prompt dan 1–50 foto referensi.");
      return;
    }
    if (prompt.length > selected.max_prompt_length) {
      setError("Prompt melebihi batas karakter model yang dipilih.");
      return;
    }

    let totalVideoDuration = 0;
    try {
      if (videos.length) {
        const durations = await Promise.all(videos.map(getVideoDuration));
        totalVideoDuration = durations.reduce((sum, value) => sum + value, 0);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Durasi video referensi tidak dapat dibaca.");
      return;
    }
    if (selected.id === "kling_30_std" && totalVideoDuration > 30) {
      setError("Durasi video gerakan maksimal 30 detik.");
      return;
    }

    setBusy(true);
    setStatus("Mengunggah file referensi...");
    try {
      const [imageUrls, videoUrls] = await Promise.all([
        Promise.all(images.map(upload)),
        Promise.all(videos.map(upload))
      ]);
      setStatus("Mengirim permintaan pembuatan video...");
      const response = await fetch("/api/posbot/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          model: selected.id,
          prompt,
          images: imageUrls,
          videos: videoUrls,
          mode: selected.modes[0],
          duration: selected.duration,
          total_video_duration: totalVideoDuration
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.error || "Video belum dapat dimulai.");

      setStatus("Video sedang dibuat. Mohon tunggu...");
      for (let attempt = 0; attempt < 60; attempt++) {
        await delay(5000);
        const poll = await fetch("/api/posbot/generate?id=" + encodeURIComponent(String(payload.job_id)), { cache: "no-store" });
        const state = await poll.json().catch(() => ({}));
        if (!poll.ok || !state.ok) continue;
        const job = state.job || {};
        const value = job.progress;
        setProgress(value === null || value === undefined ? Math.min(90, 10 + Math.floor((attempt + 1) * 80 / 60)) : Math.min(99, Math.round(Number(value))));
        if (job.status === "completed" && job.url) {
          setProgress(100);
          setResultUrl(job.url);
          setStatus("Video berhasil dibuat.");
          return;
        }
        if (job.status === "failed") throw new Error("Video gagal dibuat. Jika saldo terpotong, pengembalian akan diproses otomatis.");
      }
      setStatus("Video masih diproses. Silakan periksa kembali melalui riwayat beberapa saat lagi.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Video belum berhasil diproses.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  if (authLoading) return <main className="shell"><section className="panel" style={{ maxWidth: 620, margin: "48px auto", textAlign: "center" }}><p className="notice">Memeriksa akun dan menyiapkan Studio...</p></section></main>;

  return <main className="shell customer-page">
    <section className="customer-page-heading">
      <div className="eyebrow">STUDIO KREATIF KAZAMA AI</div>
      <h1>Video Generator</h1>
      <p className="notice">Pilih model, ikuti petunjuk input, lalu periksa harga sebelum memulai.</p>
    </section>
    {error && <p className="notice" role="alert">{error}</p>}
    <form className="panel" onSubmit={generate}>
      <label>Pilih model video
        <select value={modelId} onChange={event => { setModelId(event.target.value); resetForm(); }} disabled={busy || models.length === 0}>
          {models.map(item => <option key={item.id} value={item.id} disabled={item.status === "offline"}>{item.name} — {rupiah(item.price_idr)}{item.status === "offline" ? " · Tidak tersedia" : ""}</option>)}
        </select>
      </label>
      {selected && <>
        <p className="notice">Harga: <strong>{rupiah(selected.price_idr)}</strong> · Durasi hasil: 30 detik</p>
        <p className="notice">{selected.id === "kling_30_std"
          ? "Unggah tepat 1 foto karakter dan 1 video gerakan. Video gerakan maksimal 30 detik. Prompt tidak diperlukan."
          : "Wajib isi prompt dan unggah 1–50 foto referensi. Durasi video hasil 30 detik; rasio mengikuti foto referensi."}</p>
      </>}
      {selected?.id === "happywan_ref_480p_30s" && <label>Prompt
        <textarea rows={5} value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={selected.max_prompt_length} placeholder="Ceritakan gerakan, suasana, dan gaya video yang ingin dibuat." />
        <span className="notice">{prompt.length.toLocaleString("id-ID")} / {selected.max_prompt_length.toLocaleString("id-ID")} karakter</span>
      </label>}
      {selected && selected.max_images > 0 && <label>{selected.id === "kling_30_std" ? "Foto karakter (wajib tepat 1)" : "Foto referensi (wajib 1–50)"}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple={selected.max_images > 1} disabled={busy} onChange={event => { setImages(Array.from(event.target.files || []).slice(0, selected.max_images)); event.currentTarget.value = ""; }} />
        <span className="notice">{images.length} foto dipilih</span>
        {images.map((file, index) => <div key={file.name + file.size + index} className="notice customer-file-row"><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={() => setImages(current => current.filter((_, i) => i !== index))}>Hapus</button></div>)}
      </label>}
      {selected && selected.max_videos > 0 && <label>Video gerakan (wajib tepat 1)
        <input type="file" accept="video/mp4,video/quicktime,video/webm" multiple={selected.max_videos > 1} disabled={busy} onChange={event => { setVideos(Array.from(event.target.files || []).slice(0, selected.max_videos)); event.currentTarget.value = ""; }} />
        <span className="notice">{videos.length} video dipilih · maksimal 30 detik</span>
        {videos.map((file, index) => <div key={file.name + file.size + index} className="notice customer-file-row"><span>{file.name}</span><button type="button" className="textButton" disabled={busy} onClick={() => setVideos(current => current.filter((_, i) => i !== index))}>Hapus</button></div>)}
      </label>}
      <div className="actions">
        <button className="button" type="submit" disabled={busy || !selected || selected.status === "offline"}>{busy ? "Sedang memproses..." : "Buat Video"}</button>
        <button className="button secondary" type="button" disabled={busy || (!images.length && !videos.length && !prompt)} onClick={resetForm}>Kosongkan formulir</button>
      </div>
      {status && <p className="notice">{status} {busy && progress > 0 ? progress + "%" : ""}</p>}
      {busy && <div style={{ height: 8, background: "#273449", borderRadius: 99, overflow: "hidden" }}><div style={{ height: "100%", width: progress + "%", background: "#8b5cf6", transition: "width .3s" }} /></div>}
      {resultUrl && <div className="panel"><h2>Video berhasil dibuat</h2><video src={resultUrl} controls playsInline style={{ width: "100%", borderRadius: 12 }} /><p><a className="button" href={resultUrl} target="_blank" rel="noreferrer">Lihat video</a></p></div>}
    </form>
  </main>;
}
