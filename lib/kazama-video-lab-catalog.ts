export type KazamaVideoLabModel = {
  id: string;
  label: string;
  family: string;
  resolutions: string[];
  durations: number[];
  suggestedRetailPriceIdr: Record<string, number>;
  notes?: string;
};

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

/**
 * Admin-only staging catalog for the models explicitly selected by the owner.
 * Retail prices here are proposals only; they are not customer prices and are
 * not wired into production generation or billing.
 */
export const KAZAMA_VIDEO_LAB_MODELS: KazamaVideoLabModel[] = [
  { id: "seedance-2.5-line-k-value", label: "Seedance 2.5 K Value", family: "Seedance 2.5", resolutions: ["480p", "720p"], durations: range(4, 30), suggestedRetailPriceIdr: { "480p": 15000, "720p": 18000 } },
  { id: "seedance-2.6-line-t-fixed", label: "Seedance 2.6 T Fixed", family: "Seedance 2.6", resolutions: ["720p", "1080p"], durations: range(4, 30), suggestedRetailPriceIdr: { "720p": 15000 }, notes: "480p tidak tersedia menurut kemampuan model yang dipublikasikan." },
  { id: "seedance-2.6-flash-line-l", label: "Seedance 2.6 Flash L", family: "Seedance 2.6 Flash", resolutions: ["480p", "720p"], durations: range(4, 30), suggestedRetailPriceIdr: { "480p": 14000, "720p": 15000 } },
  { id: "seedance-2.6-flash-line-t-fixed", label: "Seedance 2.6 Flash T Fixed", family: "Seedance 2.6 Flash", resolutions: ["720p", "1080p"], durations: range(4, 30), suggestedRetailPriceIdr: { "720p": 15000 }, notes: "480p tidak tersedia menurut kemampuan model yang dipublikasikan." },
  { id: "kling-v4.5-preview", label: "Kling 4.5 Preview", family: "Kling 4.5", resolutions: ["480p"], durations: [16], suggestedRetailPriceIdr: { "480p": 10000 } },
  { id: "kling-v4.5-preview-line-t", label: "Kling 4.5 Preview Line T", family: "Kling 4.5", resolutions: ["480p"], durations: range(4, 29), suggestedRetailPriceIdr: { "480p": 15000 } },
  { id: "happywan-line-w-q", label: "HappyWan W-Q", family: "HappyWan", resolutions: ["480p", "720p", "1080p"], durations: range(4, 45), suggestedRetailPriceIdr: { "480p": 14000, "720p": 17000, "1080p": 18000 } },
  { id: "magi-2.5-line-t", label: "Magi 2.5 Line T", family: "Magi 2.5", resolutions: ["1080p"], durations: range(4, 30), suggestedRetailPriceIdr: { "1080p": 15000 } },
  { id: "muse-video-2.0-hd-v", label: "Muse Video 2.0 HD V", family: "Muse Video 2.0", resolutions: ["1080p"], durations: [30], suggestedRetailPriceIdr: { "1080p": 5000 }, notes: "Dikunci 30 detik dan harga jual usulan Rp5.000 sesuai keputusan pemilik. Biaya provider per detik wajib diverifikasi sebelum boleh generate." }
];
