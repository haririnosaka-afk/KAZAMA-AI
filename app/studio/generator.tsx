"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { KAZAMA_MODELS } from "@/lib/models";

type Job = { id: string; status: string; progress?: number; result_url?: string | null };
const money = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

export default function Generator() {
  const router = useRouter();
  const [modelId, setModelId] = useState(KAZAMA_MODELS[0].id);
  const [prompt, setPrompt] = useState("");
  const [images, setImages] = useState("");
  const [videos, setVideos] = useState("");
  const [aspect, setAspect] = useState("9:16");
  const [fps, setFps] = useState<30 | 60>(60);
  const [mode, setMode] = useState<"t2v" | "i2v" | "r2v">("t2v");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const [progress, setProgress] = useState(0);
  const [providerProgressSeen, setProviderProgressSeen] = useState(false);
  const [message, setMessage] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const model = useMemo(() => KAZAMA_MODELS.find(m => m.id === modelId) ?? KAZAMA_MODELS[0], [modelId]);
  const imageList = images.split("\n").map(x => x.trim()).filter(Boolean);
  const videoList = videos.split("\n").map(x => x.trim()).filter(Boolean);
  async function uploadFiles(fileList: FileList | null, kind: "image" | "video") {
    if (!fileList?.length) return;
    const files = Array.from(fileList);
    const current = kind === "image" ? imageList.length : videoList.length;
    const maximum = kind === "image" ? model.maxImages : model.maxVideos;
    if (files.length + current > maximum) { setUploadMessage("Jumlah file melebihi batas model."); return; }
    setUploading(true); setUploadMessage("Mengunggah media...");
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/uploads", { method: "POST", body: form });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error || "Unggah media gagal.");
        uploaded.push(data.url);
      }
      if (kind === "image") setImages(previous => [...previous.split(String.fromCharCode(10)).map(x => x.trim()).filter(Boolean), ...uploaded].join(String.fromCharCode(10)));
      else setVideos(previous => [...previous.split(String.fromCharCode(10)).map(x => x.trim()).filter(Boolean), ...uploaded].join(String.fromCharCode(10)));
      setUploadMessage(files.length + " file berhasil diunggah.");
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : "Unggah media gagal.");
    } finally { setUploading(false); }
  }


  useEffect(() => {
    if (!job || job.status === "succeeded" || job.status === "failed" || job.status === "blocked") return;
    let stopped = false;
    const poll = async () => {
      try {
        const response = await fetch("/api/generate/" + job.id, { cache: "no-store" });
        const data = await response.json();
        if (stopped) return;
        if (!response.ok || !data.ok) throw new Error(data.error || "Status belum dapat diperiksa.");
        setJob({ id: job.id, status: data.status, progress: data.progress, result_url: data.result_url });
        if (data.status === "succeeded") { setProgress(100); setMessage("Video selesai dibuat."); router.refresh(); }
        else if (data.status === "failed" || data.status === "blocked") { setMessage("Pembuatan belum berhasil. Jika saldo sudah terpotong, pengembalian akan diproses otomatis."); router.refresh(); }
        else if (typeof data.progress === "number") { setProviderProgressSeen(true); setProgress(Math.max(0, Math.min(100, data.progress))); }
        else if (!providerProgressSeen) setProgress(current => Math.min(90, current + 5));
      } catch {
        if (!stopped) setMessage("Sedang menunggu pembaruan status. Proses tetap berjalan.");
      }
    };
    const timer = window.setInterval(poll, 7000);
    void poll();
    return () => { stopped = true; window.clearInterval(timer); };
  }, [job?.id, job?.status, providerProgressSeen, router]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setMessage(""); setJob(null); setProgress(10); setProviderProgressSeen(false);
    try {
      const response = await fetch("/api/generate", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ model: model.id, prompt, image_urls: imageList, video_urls: videoList, aspect_ratio: aspect, fps, mode })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Permintaan belum dapat dikirim.");
      setJob({ id: data.job_id, status: data.status, progress: 10 });
      if (data.status === "failed") { setMessage(data.message || "Pembuatan gagal. Saldo telah dikembalikan."); setProgress(100); router.refresh(); }
      else if (data.status === "refund_pending") { setMessage(data.message || "Pengembalian saldo sedang diproses."); setProgress(95); }
      else { setMessage("Permintaan diterima. Sedang menyiapkan video."); setProgress(15); }
    } catch (error) {
      setProgress(0);
      setMessage(error instanceof Error ? error.message : "Terjadi kendala. Silakan coba lagi.");
    } finally { setBusy(false); }
  }

  return <section className="generator panel">
    <div className="eyebrow">BUAT VIDEO</div>
    <h2 style={{ fontSize: 28, margin: "10px 0" }}>Generator KAZAMA AI</h2>
    <form onSubmit={submit} className="generator-form">
      <label>Model
        <select value={modelId} onChange={e => { setModelId(e.target.value); setJob(null); setProgress(0); setMessage(""); }}>
          {KAZAMA_MODELS.map(m => <option key={m.id} value={m.id}>{m.name} — {money(m.priceIdr)}</option>)}
        </select>
      </label>
      {model.input !== "upscale" && <label>Prompt {model.input === "motion-control" ? "(opsional)" : ""}
        <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={4} maxLength={model.id === "wan3_ref_720p_30s" ? 10000 : model.id === "kling4_ref_720p_15s" || model.id === "kling_30_std" || model.id === "happywan_480p_25s" ? 2500 : model.id === "sd26_720p_30s" ? 20000 : 8000} placeholder="Jelaskan video yang ingin dibuat..." />
      </label>}
      {model.id === "sd26_720p_30s" && <label>Mode pembuatan<select value={mode} onChange={e => setMode(e.target.value as "t2v" | "i2v" | "r2v")}><option value="t2v">Teks ke Video</option><option value="i2v">Foto ke Video</option><option value="r2v">Referensi ke Video</option></select></label>}
      {model.maxImages > 0 && <label>URL foto referensi (satu URL per baris)
        <textarea value={images} onChange={e => setImages(e.target.value)} rows={3} placeholder="https://alamat-gambar-publik..." />
        <small>Maksimal {model.maxImages} foto. Untuk mode teks, foto tidak diperlukan.</small><input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={e => { void uploadFiles(e.target.files, "image"); e.currentTarget.value = ""; }} />
      </label>}
      {model.id === "kling4_ref_720p_15s" && <small>Gunakan penanda @Image1 atau @Video1 di prompt untuk merujuk media.</small>}
      {model.id === "wan3_ref_720p_30s" && <small>Total durasi video referensi ditambah durasi hasil tidak boleh melebihi 30 detik.</small>}
      {model.id === "sd26_720p_30s" && <small>Mode ini mendukung audio. Foto wajah manusia asli dapat ditolak oleh pemeriksaan model.</small>}
      {model.maxVideos > 0 && <label>URL video referensi (satu URL per baris)
        <textarea value={videos} onChange={e => setVideos(e.target.value)} rows={3} placeholder="https://alamat-video-publik..." />
        <small>Maksimal {model.maxVideos} video.</small><input type="file" accept="video/mp4,video/quicktime,video/webm" multiple disabled={uploading} onChange={e => { void uploadFiles(e.target.files, "video"); e.currentTarget.value = ""; }} />
      </label>}
      {model.id !== "happywan_ref_720p_30s" && model.id !== "happywan_ref_480p_30s" && model.id !== "happywan_ref_720p_45s" && model.id !== "happywan_ref_480p_45s" && <label>Rasio video
        <select value={aspect} onChange={e => setAspect(e.target.value)}><option value="9:16">Vertikal 9:16</option><option value="16:9">Horizontal 16:9</option>{model.id !== "happywan_480p_25s" && <option value="1:1">Kotak 1:1</option>}</select>
      </label>}
      {model.input === "upscale" && <div className="generator-options"><p className="muted">Peningkatan otomatis 2x/4x, maksimal 4K.</p><label>FPS<select value={fps} onChange={e => setFps(Number(e.target.value) as 30 | 60)}><option value={60}>60 FPS</option><option value={30}>30 FPS</option></select></label></div>}
      <div className="generator-summary"><span>Biaya pembuatan</span><strong>{money(model.priceIdr)}</strong></div>
      <button className="primary" type="submit" disabled={busy || uploading || !!job && !["succeeded","failed","blocked"].includes(job.status)}>{busy ? "Mengirim..." : "Mulai buat video"}</button>
    </form>
    {uploadMessage && <p className="muted" aria-live="polite">{uploadMessage}</p>}
    {(message || job) && <div className="job-status" aria-live="polite">
      <strong>{job?.status === "succeeded" ? "Selesai" : job?.status === "failed" ? "Belum berhasil" : "Status pembuatan"}</strong>
      {job && !["failed","blocked","succeeded"].includes(job.status) && <><div className="progress-track"><div className="progress-fill" style={{ width: progress + "%" }} /></div><small>{progress}%</small></>}
      <p>{message}</p>
      {job?.status === "succeeded" && job.result_url && <a className="primary result-link" href={job.result_url} target="_blank" rel="noreferrer">Buka video hasil</a>}
      {job && ["failed","blocked","succeeded"].includes(job.status) && <button className="secondary" type="button" onClick={() => { setJob(null); setProgress(0); setMessage(""); }}>Buat video lain</button>}
    </div>}
  </section>;
}
