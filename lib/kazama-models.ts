export type KazamaModel = {
  id: string;
  name: string;
  cost: number;
  salePrice: number;
  input: string;
  maxPromptLength?: number;
  notes?: string;
};

export const KAZAMA_MODELS: readonly KazamaModel[] = [
  { id: "wan3_ref_720p_30s", name: "WAN 3.0 R2V 30s 720p", cost: 5500, salePrice: 10000, input: "Prompt + 1–9 gambar referensi dan/atau 1–5 video gerakan.", maxPromptLength: 10000, notes: "Durasi output + total durasi video acuan maksimal 30 detik." },
  { id: "kling4_ref_720p_15s", name: "KLING 4 R2V 15s 720p", cost: 4500, salePrice: 7000, input: "Prompt + 1–10 gambar referensi; opsional 0–5 video acuan.", maxPromptLength: 2500, notes: "Rujukan di prompt ditulis @Image1, @Video1." },
  { id: "happywan_ref_720p_30s", name: "Seedance 2.5 R2V 30s 720p", cost: 9500, salePrice: 15000, input: "Prompt + 1–50 gambar referensi.", maxPromptLength: 20000, notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  { id: "happywan_ref_480p_30s", name: "Seedance 2.5 R2V 30s 480p", cost: 7000, salePrice: 12000, input: "Prompt + image_urls berisi 1–50 gambar.", maxPromptLength: 20000, notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  { id: "happywan_ref_720p_45s", name: "HappyWan R2V 45s 720p", cost: 10000, salePrice: 15000, input: "Prompt + 1–50 gambar referensi.", maxPromptLength: 20000, notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  { id: "happywan_ref_480p_45s", name: "HappyWan R2V 45s 480p", cost: 8000, salePrice: 13000, input: "Prompt + 1–50 gambar referensi.", maxPromptLength: 20000, notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  { id: "happywan_480p_25s", name: "Happy WAN 25s 480p", cost: 2500, salePrice: 5000, input: "Prompt gerakan + image_url berisi 1–10 foto acuan.", maxPromptLength: 2500, notes: "Durasi tetap 25 detik; rasio 9:16 atau 16:9." },
  { id: "sd26_720p_30s", name: "New Seedance 2.6 30s 720p", cost: 10000, salePrice: 18000, input: "Prompt; mode t2v/i2v/r2v; hingga 10 gambar referensi.", maxPromptLength: 20000, notes: "Audio tersedia. Wajah orang asli ditolak filter." },
  { id: "kling_30_std", name: "Motion Control 3.0 30s", cost: 2000, salePrice: 3000, input: "image_url karakter + video_url gerakan.", maxPromptLength: 2500, notes: "Durasi video acuan maksimal 30 detik." },
  { id: "upscale_video", name: "Upscale Video", cost: 2000, salePrice: 3000, input: "video_url.", notes: "Upscale otomatis 2x/4x hingga 4K; fps 60 (default) atau 30; video maksimal 30 detik." }
] as const;

export const KAZAMA_MODEL_IDS = KAZAMA_MODELS.map((model) => model.id);

export function getKazamaModel(modelId: string) {
  return KAZAMA_MODELS.find((model) => model.id === modelId);
}

export function formatRupiah(amount: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(amount);
}
