import { POSBOT_MODEL_CATALOG, getPosbotModel } from "@/lib/posbot-catalog";

export type VideoInputStep =
  | { kind: "images"; min: number; max: number; title: string }
  | { kind: "videos"; min: number; max: number; maxDuration: number; title: string }
  | { kind: "prompt"; title: string; guidance?: string }
  | { kind: "choice"; key: string; title: string; options: Array<{ label: string; value: string }> }
  | { kind: "summary"; title: string };

const summary: VideoInputStep = { kind: "summary", title: "Ringkasan" };
/** The shared catalog remains the only source of model names, prices and file limits. */
export function getVideoGeneratorModel(id: string) {
  return getPosbotModel(id) || null;
}

/** Workflow-only definitions. No prices, provider IDs or duplicated model catalog live here. */
export function getVideoInputSteps(modelId: string, mode?: string, totalVideoDuration = 0): VideoInputStep[] {
  const model = getPosbotModel(modelId);
  if (!model) return [];

  const images = (min: number, title: string): VideoInputStep => ({
    kind: "images", min, max: model.max_images, title,
  });
  const videoMaxDuration = modelId === "kling_30_std" || modelId === "upscale_video" || modelId === "wan3_ref_720p_30s" ? 30 : 0;
  const videos = (min: number, title: string): VideoInputStep => ({
    kind: "videos", min, max: model.max_videos, maxDuration: videoMaxDuration, title,
  });
  const prompt: VideoInputStep = { kind: "prompt", title: "Tulis prompt video" };
  const config = model as any;

  switch (modelId) {
    case "kling_30_std":
      return [
        images(1, "Kirim 1 foto karakter"),
        videos(1, "Kirim 1 video gerakan"),
        summary,
      ];
    case "upscale_video":
      return [
        videos(1, "Kirim 1 video sumber"),
        { kind: "choice", key: "scale", title: "Pilih skala peningkatan", options: (config.scale_options || []).map((value: string) => ({ label: value, value })) },
        { kind: "choice", key: "fps", title: "Pilih kecepatan video (FPS)", options: (config.fps_options || []).map((value: number) => ({ label: value + " FPS", value: String(value) })) },
        summary,
      ];
    case "happywan_480p_25s":
      return [
        images(1, "Kirim 1–10 foto referensi."),
        { kind: "prompt", title: "Tulis prompt gerakan" },
        { kind: "choice", key: "ratio", title: "Pilih rasio video", options: (config.aspect_ratios || []).map((value: string) => ({ label: value, value })) },
        summary,
      ];
    case "kling4_ref_720p_15s":
      return [
        images(1, "Kirim 1–10 foto referensi."),
        videos(0, "Kirim hingga 5 video referensi (opsional)"),
        { kind: "prompt", title: "Tulis prompt dengan rujukan", guidance: "Gunakan @Image1, @Image2, dan @Video1 sesuai urutan file. Daftar rujukan dapat dibuka sebelum mengirim prompt." },
        { kind: "choice", key: "ratio", title: "Pilih rasio video", options: (config.aspect_ratios || []).map((value: string) => ({ label: value, value })) },
        summary,
      ];
    case "wan3_ref_720p_30s":
      return [
        images(0, "Kirim hingga 9 foto referensi (opsional)"),
        videos(0, "Kirim hingga 5 video referensi (opsional)"),
        { kind: "prompt", title: "Tulis prompt video", guidance: "Minimal satu file referensi. Durasi output ditambah total durasi video referensi tidak boleh melebihi 30 detik." },
        { kind: "choice", key: "ratio", title: "Pilih rasio video", options: (config.aspect_ratios || []).map((value: string) => ({ label: value, value })) },
        { kind: "choice", key: "duration", title: "Pilih durasi video hasil", options: (config.duration_options || []).filter((n: number) => n + totalVideoDuration <= 30).map((n: number) => ({ label: n + " detik", value: String(n) })) },
        summary,
      ];
    case "happywan_ref_480p_30s":
    case "happywan_ref_720p_30s":
    case "happywan_ref_480p_45s":
    case "happywan_ref_720p_45s":
      return [
        images(1, "Kirim 1–50 foto referensi."),
        { kind: "prompt", title: "Tulis prompt video", guidance: "Rasio mengikuti media referensi. Tidak perlu memilih rasio secara manual." },
        summary,
      ];
    case "sd26_720p_30s":
      return [
        { kind: "choice", key: "mode", title: "Pilih mode pembuatan video", options: [{ label: "Teks ke Video", value: "t2v" }, { label: "Gambar ke Video", value: "i2v" }, { label: "Referensi", value: "r2v" }] },
        ...(mode === "t2v" ? [] : [images(1, "Kirim 1–10 foto referensi.")]),
        { kind: "prompt", title: "Tulis prompt video", guidance: "Foto wajah orang asli dapat ditolak oleh pemeriksaan keamanan." },
        { kind: "choice", key: "ratio", title: "Pilih rasio video", options: (config.aspect_ratios || []).map((value: string) => ({ label: value, value })) },
        summary,
      ];
    default:
      return [];
  }
}

export function getVideoStepIndex(steps: VideoInputStep[], step: string): number {
  const aliases: Record<string, string> = {
    confirm: "summary",
    motion_image: "images",
    motion_video: "videos",
    upscale_video: "videos",
    aspect: "ratio",
    refs: "images",
  };
  const key = aliases[step] || step;
  return steps.findIndex((item) => item.kind === key || (item.kind === "choice" && item.key === key));
}

export function getVideoStepProgress(steps: VideoInputStep[], step: string): { current: number; total: number } {
  const index = Math.max(0, getVideoStepIndex(steps, step));
  return { current: Math.min(index + 1, Math.max(1, steps.length)), total: Math.max(1, steps.length) };
}

export function isVideoSessionExpired(flow: Record<string, unknown>, now = Date.now()): boolean {
  const updated = Number(flow.last_activity_at || 0);
  return !updated || now - updated > 30 * 60 * 1000;
}

export function getVideoGeneratorCatalog() {
  return POSBOT_MODEL_CATALOG.slice().sort((a, b) => a.price_idr - b.price_idr || a.cost_idr - b.cost_idr);
}

export function getPreviousVideoStep(modelId: string, currentStep: string, mode?: string): string {
  const previous: Record<string, Record<string, string>> = {
    kling_30_std: { motion_video: "motion_image", confirm: "motion_video" },
    upscale_video: { scale: "upscale_video", fps: "scale", confirm: "fps" },
    happywan_480p_25s: { prompt: "refs", aspect: "prompt", confirm: "aspect" },
    kling4_ref_720p_15s: { videos: "refs", prompt: "videos", confirm: "prompt" },
    wan3_ref_720p_30s: { prompt: "refs", duration: "prompt", confirm: "duration" },
    happywan_ref_720p_30s: { prompt: "refs", confirm: "prompt" },
    happywan_ref_480p_30s: { prompt: "refs", confirm: "prompt" },
    happywan_ref_720p_45s: { prompt: "refs", confirm: "prompt" },
    happywan_ref_480p_45s: { prompt: "refs", confirm: "prompt" },
    sd26_720p_30s: { mode: "card", refs: "mode", prompt: mode === "t2v" ? "mode" : "refs", confirm: "prompt" },
  };
  return previous[modelId]?.[currentStep] || "card";
}
