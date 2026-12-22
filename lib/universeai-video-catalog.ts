export type UniverseModeRule = {
  promptRequired?: boolean; promptMax?: number; imagesMin?: number; imagesMax?: number;
  videoRequired?: boolean; videoOptional?: boolean; fixedDuration?: number; durationLabel?: string;
  durationOptions?: number[]; fixedResolution?: string; resolutionOptions?: string[]; aspectOptions?: string[]; defaultAspect?: string;
};
export type UniverseVideoModel = {
  id: string; providerModelId?: string; name: string; category: string; description: string; hideResolution?: boolean;
  promptRequired: boolean; promptMax: number; imagesMin: number; imagesMax: number; videoRequired: boolean;
  modes?: string[]; modeRequired?: boolean; durationOptions?: number[]; fixedDuration?: number; durationLabel?: string;
  resolutionOptions?: string[]; fixedResolution?: string; aspectOptions: string[]; defaultAspect: string; defaultResolution?: string;
  modeRules?: Record<string, UniverseModeRule>; prices: Record<string, number>;
  retailPrices?: Record<string, number>; providerResolutionMap?: Record<string, string>;
};
const key = (mode: string, duration: number | string, resolution: string) => [mode || "", String(duration || ""), resolution || ""].join("|");
const base = (id: string, name: string, category: string, description: string, options: Partial<UniverseVideoModel> = {}): UniverseVideoModel => ({
  id, name, category, description, promptRequired: true, promptMax: 15000, imagesMin: 0, imagesMax: 0,
  videoRequired: false, aspectOptions: ["9:16","16:9"], defaultAspect: "9:16", prices: {}, ...options
});
const mapped480 = { "720p": "480p" };
const models: Record<string, UniverseVideoModel> = {
  seedance_pro_30s: base("seedance_pro_30s","Seedance 2.5 Flash · 15 detik","Seedance","Foto ke Video atau Teks ke Video",{
    modes:["image-to-video","text-to-video"],modeRequired:true,fixedDuration:15,fixedResolution:"720p",providerResolutionMap:mapped480,
    modeRules:{"image-to-video":{promptRequired:true,imagesMin:1,imagesMax:10},"text-to-video":{promptRequired:true,imagesMin:0,imagesMax:0}},
    prices:{[key("image-to-video",15,"720p")]:6750,[key("text-to-video",15,"720p")]:6750},
    retailPrices:{[key("image-to-video",15,"720p")]:8000,[key("text-to-video",15,"720p")]:8000}
  }),
  kazama_seedance25_s1_30s: base("kazama_seedance25_s1_30s","Seedance 2.5 S1 30s","Seedance 2.5","Foto ke Video atau Teks ke Video",{
    providerModelId:"seedance_official",hideResolution:true,modes:["image-to-video","text-to-video"],modeRequired:true,fixedDuration:30,fixedResolution:"720p",promptMax:15000,imagesMin:0,imagesMax:10,
    modeRules:{"image-to-video":{promptRequired:true,promptMax:15000,imagesMin:1,imagesMax:10,fixedDuration:30,fixedResolution:"720p"},"text-to-video":{promptRequired:true,promptMax:15000,imagesMin:0,imagesMax:0,fixedDuration:30,fixedResolution:"720p"}},
    prices:{[key("image-to-video",30,"720p")]:18450,[key("text-to-video",30,"720p")]:18450},
    retailPrices:{[key("image-to-video",30,"720p")]:25000,[key("text-to-video",30,"720p")]:25000}
  }),

  kazama_seedance25_30s: base("kazama_seedance25_30s","Seedance 2.5 30s","Seedance 2.5","Foto ke Video atau Teks ke Video",{
    providerModelId:"seedance_flash_plus",hideResolution:true,modes:["image-to-video","text-to-video"],modeRequired:true,fixedDuration:30,fixedResolution:"480p",promptMax:15000,imagesMin:0,imagesMax:10,
    modeRules:{"image-to-video":{promptRequired:true,promptMax:15000,imagesMin:1,imagesMax:10,fixedDuration:30,fixedResolution:"480p"},"text-to-video":{promptRequired:true,promptMax:15000,imagesMin:0,imagesMax:0,fixedDuration:30,fixedResolution:"480p"}},
    prices:{[key("image-to-video",30,"480p")]:13050,[key("text-to-video",30,"480p")]:13050},
    retailPrices:{[key("image-to-video",30,"480p")]:15000,[key("text-to-video",30,"480p")]:15000}
  }),
  kazama_seedance25_omni_reference_30s: base("kazama_seedance25_omni_reference_30s","Seedance 2.5 Omni Reference 30s","Seedance 2.5","Teks, foto, atau video referensi",{
    providerModelId:"seedance_pro_30s",hideResolution:true,modes:["image-to-video","text-to-video","video-to-video"],modeRequired:true,fixedDuration:30,fixedResolution:"720p",promptMax:15000,imagesMin:0,imagesMax:10,
    modeRules:{"image-to-video":{promptRequired:true,promptMax:15000,imagesMin:1,imagesMax:10,fixedDuration:30,fixedResolution:"720p"},"text-to-video":{promptRequired:true,promptMax:15000,imagesMin:0,imagesMax:0,fixedDuration:30,fixedResolution:"720p"},"video-to-video":{promptRequired:true,promptMax:15000,imagesMin:0,imagesMax:0,videoRequired:true,fixedDuration:30,fixedResolution:"720p"}},
    prices:{[key("image-to-video",30,"720p")]:13050,[key("text-to-video",30,"720p")]:13050,[key("video-to-video",30,"720p")]:18900},
    retailPrices:{[key("image-to-video",30,"720p")]:20000,[key("text-to-video",30,"720p")]:20000,[key("video-to-video",30,"720p")]:20000}
  }),
  kazama_seedance25_g1_30s: base("kazama_seedance25_g1_30s","Seedance 2.5 G1 30s","Seedance 2.5","Foto ke Video atau Teks ke Video",{
    providerModelId:"seedance_pro_30s",hideResolution:true,modes:["image-to-video","text-to-video"],modeRequired:true,fixedDuration:30,fixedResolution:"480p",promptMax:15000,imagesMin:0,imagesMax:10,
    modeRules:{"image-to-video":{promptRequired:true,promptMax:15000,imagesMin:1,imagesMax:10,fixedDuration:30,fixedResolution:"480p"},"text-to-video":{promptRequired:true,promptMax:15000,imagesMin:0,imagesMax:0,fixedDuration:30,fixedResolution:"480p"}},
    prices:{[key("image-to-video",30,"480p")]:12150,[key("text-to-video",30,"480p")]:12150},
    retailPrices:{[key("image-to-video",30,"480p")]:15000,[key("text-to-video",30,"480p")]:15000}
  }),
  kazama_seedance25_g2_30s: base("kazama_seedance25_g2_30s","Seedance 2.5 G2 30s","Seedance 2.5","Foto ke Video atau Teks ke Video",{
    providerModelId:"seedance_pro_30s",hideResolution:true,modes:["image-to-video","text-to-video"],modeRequired:true,fixedDuration:30,fixedResolution:"720p",promptMax:15000,imagesMin:0,imagesMax:10,
    modeRules:{"image-to-video":{promptRequired:true,promptMax:15000,imagesMin:1,imagesMax:10,fixedDuration:30,fixedResolution:"720p"},"text-to-video":{promptRequired:true,promptMax:15000,imagesMin:0,imagesMax:0,fixedDuration:30,fixedResolution:"720p"}},
    prices:{[key("image-to-video",30,"720p")]:13050,[key("text-to-video",30,"720p")]:13050},
    retailPrices:{[key("image-to-video",30,"720p")]:15000,[key("text-to-video",30,"720p")]:15000}
  }),
  wan4_promo: base("wan4_promo","Happy WAN PROMO · 45s · 480p · Rp8.000–15.000","HappyWAN","Teks ke Video atau Foto ke Video · 15s Rp8.000 · 30s Rp12.000 · 45s Rp15.000",{
    promptRequired:true,promptMax:25000,imagesMin:0,imagesMax:50,modes:["text-to-video","image-to-video"],modeRequired:true,
    durationOptions:[15,30,45],fixedResolution:"480p",providerResolutionMap:{"480p":"std"},
    aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9",
    modeRules:{
      "text-to-video":{promptRequired:true,promptMax:25000,imagesMin:0,imagesMax:0,aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9"},
      "image-to-video":{promptRequired:true,promptMax:25000,imagesMin:1,imagesMax:50,aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9"}
    },
    prices:{
      [key("text-to-video",15,"480p")]:5400,[key("text-to-video",30,"480p")]:10800,[key("text-to-video",45,"480p")]:13500,
      [key("image-to-video",15,"480p")]:5400,[key("image-to-video",30,"480p")]:10800,[key("image-to-video",45,"480p")]:13500
    },
    retailPrices:{
      [key("text-to-video",15,"480p")]:8000,[key("text-to-video",30,"480p")]:12000,[key("text-to-video",45,"480p")]:15000,
      [key("image-to-video",15,"480p")]:8000,[key("image-to-video",30,"480p")]:12000,[key("image-to-video",45,"480p")]:15000
    }
  }),
  happywan_promo_45s: base("happywan_promo_45s","Happy WAN Promo 45s","HappyWAN","Teks ke Video atau Foto ke Video · 45 detik",{
    providerModelId:"wan4_promo",hideResolution:true,promptRequired:true,promptMax:25000,imagesMin:0,imagesMax:50,
    modes:["text-to-video","image-to-video"],modeRequired:true,fixedDuration:45,fixedResolution:"std",
    aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9",
    modeRules:{
      "text-to-video":{promptRequired:true,promptMax:25000,imagesMin:0,imagesMax:0, fixedDuration:45, fixedResolution:"std", aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9"},
      "image-to-video":{promptRequired:true,promptMax:25000,imagesMin:1,imagesMax:50,fixedDuration:45, fixedResolution:"std", aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9"}
    },
    prices:{[key("text-to-video",45,"std")]:13500,[key("image-to-video",45,"std")]:13500},
    retailPrices:{[key("text-to-video",45,"std")]:15000,[key("image-to-video",45,"std")]:15000}
  }),
  happywan_s1_45s: base("happywan_s1_45s","HappyWAN S1 45s","HappyWAN","Teks ke Video atau Foto ke Video · 45 detik",{
    providerModelId:"wan4_promo",hideResolution:true,promptRequired:true,promptMax:25000,imagesMin:0,imagesMax:50,
    modes:["text-to-video","image-to-video"],modeRequired:true,fixedDuration:45,fixedResolution:"prime",
    aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9",
    modeRules:{
      "text-to-video":{promptRequired:true,promptMax:25000,imagesMin:0,imagesMax:0, fixedDuration:45, fixedResolution:"prime", aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9"},
      "image-to-video":{promptRequired:true,promptMax:25000,imagesMin:1,imagesMax:50, fixedDuration:45, fixedResolution:"prime", aspectOptions:["16:9","9:16","1:1","21:9","4:3","3:4"],defaultAspect:"16:9"}
    },
    prices:{[key("text-to-video",45,"prime")]:16200,[key("image-to-video",45,"prime")]:16200},
    retailPrices:{[key("text-to-video",45,"prime")]:20000,[key("image-to-video",45,"prime")]:20000}
  }),
  wan_30_std: base("wan_30_std","WAN 3.0 PREMIUM 30s","WAN","Video 30 detik",{
    providerModelId:"wan_30_std",hideResolution:true,promptRequired:true,promptMax:4500,
    imagesMin:0,imagesMax:9,videoRequired:false,modes:["first-end-frame","image-to-video"],modeRequired:true,
    fixedDuration:30,fixedResolution:"480p",aspectOptions:["9:16","16:9"],defaultAspect:"9:16",
    modeRules:{
      "first-end-frame":{promptRequired:true,promptMax:4500,imagesMin:0,imagesMax:2,fixedDuration:30,fixedResolution:"480p",aspectOptions:["9:16","16:9"],defaultAspect:"9:16"},
      "image-to-video":{promptRequired:true,promptMax:4500,imagesMin:1,imagesMax:9,videoOptional:true,fixedDuration:30,fixedResolution:"480p",aspectOptions:["9:16","16:9"],defaultAspect:"9:16"}
    },
    prices:{[key("first-end-frame",30,"480p")]:10800,[key("image-to-video",30,"480p")]:10800},
    retailPrices:{[key("first-end-frame",30,"480p")]:15000,[key("image-to-video",30,"480p")]:15000}
  }),
  wan_30_prime: base("wan_30_prime","WAN 3.0 Prime · 30 detik","WAN","Video generatif 30 detik",{
    promptRequired:true,imagesMin:0,imagesMax:2,fixedDuration:30,fixedResolution:"720p",providerResolutionMap:mapped480,
    prices:{[key("",30,"720p")]:6750},retailPrices:{[key("",30,"720p")]:10000}
  }),
  wan_30_pro: base("wan_30_pro","WAN 3.0 Pro · 30 detik","WAN","Foto ke Video atau Teks ke Video",{
    modes:["image-to-video","text-to-video"],modeRequired:true,fixedDuration:30,fixedResolution:"720p",providerResolutionMap:mapped480,
    modeRules:{"image-to-video":{promptRequired:true,imagesMin:1,imagesMax:9,fixedDuration:30},"text-to-video":{promptRequired:true,imagesMin:0,imagesMax:0,fixedDuration:30}},
    prices:{[key("image-to-video",30,"720p")]:7200,[key("text-to-video",30,"720p")]:7200},
    retailPrices:{[key("image-to-video",30,"720p")]:10000,[key("text-to-video",30,"720p")]:10000}
  }),
  kmc_26_std: base("kmc_26_std","Kling Motion Control 2.6 Standard","Motion Control","Mengikuti video referensi (maksimal 30 detik)",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"720p",fixedDuration:30,
    durationLabel:"Mengikuti video (maks. 30 detik)",prices:{[key("",30,"720p")]:2700},retailPrices:{[key("",30,"720p")]:5000}
  }),
  kling_mc_30_pro: base("kling_mc_30_pro","Motion Control Pro 30s 1080p Rp8.000","Motion Control","Ikuti gerakan dari video acuan · maksimal 30 detik",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"1080p",fixedDuration:30,
    durationLabel:"Ikut video (maks. 30 detik)",prices:{[key("",30,"1080p")]:3600},retailPrices:{[key("",30,"1080p")]:8000}
  }),
  motion_control_15s: base("motion_control_15s","Motion Control · 15 detik","Motion Control","Transfer gerakan dari video referensi",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"720p",fixedDuration:15,
    prices:{[key("",15,"720p")]:1800},retailPrices:{[key("",15,"720p")]:3000}
  }),
  wan30_max_spicy: base("wan30_max_spicy","WAN 3.0 Max Spicy · 20 detik","WAN","Foto ke Video 20 detik",{
     promptRequired:true,promptMax:15000,imagesMin:1,imagesMax:10,fixedDuration:20,fixedResolution:"480p",
     prices:{[key("",20,"480p")]:13500},retailPrices:{[key("",20,"480p")]:15000}
   }),
  omni_flash_i2v: base("omni_flash_i2v","Omni Flash 1.2 12V 15s - Rp1.500","Omni","",{
    modes:["i2v"],modeRequired:true,fixedDuration:15,resolutionOptions:["720p","1080p"],defaultResolution:"720p",
    modeRules:{i2v:{promptRequired:true,promptMax:5000,imagesMin:1,imagesMax:3}},
    prices:{[key("i2v",15,"720p")]:540,[key("i2v",15,"1080p")]:540},
    retailPrices:{[key("i2v",15,"720p")]:1500,[key("i2v",15,"1080p")]:1500}
  }),
  omni_flash_r2v: base("omni_flash_r2v","Omni Flash 1.2 R2V 10s - Rp1.500","Omni","",{
    promptRequired:true,promptMax:5000,imagesMin:0,imagesMax:1,videoRequired:true,fixedDuration:10,fixedResolution:"720p",
    prices:{[key("",10,"720p")]:630},retailPrices:{[key("",10,"720p")]:1500}
  }),
  muse_ai: base("muse_ai","Muse AI · 10 detik","Muse AI","Foto ke Video",{
    promptRequired:true,promptMax:7000,imagesMin:1,imagesMax:4,fixedDuration:10,fixedResolution:"720p",
    aspectOptions:["auto","9:16","16:9"],defaultAspect:"auto",
    prices:{[key("",10,"720p")]:180},retailPrices:{[key("",10,"720p")]:1500}
  }),
  kling_mc_26_std: base("kling_mc_26_std","Kling Motion Control 2.6 Std · 30 detik","Motion Control","Mengikuti video referensi (maksimal 30 detik)",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"720p",fixedDuration:30,
    durationLabel:"Mengikuti video (maks. 30 detik)",prices:{[key("",30,"720p")]:1800},retailPrices:{[key("",30,"720p")]:3000}
  }),
  motion_control_std: base("motion_control_std","Motion Control Standard","Motion Control","Mengikuti video referensi (maksimal 30 detik)",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"720p",fixedDuration:30,
    durationLabel:"Mengikuti video (maks. 30 detik)",prices:{[key("",30,"720p")]:2700},retailPrices:{[key("",30,"720p")]:4000}
  }),
  kling_mc_26_pro: base("kling_mc_26_pro","Kling Motion Control 2.6 Pro · 30 detik","Motion Control","Mengikuti video referensi (maksimal 30 detik)",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"1080p",fixedDuration:30,
    durationLabel:"Mengikuti video (maks. 30 detik)",prices:{[key("",30,"1080p")]:2250},retailPrices:{[key("",30,"1080p")]:5000}
  }),
  kling_mc_30_std: base("kling_mc_30_std","Kling Motion Control 3.0 Std · 30 detik","Motion Control","Mengikuti video referensi (maksimal 30 detik)",{
    promptRequired:false,promptMax:2000,imagesMin:1,imagesMax:1,videoRequired:true,fixedResolution:"720p",fixedDuration:30,
    durationLabel:"Mengikuti video (maks. 30 detik)",prices:{[key("",30,"720p")]:3150},retailPrices:{[key("",30,"720p")]:5000}
  }),
  wan3_ref_720p: base("wan3_ref_720p","WAN 3.0 Reference · 30 detik","WAN","Foto ke Video dengan referensi gambar",{
    promptRequired:true,promptMax:5000,imagesMin:1,imagesMax:9,videoRequired:false,fixedDuration:30,fixedResolution:"720p",
    prices:{[key("",30,"720p")]:8100},retailPrices:{[key("",30,"720p")]:13500}
  })
};
export const UNIVERSE_VIDEO_MODELS = models;
export function getUniverseVideoModel(id: string) { return models[String(id || "")] || null; }
export function getUniverseProviderCost(model: UniverseVideoModel, mode: string, duration: number, resolution: string) {
  const direct = model.prices[key(mode, duration, resolution)];
  if (Number.isFinite(direct) && direct > 0) return direct;
  const fallback = model.prices[key("", duration, resolution)];
  return Number.isFinite(fallback) && fallback > 0 ? fallback : null;
}
export function universeRetailPrice(providerCostIdr: number) {
  const margin = providerCostIdr <= 500 ? 1500 : providerCostIdr <= 1000 ? 1500 + (providerCostIdr - 500) * 3 : providerCostIdr <= 2000 ? 3000 : providerCostIdr <= 3000 ? 3000 + (providerCostIdr - 2000) : providerCostIdr <= 5000 ? 4000 + (providerCostIdr - 3000) * 0.5 : 5000;
  return Math.ceil((providerCostIdr + margin) / 20) * 20;
}
export function getUniverseCustomerPrice(model: UniverseVideoModel, mode: string, duration: number, resolution: string, providerCostIdr: number) {
  const directKey = key(mode, duration, resolution);
  const fallbackKey = key("", duration, resolution);
  const direct = Number(model.retailPrices?.[directKey] || 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const fallback = Number(model.retailPrices?.[fallbackKey] || 0);
  if (Number.isFinite(fallback) && fallback > 0) return fallback;
  return universeRetailPrice(providerCostIdr);
}
export function getUniversePriceOptions(model: UniverseVideoModel) {
  const entries: Array<{mode:string;duration:number;resolution:string;provider_cost_idr:number;customer_price_idr:number;customer_credits:number}> = [];
  for (const [composite, cost] of Object.entries(model.prices)) {
    const [mode, durationText, resolution] = composite.split("|");
    const customerPrice = Number(model.retailPrices?.[composite] || universeRetailPrice(cost));
    entries.push({mode,duration:Number(durationText),resolution,provider_cost_idr:cost,customer_price_idr:customerPrice,customer_credits:customerPrice/10});
  }
  return entries;
}
export function getUniverseModeRule(model: UniverseVideoModel, mode: string) {
  return model.modeRules?.[mode] || {};
}