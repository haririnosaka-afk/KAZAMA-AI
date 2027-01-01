export type CreatorModel = {
  id: string;
  transport?: "legacy" | "unified";
  label: string;
  apiType: string;
  providerCost: Record<string, number>;
  retailPrice: Record<string, number>;
  durations: number[];
  defaultDuration: number;
  defaultQuality: "480p" | "720p" | "1080p";
  defaultAspect: string;
  qualities: Array<"480p" | "720p" | "1080p">;
  maxImages: number;
  maxVideos: number;
  maxAudios: number;
  maxVideoReferenceSeconds?: number;
  maxVideoReferenceSecondsPerFile?: number;
  maxAudioReferenceSecondsPerFile?: number;
  minImages?: number;
  promptMax: number;
  aspectRatios: string[];
};

export const CREATOR_MODELS: CreatorModel[] = [
  {
    id: "happywan_vip", label: "HappyWan VIP", apiType: "happy-wan",
    providerCost: { "480p": 6000, "720p": 10000, "1080p": 15000 },
    retailPrice: { "480p": 11000, "720p": 15000, "1080p": 20000 },
    durations: [5, 15, 25, 30, 35, 45], defaultDuration: 30, defaultQuality: "720p", defaultAspect: "9:16", qualities: ["480p", "720p", "1080p"],
    maxImages: 50, maxVideos: 10, maxAudios: 10, maxVideoReferenceSecondsPerFile: 45, maxAudioReferenceSecondsPerFile: 45, promptMax: 23000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5", "Adaptive"]
  },
  {
    id: "happywan_prime", label: "HappyWan Prime", apiType: "happy-wan-prime",
    providerCost: { "480p": 6500, "720p": 13000, "1080p": 17000 },
    retailPrice: { "480p": 11500, "720p": 18000, "1080p": 22000 },
    durations: [5, 15, 25, 30, 35, 45], defaultDuration: 30, defaultQuality: "720p", defaultAspect: "9:16", qualities: ["480p", "720p", "1080p"],
    maxImages: 50, maxVideos: 10, maxAudios: 10, maxVideoReferenceSecondsPerFile: 45, maxAudioReferenceSecondsPerFile: 45, promptMax: 23000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5", "Adaptive"]
  },
  {
    id: "wan30_premium", label: "WAN 3.0 Premium", apiType: "wan-3.0",
    providerCost: { "720p": 7000, "1080p": 7000 },
    retailPrice: { "720p": 12000, "1080p": 12000 },
    durations: [5, 15, 25, 30], defaultDuration: 5, defaultQuality: "720p", defaultAspect: "9:16", qualities: ["720p"],
    maxImages: 10, maxVideos: 5, maxAudios: 5, maxVideoReferenceSeconds: 15, minImages: 1, promptMax: 17000,
    aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9"]
  },
  {
    id: "seedance25_flash_vip", label: "Seedance 2.5 Flash", apiType: "seedance-flash",
    providerCost: { "720p": 12000 }, retailPrice: { "720p": 15000 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p"],
    maxImages: 10, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 10000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance26_vip", label: "Seedance 2.6", apiType: "seedance-2.6",
    providerCost: { "720p": 14700 }, retailPrice: { "720p": 18000 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p"],
    maxImages: 30, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 10000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance25_vip", label: "Seedance 2.5 VIP", apiType: "seedance-2.5-vip",
    providerCost: { "720p": 14500 }, retailPrice: { "720p": 19500 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p"],
    maxImages: 30, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 10000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance26_flash_vip", label: "Seedance 2.6 Flash", apiType: "seedance-2.6-flash",
    providerCost: { "720p": 12000, "1080p": 13800 }, retailPrice: { "720p": 17000, "1080p": 18800 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p", "1080p"],
    maxImages: 10, maxVideos: 5, maxAudios: 5, maxVideoReferenceSeconds: 30, promptMax: 10000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  }
  ,
  // Selected models are part of the existing Creator catalog and pipeline.
  ...([
    { id: "seedance-2.5-line-k-value", label: "Seedance 2.5", apiType: "seedance-2.5-line-k-value", durations: Array.from({ length: 27 }, (_, i) => i + 4), qualities: ["480p", "720p"], defaultQuality: "720p", defaultDuration: 30 },
    { id: "seedance-2.6-line-t-fixed", label: "Seedance 2.6", apiType: "seedance-2.6-line-t-fixed", durations: Array.from({ length: 27 }, (_, i) => i + 4), qualities: ["720p", "1080p"], defaultQuality: "1080p", defaultDuration: 30 },
    { id: "seedance-2.6-flash-line-l", label: "Seedance 2.6 Flash", apiType: "seedance-2.6-flash-line-l", durations: Array.from({ length: 27 }, (_, i) => i + 4), qualities: ["480p", "720p"], defaultQuality: "720p", defaultDuration: 30 },
    { id: "seedance-2.6-flash-line-t-fixed", label: "Seedance 2.6 Flash", apiType: "seedance-2.6-flash-line-t-fixed", durations: Array.from({ length: 27 }, (_, i) => i + 4), qualities: ["720p", "1080p"], defaultQuality: "1080p", defaultDuration: 30 },
    { id: "kling-v4.5-preview", label: "Kling 4.5 Preview", apiType: "kling-v4.5-preview", durations: [16], qualities: ["480p"], defaultQuality: "480p", defaultDuration: 16 },
    { id: "kling-v4.5-preview-line-t", label: "Kling 4.5 Preview", apiType: "kling-v4.5-preview-line-t", durations: Array.from({ length: 26 }, (_, i) => i + 4), qualities: ["480p"], defaultQuality: "480p", defaultDuration: 16 },
    { id: "happywan-line-w-q", label: "HappyWan", apiType: "happywan-line-w-q", durations: Array.from({ length: 42 }, (_, i) => i + 4), qualities: ["480p", "720p", "1080p"], defaultQuality: "720p", defaultDuration: 30 },
    { id: "magi-2.5-line-t", label: "Magi 2.5", apiType: "magi-2.5-line-t", durations: Array.from({ length: 27 }, (_, i) => i + 4), qualities: ["1080p"], defaultQuality: "1080p", defaultDuration: 30 },
    { id: "muse-video-2.0-hd-v", label: "Muse Video 2.0 HD", apiType: "muse-video-2.0-hd-v", durations: [30], qualities: ["1080p"], defaultQuality: "1080p", defaultDuration: 30 }
  ] as Array<{id:string;label:string;apiType:string;durations:number[];qualities:Array<"480p"|"720p"|"1080p">;defaultQuality:"480p"|"720p"|"1080p";defaultDuration:number}>).map((item): CreatorModel => ({
    ...item,
    transport: "unified",
    providerCost: {},
    retailPrice: item.id === "muse-video-2.0-hd-v" ? { "1080p": 5000 } : {},
    defaultAspect: "16:9",
    maxImages: item.id === "kling-v4.5-preview" ? 1
      : ["seedance-2.6-line-t-fixed", "seedance-2.6-flash-line-t-fixed", "kling-v4.5-preview-line-t"].includes(item.id) ? 2
      : ["seedance-2.6-flash-line-l"].includes(item.id) ? 10
      : ["seedance-2.5-line-k-value", "seedance-2.6-line-t-fixed", "seedance-2.6-flash-line-t-fixed"].includes(item.id) ? 30
      : item.id === "muse-video-2.0-hd-v" ? 20 : 50,
    minImages: item.id === "kling-v4.5-preview" ? 1 : undefined,
    maxVideos: ["seedance-2.5-line-k-value", "seedance-2.6-flash-line-l", "kling-v4.5-preview", "kling-v4.5-preview-line-t"].includes(item.id) ? 0
      : item.id === "muse-video-2.0-hd-v" ? 5 : 10,
    maxAudios: ["kling-v4.5-preview", "kling-v4.5-preview-line-t"].includes(item.id) ? 0
      : ["seedance-2.6-flash-line-l", "muse-video-2.0-hd-v"].includes(item.id) ? 5 : 10,
    maxVideoReferenceSeconds: item.id === "muse-video-2.0-hd-v" ? 30 : 45,
    maxVideoReferenceSecondsPerFile: item.id === "muse-video-2.0-hd-v" ? 30 : 45,
    promptMax: 20000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9"]
  }))

];

export function getCreatorModel(id: string) {
  return CREATOR_MODELS.find((model) => model.id === id) || null;
}

export function getCreatorPrice(model: CreatorModel, quality: string) {
  return { cost: model.providerCost[quality] || 0, retail: model.retailPrice[quality] || 0 };
}

export function qualityLabel(value: string) {
  return value === "480p" ? "Standar" : value === "720p" ? "Tinggi" : "Premium";
}
