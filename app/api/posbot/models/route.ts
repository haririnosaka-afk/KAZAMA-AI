import { NextResponse } from "next/server";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const dbUrl=process.env.NEXT_PUBLIC_SUPABASE_URL, dbKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  let priceOverrides=new Map<string,number>();
  let providerCosts=new Map<string,number>();
  let visibilityRows=new Map<string,boolean>();
  let disabledIds=new Set<string>();
  let displayNames=new Map<string,string>();
  let settingsReady=false;
  if(dbUrl&&dbKey){
    try {
      const {createClient}=await import("@supabase/supabase-js");
      const db=createClient(dbUrl,dbKey,{auth:{persistSession:false}});
      const [{data:prices,error:priceError},{data:visibility,error:visibilityError},{data:names,error:nameError}]=await Promise.all([
        db.from("model_price_settings").select("model_id,price_idr,provider_cost_idr"),
        db.from("model_visibility_settings").select("model_id,is_enabled"),
        db.from("model_display_name_settings").select("model_id,display_name")
      ]);
      if(visibilityError) throw new Error("Model visibility settings unavailable");
      settingsReady=true;
      priceOverrides=new Map((priceError ? [] : prices||[]).map((row:any)=>[String(row.model_id),Number(row.price_idr)]));
      providerCosts=new Map((priceError ? [] : prices||[]).map((row:any)=>[String(row.model_id),Number(row.provider_cost_idr||0)]));
      visibilityRows=new Map((visibility||[]).map((row:any)=>[String(row.model_id),row.is_enabled===true]));
      disabledIds=new Set((visibility||[]).filter((row:any)=>row.is_enabled===false).map((row:any)=>String(row.model_id)));
      displayNames=new Map((nameError ? [] : names||[]).map((row:any)=>[String(row.model_id),String(row.display_name)]));
    } catch { settingsReady=false; }
  }
  if(!settingsReady) return NextResponse.json({ok:false,error:"Daftar model sedang tidak dapat dimuat. Silakan coba kembali."},{status:503,headers:{"Cache-Control":"no-store"}});
  const webModelIds=new Set(POSBOT_MODEL_CATALOG.map(model=>model.id));
  const legacyModels=POSBOT_MODEL_CATALOG.filter(model=>webModelIds.has(model.id)&&!disabledIds.has(model.id)).map(model=>{
    const price=Number.isSafeInteger(priceOverrides.get(model.id))?Number(priceOverrides.get(model.id)):model.price_idr;
    return {
      id:model.id, model_key:model.id, name:displayNames.get(model.id)||model.name, category:model.category,
      max_images:model.max_images, max_videos:model.max_videos, max_audio:model.max_audio,
      min_images:Number((model as any).min_images||0), min_videos:Number((model as any).min_videos||0),
      aspect_ratios:[...((model as any).aspect_ratios||[])], duration_options:[...((model as any).duration_options||[])],
      fps_options:[...((model as any).fps_options||[])], max_prompt_length:model.prompt_max,
      required_inputs:[...model.required_inputs], optional_inputs:[...model.optional_inputs], modes:[...model.modes],
      duration:model.duration, price_idr:price, customer_credits:price, status:"ready", prompt_max:model.prompt_max,
      available:true, sort_order:model.sort_order
    };
  });
  const unifiedModels=CREATOR_MODELS.filter(model=>model.transport==="unified").flatMap(model=>{
    const enabled=visibilityRows.get("sml:"+model.id)===true;
    if(!enabled)return [];
    const configured=model.qualities.map(quality=>{
      const key="sml:"+model.id+":"+quality;
      const price=priceOverrides.get(key);
      const cost=providerCosts.get(key);
      return Number.isSafeInteger(price)&&Number(price)>0&&Number.isSafeInteger(cost)&&Number(cost)>0
        ? {quality,price:Number(price),cost:Number(cost)} : null;
    }).filter((item):item is {quality:string;price:number;cost:number}=>Boolean(item));
    if(!configured.length)return [];
    const priceByResolution=Object.fromEntries(configured.map(item=>[item.quality,item.price]));
    const lowestPrice=Math.min(...configured.map(item=>item.price));
    const display=displayNames.get("sml:"+model.id)||model.label;
    return [{
      id:model.id, model_key:model.id, name:display, category:"Creator Video",
      resolution_options:configured.map(item=>item.quality), quality_options:configured.map(item=>item.quality),
      price_by_resolution:priceByResolution, default_resolution:model.defaultQuality,
      max_images:model.maxImages, max_videos:model.maxVideos, max_audio:model.maxAudios,
      min_images:Number(model.minImages||0), min_videos:0, aspect_ratios:[...model.aspectRatios],
      duration_options:[...model.durations], fps_options:[], max_prompt_length:model.promptMax,
      required_inputs:["prompt"], optional_inputs:["images","videos","audios","aspect_ratio","duration","resolution"],
      modes:["t2v","i2v","r2v"], duration:model.defaultDuration,
      price_idr:lowestPrice, customer_credits:lowestPrice, status:"ready", prompt_max:model.promptMax,
      available:true, sort_order:1000+CREATOR_MODELS.indexOf(model)
    }];
  });
  const models=[...legacyModels,...unifiedModels].sort((a,b)=>a.price_idr-b.price_idr||a.sort_order-b.sort_order);
  return NextResponse.json({ok:true,models,status_mode:"submit-time"}, {headers:{"Cache-Control":"no-store"}});
}
