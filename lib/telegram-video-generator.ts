import { POSBOT_MODEL_CATALOG, getPosbotModel } from "@/lib/posbot-catalog";

export type VideoStepKind = "image" | "video" | "prompt" | "choice" | "summary";
export type VideoStep = {
  kind: VideoStepKind;
  key: string;
  title: string;
  min?: number;
  max?: number;
  maxDuration?: number;
  options?: Array<{ label: string; value: string }>;
};
export type VideoFlowState = {
  model_id: string;
  step_index: number;
  mode?: string;
  prompt?: string;
  images?: string[];
  videos?: string[];
  video_durations?: number[];
  duration?: number;
  scale?: number;
  fps?: number;
  aspect_ratio?: string;
  busy?: boolean;
  updated_at?: number;
  [key: string]: unknown;
};

const step = (kind: VideoStepKind, key: string, title: string, extra: Partial<VideoStep> = {}): VideoStep =>
  ({ kind, key, title, ...extra });

export function getTelegramVideoModel(modelId: string) {
  return getPosbotModel(modelId) || null;
}

export function getTelegramVideoSteps(flow: VideoFlowState): VideoStep[] {
  const id = flow.model_id;
  const model = getPosbotModel(id);
  if (!model) return [];
  const summary = step("summary", "summary", "Ringkasan");
  if (id === "kling_30_std") return [
    step("image", "images", "Kirim foto karakter", { min: 1, max: 1 }),
    step("video", "videos", "Kirim video gerakan", { min: 1, max: 1, maxDuration: 30 }),
    summary
  ];
  if (id === "upscale_video") return [
    step("video", "videos", "Kirim video yang ingin ditingkatkan", { min: 1, max: 1, maxDuration: 30 }),
    step("choice", "scale", "Pilih skala", { options: [{ label: "2x", value: "2" }, { label: "4x", value: "4" }] }),
    step("choice", "fps", "Pilih FPS", { options: [{ label: "60 FPS", value: "60" }, { label: "30 FPS", value: "30" }] }),
    summary
  ];
  if (id === "happywan_480p_25s") return [
    step("image", "images", "Kirim foto referensi", { min: 1, max: 10 }),
    step("prompt", "prompt", "Tulis prompt gerakan"),
    step("choice", "aspect_ratio", "Pilih rasio", { options: [{ label: "9:16", value: "9:16" }, { label: "16:9", value: "16:9" }] }),
    summary
  ];
  if (id === "kling4_ref_720p_15s") return [
    step("image", "images", "Kirim gambar referensi", { min: 1, max: 10 }),
    step("video", "videos", "Kirim video acuan (opsional)", { min: 0, max: 5, maxDuration: 30 }),
    step("prompt", "prompt", "Tulis prompt dengan rujukan media"),
    summary
  ];
  if (id === "wan3_ref_720p_30s") return [
    step("image", "images", "Kirim gambar referensi (opsional)", { min: 0, max: 9 }),
    step("video", "videos", "Kirim video acuan (opsional)", { min: 0, max: 5, maxDuration: 30 }),
    step("prompt", "prompt", "Tulis prompt video"),
    step("choice", "duration", "Pilih durasi output"),
    summary
  ];
  if (["happywan_ref_480p_30s", "happywan_ref_720p_30s", "happywan_ref_480p_45s", "happywan_ref_720p_45s"].includes(id)) return [
    step("image", "images", "Kirim gambar referensi", { min: 1, max: 50 }),
    step("prompt", "prompt", "Tulis prompt video"),
    summary
  ];
  if (id === "sd26_720p_30s") {
    const mode = String(flow.mode || "");
    return [
      step("choice", "mode", "Pilih mode", { options: [
        { label: "Teks ke Video", value: "t2v" },
        { label: "Gambar ke Video", value: "i2v" },
        { label: "Referensi", value: "r2v" }
      ] }),
      ...(mode && mode !== "t2v" ? [step("image", "images", "Kirim gambar referensi", { min: 1, max: 10 })] : []),
      step("prompt", "prompt", "Tulis prompt video"),
      summary
    ];
  }
  return [];
}

export function getTelegramVideoCatalog() {
  return [...POSBOT_MODEL_CATALOG].sort((a, b) => a.price_idr - b.price_idr || a.name.localeCompare(b.name));
}

export function buildTelegramVideoModelCard(modelId: string) {
  const model = getPosbotModel(modelId);
  if (!model) return null;
  const notes: Record<string, string> = {
    kling_30_std: "Siapkan 1 foto karakter dan 1 video gerakan (maksimal 30 detik). Tidak perlu prompt.",
    upscale_video: "Siapkan 1 video (maksimal 30 detik), lalu pilih skala dan FPS.",
    happywan_480p_25s: "Siapkan 1–10 foto dan prompt gerakan. Pilih rasio 9:16 atau 16:9.",
    kling4_ref_720p_15s: "Siapkan 1–10 gambar, opsional 0–5 video acuan, dan prompt. Gunakan @Image1, @Video1, dan seterusnya.",
    wan3_ref_720p_30s: "Siapkan minimal 1 gambar atau video acuan (maksimal 9 gambar dan 5 video), serta prompt. Durasi output + total video acuan maksimal 30 detik.",
    sd26_720p_30s: "Pilih teks, gambar, atau referensi. Wajah orang asli ditolak filter.",
    happywan_ref_480p_30s: "Siapkan 1–50 foto dan prompt. Rasio mengikuti media referensi.",
    happywan_ref_720p_30s: "Siapkan 1–50 foto dan prompt. Rasio mengikuti media referensi.",
    happywan_ref_480p_45s: "Siapkan 1–50 foto dan prompt. Rasio mengikuti media referensi.",
    happywan_ref_720p_45s: "Siapkan 1–50 foto dan prompt. Rasio mengikuti media referensi."
  };
  return {
    id: model.id, name: model.name, price: model.price_idr, duration: model.duration,
    maxImages: model.max_images, maxVideos: model.max_videos, promptMax: model.prompt_max,
    description: notes[model.id] || "Siapkan input sesuai langkah yang ditampilkan."
  };
}

export function getTelegramVideoProgress(flow: VideoFlowState) {
  const steps = getTelegramVideoSteps(flow);
  const index = Math.max(0, Math.min(Number(flow.step_index || 0), Math.max(0, steps.length - 1)));
  return { index, total: steps.length, step: steps[index] || null };
}

export function getTelegramVideoDurationOptions(totalReferenceSeconds: number) {
  return [5, 10, 15, 20, 25, 30].filter((seconds) => seconds + Math.max(0, totalReferenceSeconds) <= 30);
}
