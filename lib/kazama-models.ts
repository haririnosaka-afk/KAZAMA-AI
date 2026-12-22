import { POSBOT_MODEL_CATALOG, getPosbotModel } from "@/lib/posbot-catalog";

export type KazamaModel = {
  id: string;
  name: string;
  cost: number;
  salePrice: number;
  input: string;
  maxPromptLength?: number;
  notes?: string;
};

const descriptions: Record<string, { input: string; notes?: string }> = {
  wan3_ref_720p_30s: { input: "Prompt + 1–9 gambar referensi dan/atau 1–5 video gerakan.", notes: "Durasi output + total durasi video acuan maksimal 30 detik." },
  kling4_ref_720p_15s: { input: "Prompt + 1–10 gambar referensi; opsional 0–5 video acuan.", notes: "Rujukan di prompt ditulis @Image1 dan @Video1." },
  happywan_ref_720p_30s: { input: "Prompt + 1–50 gambar referensi.", notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  happywan_ref_480p_30s: { input: "Prompt + 1–50 gambar referensi.", notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  happywan_ref_720p_45s: { input: "Prompt + 1–50 gambar referensi.", notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  happywan_ref_480p_45s: { input: "Prompt + 1–50 gambar referensi.", notes: "Rasio mengikuti media referensi; jangan kirim aspect_ratio." },
  happywan_480p_25s: { input: "Prompt gerakan + 1–10 foto referensi.", notes: "Durasi tetap 25 detik; rasio 9:16 atau 16:9." },
  sd26_720p_30s: { input: "Prompt; mode Teks ke Video, Foto ke Video, atau Referensi ke Video; hingga 10 foto dan audio opsional.", notes: "Filter menolak wajah orang asli." },
  kling_30_std: { input: "1 foto karakter + 1 video gerakan.", notes: "Durasi video acuan maksimal 30 detik." },
  upscale_video: { input: "1 video untuk ditingkatkan kualitasnya.", notes: "Upscale 2x/4x hingga 4K; FPS 60 (default) atau 30; video maksimal 30 detik." }
};

export const KAZAMA_MODELS: readonly KazamaModel[] = POSBOT_MODEL_CATALOG.map((model) => ({
  id: model.id,
  name: model.name,
  cost: model.cost_idr,
  salePrice: model.price_idr,
  input: descriptions[model.id]?.input || "Input sesuai ketentuan model.",
  maxPromptLength: model.prompt_max || undefined,
  notes: descriptions[model.id]?.notes
}));

export const KAZAMA_MODEL_IDS = POSBOT_MODEL_CATALOG.map((model) => model.id);
export const getKazamaModel = getPosbotModel;

export function formatRupiah(amount: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(amount);
}
