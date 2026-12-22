export const POSBOT_MODEL_CATALOG = [
  { id: "wan3_ref_720p_30s", name: "WAN 3.0 R2V 30s 720p", cost_idr: 5500, price_idr: 10000, duration: 30, prompt_max: 5000, max_images: 9, max_videos: 5, max_audio: 0, required_inputs: ["prompt"], optional_inputs: ["image_url", "image_urls", "reference_image_urls", "images", "video_url", "video_urls", "mode", "aspect_ratio"], modes: ["r2v"], category: "WAN", sort_order: 1 },
  { id: "kling4_ref_720p_15s", name: "KLING 4 R2V 15s 720p", cost_idr: 4500, price_idr: 7000, duration: 15, prompt_max: 5000, max_images: 10, max_videos: 5, max_audio: 0, required_inputs: ["prompt", "image_urls"], optional_inputs: ["image_url", "reference_image_urls", "images", "video_urls", "mode", "aspect_ratio"], modes: ["r2v"], category: "KLING", sort_order: 2 },
  { id: "happywan_ref_720p_30s", name: "Seedance 2.5 R2V 30s 720p", cost_idr: 9500, price_idr: 15000, duration: 30, prompt_max: 20000, max_images: 50, max_videos: 0, max_audio: 0, required_inputs: ["prompt", "image_urls"], optional_inputs: ["image_url", "reference_image_urls", "images"], modes: ["r2v"], category: "Seedance 2.5", sort_order: 3 },
  { id: "happywan_ref_480p_30s", name: "Seedance 2.5 R2V 30s 480p", cost_idr: 7000, price_idr: 12000, duration: 30, prompt_max: 20000, max_images: 50, max_videos: 0, max_audio: 0, required_inputs: ["prompt", "image_urls"], optional_inputs: [], modes: ["r2v"], category: "Seedance 2.5", sort_order: 4 },
  { id: "happywan_ref_720p_45s", name: "HappyWan R2V 45s 720p", cost_idr: 10000, price_idr: 15000, duration: 45, prompt_max: 20000, max_images: 50, max_videos: 0, max_audio: 0, required_inputs: ["prompt", "image_urls"], optional_inputs: [], modes: ["r2v"], category: "HappyWan", sort_order: 5 },
  { id: "happywan_ref_480p_45s", name: "HappyWan R2V 45s 480p", cost_idr: 8000, price_idr: 13000, duration: 45, prompt_max: 20000, max_images: 50, max_videos: 0, max_audio: 0, required_inputs: ["prompt", "image_urls"], optional_inputs: [], modes: ["r2v"], category: "HappyWan", sort_order: 6 },
  { id: "happywan_480p_25s", name: "Happy WAN 25s 480p", cost_idr: 2500, price_idr: 5000, duration: 25, prompt_max: 2500, max_images: 10, max_videos: 0, max_audio: 0, required_inputs: ["prompt", "image_url"], optional_inputs: ["image_urls", "aspect_ratio"], modes: ["i2v"], category: "HappyWan", sort_order: 7 },
  { id: "sd26_720p_30s", name: "New Seedance 2.6 30s 720p", cost_idr: 10000, price_idr: 18000, duration: 30, prompt_max: 20000, max_images: 10, max_videos: 0, max_audio: 0, required_inputs: ["prompt"], optional_inputs: ["image_url", "image_urls", "reference_image_urls", "images", "mode", "aspect_ratio"], modes: ["t2v", "i2v", "r2v"], category: "Seedance 2.6", sort_order: 8 },
  { id: "kling_30_std", name: "Motion Control 3.0 30s", cost_idr: 2000, price_idr: 3000, duration: 30, prompt_max: 0, max_images: 1, max_videos: 1, max_audio: 0, required_inputs: ["image_url", "video_url"], optional_inputs: ["prompt", "duration"], modes: ["r2v"], category: "Motion Control", sort_order: 9 },
  { id: "upscale_video", name: "Upscale Video", cost_idr: 2000, price_idr: 3000, duration: 30, prompt_max: 0, max_images: 0, max_videos: 1, max_audio: 0, required_inputs: ["video_url"], optional_inputs: ["fps"], modes: ["upscale"], category: "Video Tools", sort_order: 10 }
] as const;

export type PosbotModelId = typeof POSBOT_MODEL_CATALOG[number]["id"];

export function getPosbotModel(id: string) {
  return POSBOT_MODEL_CATALOG.find((model) => model.id === id);
}
