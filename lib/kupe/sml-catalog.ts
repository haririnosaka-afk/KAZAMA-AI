export type CreatorModel = {
  id: string;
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
    maxImages: 10, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance26_vip", label: "Seedance 2.6", apiType: "seedance-2.6",
    providerCost: { "720p": 14700 }, retailPrice: { "720p": 18000 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p"],
    maxImages: 30, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance25_vip", label: "Seedance 2.5 VIP", apiType: "seedance-2.5-vip",
    providerCost: { "720p": 14500 }, retailPrice: { "720p": 19500 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p"],
    maxImages: 30, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance26_flash_vip", label: "Seedance 2.6 Flash", apiType: "seedance-2.6-flash",
    providerCost: { "720p": 12000, "1080p": 13800 }, retailPrice: { "720p": 17000, "1080p": 18800 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9", qualities: ["720p", "1080p"],
    maxImages: 10, maxVideos: 5, maxAudios: 5, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  }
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
