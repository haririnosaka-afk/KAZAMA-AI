export type CreatorPublicModel = {
  id: string;
  label: string;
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

export const CREATOR_MODELS: CreatorPublicModel[] = [
  {
    id: "happywan_vip", label: "HappyWan VIP",
    retailPrice: { "480p": 11000, "720p": 15000, "1080p": 20000 },
    durations: [5, 15, 25, 30, 35, 45], defaultDuration: 30, defaultQuality: "720p", defaultAspect: "9:16",
    qualities: ["480p", "720p", "1080p"], maxImages: 50, maxVideos: 10, maxAudios: 10, maxVideoReferenceSecondsPerFile: 45, maxAudioReferenceSecondsPerFile: 45, promptMax: 23000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5", "Adaptive"]
  },
  {
    id: "happywan_prime", label: "HappyWan Prime",
    retailPrice: { "480p": 11500, "720p": 18000, "1080p": 22000 },
    durations: [5, 15, 25, 30, 35, 45], defaultDuration: 30, defaultQuality: "720p", defaultAspect: "9:16",
    qualities: ["480p", "720p", "1080p"], maxImages: 50, maxVideos: 10, maxAudios: 10, maxVideoReferenceSecondsPerFile: 45, maxAudioReferenceSecondsPerFile: 45, promptMax: 23000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5", "Adaptive"]
  },
  {
    id: "wan30_premium", label: "WAN 3.0 Premium",
    retailPrice: { "720p": 12000, "1080p": 12000 },
    durations: [5, 15, 25, 30], defaultDuration: 5, defaultQuality: "720p", defaultAspect: "9:16",
    qualities: ["720p"], maxImages: 10, maxVideos: 5, maxAudios: 5, minImages: 1, promptMax: 17000,
    aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9"]
  },
  {
    id: "seedance25_flash_vip", label: "Seedance 2.5 Flash",
    retailPrice: { "720p": 15000 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9",
    qualities: ["720p"], maxImages: 10, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance26_vip", label: "Seedance 2.6",
    retailPrice: { "720p": 18000 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9",
    qualities: ["720p"], maxImages: 30, maxVideos: 10, maxAudios: 10, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance25_vip", label: "Seedance 2.5 VIP",
    retailPrice: { "720p": 19500 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9",
    qualities: ["720p"], maxImages: 30, maxVideos: 10, maxAudios: 10, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  },
  {
    id: "seedance26_flash_vip", label: "Seedance 2.6 Flash",
    retailPrice: { "720p": 17000, "1080p": 18800 },
    durations: Array.from({ length: 26 }, (_, i) => i + 5), defaultDuration: 30, defaultQuality: "720p", defaultAspect: "16:9",
    qualities: ["720p", "1080p"], maxImages: 10, maxVideos: 5, maxAudios: 5, maxVideoReferenceSeconds: 30, promptMax: 14000,
    aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"]
  }
];

export function getCreatorModel(id: string) {
  return CREATOR_MODELS.find((model) => model.id === id) || null;
}

export function qualityLabel(value: string) {
  return value;
}
