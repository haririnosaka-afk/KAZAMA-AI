import { NextResponse } from "next/server";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const BASE = "https://api.posbot.web.id/api/v1";

async function providerStatuses(): Promise<Record<string,string>> {
  const key=String(process.env.POSBOT_API_KEY||"").trim();
  if(!key)return {};
  try {
    const response=await fetch(BASE+"/models/status",{headers:{Authorization:"Bearer "+key,Accept:"application/json"},cache:"no-store",signal:AbortSignal.timeout(5000)});
    if(!response.ok)return {};
    const payload:any=await response.json();
    const candidates=[payload?.models,payload?.data?.models,payload?.data,payload?.statuses,payload?.result?.models];
    const list=candidates.find(Array.isArray);
    const map:Record<string,string>={};
    if(Array.isArray(list)) {
      for(const item of list) {
        const id=String(item?.id||item?.model_id||item?.model_key||"");
        if(id)map[id]=String(item?.status||item?.state||item?.availability||"unknown").toLowerCase();
      }
    } else {
      const object=candidates.find(x=>x&&typeof x==="object"&&!Array.isArray(x));
      if(object)for(const [id,value] of Object.entries(object))map[id]=String((value as any)?.status||(value as any)?.state||value||"unknown").toLowerCase();
    }
    return map;
  } catch {
    return {};
  }
}

export async function GET() {
  const statuses=await providerStatuses();
  const dbUrl=process.env.NEXT_PUBLIC_SUPABASE_URL, dbKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  let priceOverrides=new Map<string,number>();
  let disabledIds=new Set<string>();
  let displayNames=new Map<string,string>();
  let settingsReady=false;
  if(dbUrl&&dbKey){
    try {
      const {createClient}=await import("@supabase/supabase-js");
      const db=createClient(dbUrl,dbKey,{auth:{persistSession:false}});
      const [{data:prices,error:priceError},{data:visibility,error:visibilityError},{data:names,error:nameError}]=await Promise.all([
        db.from("model_price_settings").select("model_id,price_idr"),
        db.from("model_visibility_settings").select("model_id,is_enabled"),
        db.from("model_display_name_settings").select("model_id,display_name")
      ]);
      if(visibilityError) throw new Error("Model visibility settings unavailable");
      settingsReady=true;
      priceOverrides=new Map((priceError ? [] : prices||[]).map((row:any)=>[String(row.model_id),Number(row.price_idr)]));
      disabledIds=new Set((visibility||[]).filter((row:any)=>row.is_enabled===false).map((row:any)=>String(row.model_id)));
      displayNames=new Map((nameError ? [] : names||[]).map((row:any)=>[String(row.model_id),String(row.display_name)]));
    } catch { settingsReady=false; }
  }
  if(!settingsReady) return NextResponse.json({ok:false,error:"Daftar model sedang tidak dapat dimuat. Silakan coba kembali."},{status:503,headers:{"Cache-Control":"no-store"}});
  const webModelIds=new Set(POSBOT_MODEL_CATALOG.map(model=>model.id));
  const models=POSBOT_MODEL_CATALOG.filter(model=>webModelIds.has(model.id)&&!disabledIds.has(model.id)).map(model=>{
    const raw=statuses[model.id]||"unknown";
    const status=/online|active|enabled|available|ready/.test(raw)?"online":/offline|maintenance|disabled|inactive|unavailable|paused/.test(raw)?"offline":"unknown";
    return {
      id:model.id,
      model_key:model.id,
      name:displayNames.get(model.id)||model.name,
      category:model.category,
      max_images:model.max_images,
      max_videos:model.max_videos,
      max_audio:model.max_audio,
      min_images:Number((model as any).min_images||0),
      min_videos:Number((model as any).min_videos||0),
      aspect_ratios:[...((model as any).aspect_ratios||[])],
      duration_options:[...((model as any).duration_options||[])],
      fps_options:[...((model as any).fps_options||[])],
      max_prompt_length:model.prompt_max,
      required_inputs:[...model.required_inputs],
      optional_inputs:[...model.optional_inputs],
      modes:[...model.modes],
      duration:model.duration,
      price_idr:Number.isSafeInteger(priceOverrides.get(model.id))?Number(priceOverrides.get(model.id)):model.price_idr,
      customer_credits:Number.isSafeInteger(priceOverrides.get(model.id))?Number(priceOverrides.get(model.id)):model.price_idr,
      status,
      prompt_max:model.prompt_max,
      available:status==="online",
      sort_order:model.sort_order
    };
  }).sort((a,b)=>a.price_idr-b.price_idr||a.sort_order-b.sort_order);
  return NextResponse.json({ok:true,models,checked_at:new Date().toISOString(),status_mode:"provider"}, {headers:{"Cache-Control":"no-store"}});
}
