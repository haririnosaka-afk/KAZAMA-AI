import { POSBOT_MODEL_CATALOG, getPosbotModel } from "@/lib/posbot-catalog";

export type VideoInputStep =
  | { kind: "images"; min: number; max: number; title: string }
  | { kind: "videos"; min: number; max: number; maxDuration: number; title: string }
  | { kind: "prompt"; title: string; guidance?: string }
  | { kind: "choice"; key: string; title: string; options: Array<{ label: string; value: string }> }
  | { kind: "summary"; title: string };

const summary: VideoInputStep = { kind: "summary", title: "Ringkasan" };

export function getVideoGeneratorModel(id: string) {
  return getPosbotModel(id) || null;
}

/** Input sequence only describes workflow; all model names, prices and limits come from the shared catalog. */
export function getVideoInputSteps(modelId: string, mode?: string): VideoInputStep[] {
  const model = getPosbotModel(modelId);
  if (!model) return [];
  switch (modelId) {
    case "kling_30_std":
      return [
        { kind: "images", min: 1, max: model.max_images, title: "Kirim foto karakter" },
        { kind: "videos", min: 1, max: model.max_videos, maxDuration: model.duration, title: "Kirim video gerakan" },
        summary
      ];
    case "upscale_video":
      return [
        { kind: "videos", min: 1, max: model.max_videos, maxDuration: model.duration, title: "Kirim video" },
        { kind: "choice", key: "scale", title: "Pilih skala", options: [{ label: "2x", value: "2" }, { label: "4x", value: "4" }] },
        { kind: "choice", key: "fps", title: "Pilih FPS", options: [{ label: "60 FPS", value: "60" }, { label: "30 FPS", value: "30" }] },
        summary
      ];
    case "happywan_480p_25s":
      return [
        { kind: "images", min: 1, max: model.max_images, title: "Kirim gambar" },
        { kind: "prompt", title: "Prompt gerakan" },
        { kind: "choice", key: "ratio", title: "Pilih rasio", options: [{ label: "9:16", value: "9:16" }, { label: "16:9", value: "16:9" }] },
        summary
      ];
    case "kling4_ref_720p_15s":
      return [
        { kind: "images", min: 1, max: model.max_images, title: "Kirim gambar referensi" },
        { kind: "videos", min: 0, max: model.max_videos, maxDuration: model.duration, title: "Kirim video acuan" },
        { kind: "prompt", title: "Prompt", guidance: "Gunakan @Image1, @Image2, dan @Video1 sesuai urutan file. Tombol daftar rujukan menampilkan urutannya." },
        summary
      ];
    case "wan3_ref_720p_30s":
      return [
        { kind: "images", min: 0, max: model.max_images, title: "Kirim gambar referensi" },
        { kind: "videos", min: 0, max: model.max_videos, maxDuration: model.duration, title: "Kirim video gerakan" },
        { kind: "prompt", title: "Prompt", guidance: "Minimal satu file referensi (gambar atau video)." },
        { kind: "choice", key: "duration", title: "Pilih durasi output", options: [5, 10, 15, 20, 25, 30].map((n) => ({ label: n + " detik", value: String(n) })) },
        summary
      ];
    case "happywan_ref_720p_30s":
    case "happywan_ref_480p_30s":
    case "happywan_ref_720p_45s":
    case "happywan_ref_480p_45s":
      return [
        { kind: "images", min: 1, max: model.max_images, title: "Kirim gambar referensi" },
        { kind: "prompt", title: "Prompt", guidance: "Rasio mengikuti media referensi; tidak perlu memilih rasio." },
        summary
      ];
    case "sd26_720p_30s":
      return [
        { kind: "choice", key: "mode", title: "Pilih mode", options: [{ label: "Teks ke Video", value: "t2v" }, { label: "Gambar ke Video", value: "i2v" }, { label: "Referensi", value: "r2v" }] },
        ...(mode === "t2v" ? [] : [{ kind: "images" as const, min: 1, max: model.max_images, title: "Kirim gambar referensi" }]),
        { kind: "prompt", title: "Prompt" },
        summary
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
    aspect: "ratio"
  };
  const key = aliases[step] || step;
  const index = steps.findIndex((item) => item.kind === key || (item.kind === "choice" && item.key === key));
  return index < 0 ? 0 : index;
}

export function isVideoSessionExpired(flow: Record<string, unknown>, now = Date.now()): boolean {
  const updated = Number(flow.last_activity_at || 0);
  return !updated || now - updated > 30 * 60 * 1000;
}

export function getVideoGeneratorCatalog() {
  return POSBOT_MODEL_CATALOG.slice().sort((a, b) => a.price_idr - b.price_idr || a.name.localeCompare(b.name));
}

export function getPreviousVideoStep(modelId: string, currentStep: string, mode?: string): string {
  const previous: Record<string, Record<string, string>> = {
    kling_30_std: { motion_video: "motion_image", confirm: "motion_video" },
    upscale_video: { scale: "upscale_video", fps: "scale", confirm: "fps" },
    happywan_480p_25s: { prompt: "refs", aspect: "prompt", confirm: "aspect" },
    kling4_ref_720p_15s: { videos: "refs", prompt: "videos", confirm: "prompt" },
    wan3_ref_720p_30s: { videos: "refs", prompt: "videos", duration: "prompt", confirm: "duration" },
    happywan_ref_720p_30s: { prompt: "refs", confirm: "prompt" },
    happywan_ref_480p_30s: { prompt: "refs", confirm: "prompt" },
    happywan_ref_720p_45s: { prompt: "refs", confirm: "prompt" },
    happywan_ref_480p_45s: { prompt: "refs", confirm: "prompt" },
    sd26_720p_30s: { mode: "card", refs: "mode", prompt: mode === "t2v" ? "mode" : "refs", confirm: "prompt" }
  };
  return previous[modelId]?.[currentStep] || "card";
}
