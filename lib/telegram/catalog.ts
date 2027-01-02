import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS } from "@/lib/creator-catalog";
import { dbAdmin } from "./core";
import { sayVideoGenerator } from "./messaging";

function telegramVideoPublicName(name:string) {
 const value=String(name||"").trim();
 const normalized=value.toLowerCase().replace(/[^a-z0-9]/g,"");
 if(!value||normalized.includes("posbot")||normalized.includes("smlgen")||normalized.includes("manxia")||normalized.includes("openpix")||normalized.includes("mxb")||normalized.includes("kupe")||normalized.includes("universeai")||/(^|[^a-z0-9])sml([^a-z0-9]|$)/i.test(value)||/https?:\/\//i.test(value)) return "Video AI";
 return value.replace(/\s+(?:Rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+(?:,\d+)?$/i,"").trim()||"Video AI";
}
export async function currentPosbotPrice(modelId:string,fallback:number):Promise<number>{
 try {const db=dbAdmin();const {data,error}=await db.from("model_price_settings").select("price_idr").eq("model_id",modelId).maybeSingle();if(error)return fallback;const value=Number(data?.price_idr);return data&&Number.isSafeInteger(value)&&value>=0?value:fallback;}catch{return fallback;}
}
export async function currentDisplayName(modelId:string,fallback:string):Promise<string>{
 try{const db=dbAdmin();const {data,error}=await db.from("model_display_name_settings").select("display_name").eq("model_id",modelId).maybeSingle();const value=String(data?.display_name||"").trim();const candidate=!error&&value?value:fallback;const safe=telegramVideoPublicName(candidate);return safe==="Video AI"?telegramVideoPublicName(fallback):safe;}catch{return telegramVideoPublicName(fallback);}
}
export function smlQualityLabel(value:string){return value;}
export async function currentSmlPrice(modelId:string,quality:string,fallback:number):Promise<number>{
 try{const db=dbAdmin();const {data,error}=await db.from("model_price_settings").select("price_idr").eq("model_id","sml:"+modelId+":"+quality).maybeSingle();if(error)return fallback;const value=Number(data?.price_idr);return data&&Number.isSafeInteger(value)&&value>=0?value:fallback;}catch{return fallback;}
}
export async function isModelVisible(modelId:string):Promise<boolean>{
 try{const db=dbAdmin();const {data,error}=await db.from("model_visibility_settings").select("is_enabled").eq("model_id",modelId).maybeSingle();return !error&&data?.is_enabled!==false;}catch{return false;}
}
export const POSBOT_MODELS = POSBOT_MODEL_CATALOG.map((model) => ({
 id:model.id,name:telegramVideoPublicName(model.name),price:model.price_idr,cost:model.cost_idr,max:model.max_images,prompt:model.prompt_max,promptRequired:(model.required_inputs as readonly string[]).includes("prompt"),duration:model.duration,
 maxVideos:model.max_videos,maxAudio:model.max_audio,aspectRatios:[...((model as any).aspect_ratios||[])],requiredInputs:[...model.required_inputs],optionalInputs:[...model.optional_inputs],modes:[...model.modes],category:model.category
}));
type PosbotMenuData = { expiresAt: number; ready: boolean; data: any; disabledIds: Set<string>; displayNames: Map<string, string>; priceOverrides: Map<string, number> };
let posbotMenuDataCache: PosbotMenuData | null = null;
let posbotMenuRefreshPromise: Promise<PosbotMenuData> | null = null;
async function refreshPosbotMenuData(origin: string): Promise<PosbotMenuData> {
 if (posbotMenuRefreshPromise) return posbotMenuRefreshPromise;
 posbotMenuRefreshPromise = (async () => {
  const [modelResult, visibilityResult, namesResult, pricesResult] = await Promise.all([
   (async () => {
    try {
     const response = await fetch(origin + "/api/posbot/models", { cache: "no-store", signal: AbortSignal.timeout(8000) });
     const value = await response.json().catch(() => ({}));
     return response.ok && value?.ok && Array.isArray(value.models) ? value : null;
    } catch { return null; }
   })(),
   (async () => { try { const { data, error } = await dbAdmin().from("model_visibility_settings").select("model_id,is_enabled"); return { ok: !error, rows: data || [] }; } catch { return { ok: false, rows: [] }; } })(),
   (async () => { try { const { data, error } = await dbAdmin().from("model_display_name_settings").select("model_id,display_name"); return { ok: !error, rows: data || [] }; } catch { return { ok: false, rows: [] }; } })(),
   (async () => { try { const { data, error } = await dbAdmin().from("model_price_settings").select("model_id,price_idr"); return { ok: !error, rows: data || [] }; } catch { return { ok: false, rows: [] }; } })()
  ]);
  const ready = Boolean(modelResult && visibilityResult.ok);
  const next: PosbotMenuData = {
   expiresAt: Date.now() + 15_000,
   ready,
   data: modelResult || {},
   disabledIds: new Set(ready ? (visibilityResult.rows || []).filter((row:any) => row.is_enabled === false).map((row:any) => String(row.model_id)) : POSBOT_MODELS.map(model => model.id)),
   displayNames: new Map((namesResult.ok ? namesResult.rows : []).map((row:any) => [String(row.model_id), String(row.display_name)])),
   priceOverrides: new Map((pricesResult.ok ? pricesResult.rows : []).map((row:any) => [String(row.model_id), Number(row.price_idr)]))
  };
  posbotMenuDataCache = next;
  return next;
 })().finally(() => { posbotMenuRefreshPromise = null; });
 return posbotMenuRefreshPromise;
}
export function warmPosbotMenuData(origin: string) {
 void refreshPosbotMenuData(origin).catch(error => {
  console.warn("[KAZAMA TELEGRAM] Studio Video warm-up skipped.", { errorName: error instanceof Error ? error.name : "UnknownError" });
 });
}
async function getPosbotMenuData(origin: string): Promise<PosbotMenuData> {
 const cached = posbotMenuDataCache;
 if (cached && Date.now() < cached.expiresAt) return cached;
 if (cached) {
  warmPosbotMenuData(origin);
  return cached;
 }
 return refreshPosbotMenuData(origin);
}
export async function showPosbotModels(chatId:number, origin:string) {
 const menuStartedAt = Date.now();
 const menuData = await getPosbotMenuData(origin);
 if (!menuData.ready) {
  await sayVideoGenerator(chatId,"Pengaturan model sedang tidak dapat diverifikasi. Daftar model sementara ditutup agar pilihan yang dinonaktifkan tidak bisa digunakan. Silakan coba kembali sebentar lagi.",{inline_keyboard:[[{text:"↻ COBA LAGI",callback_data:"open_video"}],[{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]]});
  return;
 }
 const data = menuData.data;
 const disabledIds = menuData.disabledIds;
 const displayNames = menuData.displayNames;
 const priceOverrides = menuData.priceOverrides;
 const entries:any[] = [];
 for (const def of POSBOT_MODELS) {
  if (disabledIds.has(def.id)) continue;
  const item=(data.models||[]).find((x:any)=>String(x.id||x.model_key)===def.id);
  const currentPrice=Number(item?.price_idr??priceOverrides.get(def.id)??def.price);
  const rawName=String(displayNames.get(def.id)||def.name);
  const displayName=telegramVideoPublicName(rawName);
  const priceLabel=" · Rp"+Math.max(0,Math.round(currentPrice)).toLocaleString("id-ID");
  entries.push({price:currentPrice,sort:entries.length,label:"🎬 "+displayName+priceLabel,callback_data:"pb_select:"+def.id});
 }
 for (const model of CREATOR_MODELS) {
  if (disabledIds.has("sml:"+model.id)) continue;
  const qualities=model.qualities||Object.keys(model.retailPrice) as Array<"480p"|"720p"|"1080p">;
  const currentPrices=qualities.map(quality=>Number(priceOverrides.get("sml:"+model.id+":"+quality)??model.retailPrice[quality]??Number.MAX_SAFE_INTEGER));
  const startingPrice=Math.min(...currentPrices);
  const fallback=model.id==="seedance26_vip"?"Seedance 2.6":model.id==="seedance25_flash_vip"?"Seedance 2.5 Flash":model.label;
  const displayName=telegramVideoPublicName(String(displayNames.get("sml:"+model.id)||fallback));
  const priceLabel=" · Rp"+Math.max(0,Math.round(startingPrice)).toLocaleString("id-ID");
  entries.push({price:startingPrice,sort:entries.length,label:"🎬 "+displayName+priceLabel,callback_data:"kupe_select:"+model.id});
 }
 entries.sort((a,b)=>a.price-b.price||a.sort-b.sort);
 const rows:any[]=entries.map(entry=>[{text:String(entry.label).slice(0,64),callback_data:entry.callback_data}]);
 rows.push([{text:"⌂ MENU UTAMA",callback_data:"open_menu"}]);
 const intro="KAZAMA AI · STUDIO VIDEO\n\nPilih model untuk memulai. Semua model tersedia dalam satu daftar generator.";
 await sayVideoGenerator(chatId,intro,{inline_keyboard:rows});
 console.info("[KAZAMA TELEGRAM] Studio Video menu ready", {
  elapsedMs: Date.now() - menuStartedAt,
  cacheFresh: Date.now() < menuData.expiresAt,
  modelCount: rows.length - 1
 });
}

export async function showVideoModels(chatId: number, telegramId: number, origin: string) {
  await showPosbotModels(chatId, origin);
}
