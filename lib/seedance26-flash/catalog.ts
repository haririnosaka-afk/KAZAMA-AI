export const SEEDANCE26_FLASH_MODEL = {
  id: "seedance26_flash_isolated",
  label: "Seedance 2.6 Flash",
  apiType: "seedance-2.6-flash",
  durations: Array.from({ length: 26 }, (_, index) => index + 5),
  qualities: ["720p", "1080p"] as const,
  defaultDuration: 30,
  defaultQuality: "720p" as const,
  defaultAspect: "16:9",
  aspectRatios: ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9", "4:5"],
  maxImages: 10,
  maxVideos: 5,
  maxAudios: 5,
  maxVideoReferenceSeconds: 30,
  promptMax: 14000,
  // Initial pricing assumption previously discussed; confirm against the active API key's actual tariff before enabling customer generation.
  providerCost: { "720p": 13500, "1080p": 13500 },
  retailPrice: { "720p": 18500, "1080p": 18500 }
};

export type Seedance26FlashResolution = typeof SEEDANCE26_FLASH_MODEL.qualities[number];

export function validateSeedance26FlashInput(input: {
  prompt: string;
  duration: number;
  resolution: string;
  aspect_ratio?: string;
  images?: string[];
  videos?: string[];
  audios?: string[];
}) {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > SEEDANCE26_FLASH_MODEL.promptMax) {
    throw new Error("Prompt wajib diisi dan maksimal 14.000 karakter.");
  }
  if (!SEEDANCE26_FLASH_MODEL.durations.includes(input.duration)) {
    throw new Error("Durasi harus antara 5 sampai 30 detik.");
  }
  if (!SEEDANCE26_FLASH_MODEL.qualities.includes(input.resolution as Seedance26FlashResolution)) {
    throw new Error("Resolusi tidak tersedia.");
  }
  if (!SEEDANCE26_FLASH_MODEL.aspectRatios.includes(input.aspect_ratio || "16:9")) {
    throw new Error("Rasio video tidak tersedia.");
  }
  if ((input.images?.length || 0) > SEEDANCE26_FLASH_MODEL.maxImages ||
      (input.videos?.length || 0) > SEEDANCE26_FLASH_MODEL.maxVideos ||
      (input.audios?.length || 0) > SEEDANCE26_FLASH_MODEL.maxAudios) {
    throw new Error("Jumlah file referensi melebihi batas model.");
  }
  return {
    type: SEEDANCE26_FLASH_MODEL.apiType,
    prompt,
    duration: input.duration,
    resolution: input.resolution,
    aspect_ratio: input.aspect_ratio || "16:9",
    ...(input.images?.length ? { images: input.images } : {}),
    ...(input.videos?.length ? { videos: input.videos } : {}),
    ...(input.audios?.length ? { audios: input.audios } : {})
  };
}
