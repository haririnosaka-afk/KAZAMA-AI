import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
import { POSBOT_MODEL_CATALOG } from "@/lib/posbot-catalog";
import { CREATOR_MODELS } from "@/lib/kupe/sml-catalog";
import { getUnifiedVideoCapabilities, getUnifiedVideoAllowedModels } from "@/lib/kupe/unified-video-transport";
import { UNIVERSE_VIDEO_MODELS } from "@/lib/universeai-video-catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;
function settingModels(): Array<{id:string;name:string;domain:string}> {
  return [
    ...Object.values(UNIVERSE_VIDEO_MODELS).map((m:any)=>({id:"universal:"+m.id,name:String(m.name).replace(/\s+\d{3,4}p\b/ig,"").trim(),domain:"Universal AI"})),
    ...POSBOT_MODEL_CATALOG.map(m=>({id:m.id,name:String(m.name).replace(/\s+\d{3,4}p\b/ig,"").trim(),domain:"Studio Video"})),
    ...CREATOR_MODELS.map(m=>({id:"creator:"+m.id,name:m.label,domain:"Creator Video"}))
  ];
}
async function adminDb() {
  const auth = await supabaseServer();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) throw Object.assign(new Error("Silakan masuk sebagai admin."), { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Object.assign(new Error("Layanan admin belum tersedia."), { status: 503 });
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: profile, error: profileError } = await db.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  if (profileError) throw Object.assign(new Error("Akses admin belum dapat diperiksa."), { status: 503 });
  if (!isKazamaAdmin(user, profile)) throw Object.assign(new Error("Akses admin ditolak."), { status: 403 });
  return { db, user };
}
function fail(error: unknown) {
  const status = Number((error as any)?.status) || 500;
  return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Permintaan belum berhasil." }, { status, headers: { "Cache-Control": "no-store" } });
}
export async function GET() {
  try {
    const { db } = await adminDb();
    const { data, error } = await db.from("model_visibility_settings").select("model_id,is_enabled,updated_at");
    if (error) throw error;
    const saved = new Map((data || []).map((row:any)=>[String(row.model_id).startsWith("sml:")?"creator:"+String(row.model_id).slice(4):String(row.model_id),row]));
    const models = settingModels().map(model=>{
      const row:any=saved.get(model.id);
      const creatorModel = CREATOR_MODELS.find(item => "creator:"+item.id === model.id);
      const safeDefault = creatorModel?.transport === "unified" ? false : true;
      return {...model,is_enabled:row?row.is_enabled===true:safeDefault,updated_at:row?.updated_at||null};
    });
    return NextResponse.json({ok:true,models},{headers:{"Cache-Control":"no-store"}});
  } catch(error){return fail(error);}
}
export async function POST(req: NextRequest) {
  try {
    const { db, user } = await adminDb();
    const body = await req.json().catch(()=>null);
    const modelId=String(body?.model_id||""), enabled=body?.is_enabled;
    if(!settingModels().some(model=>model.id===modelId)||typeof enabled!=="boolean"){
      return NextResponse.json({ok:false,error:"Pilihan model atau status tidak valid."},{status:400});
    }
    const dbModelId=modelId.startsWith("creator:")?"sml:"+modelId.slice(8):modelId;
    if(enabled&&modelId.startsWith("creator:")){
      const creator=CREATOR_MODELS.find(item=>"creator:"+item.id===modelId);
      if(creator?.transport==="unified"){
        const keys=creator.qualities.map(quality=>"sml:"+creator.id+":"+quality);
        const {data:prices,error:priceError}=await db.from("model_price_settings").select("model_id,price_idr,provider_cost_idr").in("model_id",keys);
        if(priceError)throw Object.assign(new Error("Migrasi pengaturan biaya provider belum diterapkan."),{status:503});
        const saved=new Map((prices||[]).map((row:any)=>[String(row.model_id),row]));
        const complete=keys.every(key=>{
          const row:any=saved.get(key);
          return Number.isSafeInteger(Number(row?.price_idr))&&Number(row?.price_idr)>0&&Number.isSafeInteger(Number(row?.provider_cost_idr))&&Number(row?.provider_cost_idr)>0;
        });
        if(!complete)return NextResponse.json({ok:false,error:"Isi harga jual dan biaya provider untuk semua resolusi model ini sebelum mengaktifkannya."},{status:409});
        const [{data:capabilities},{data:allowed}]=await Promise.all([getUnifiedVideoCapabilities(),getUnifiedVideoAllowedModels()]);
        const capabilityRows=Array.isArray(capabilities)?capabilities:Array.isArray(capabilities?.data)?capabilities.data:Array.isArray(capabilities?.models)?capabilities.models:Array.isArray(capabilities?.data?.models)?capabilities.data.models:Array.isArray(capabilities?.result?.models)?capabilities.result.models:[];
        const allowedRows=Array.isArray(allowed)?allowed:Array.isArray(allowed?.data)?allowed.data:Array.isArray(allowed?.models)?allowed.models:Array.isArray(allowed?.data?.models)?allowed.data.models:Array.isArray(allowed?.result?.models)?allowed.result.models:[];
        const capability=capabilityRows.find((item:any)=>String(item?.id||item?.model||item?.model_id)===creator.apiType);
        const permitted=allowedRows.some((item:any)=>String(typeof item==="string"?item:item?.id||item?.model||item?.model_id)===creator.apiType);
        const supportedDurations=Array.isArray(capability?.durations)?capability.durations.map(Number):[];
        const supportedResolutions=Array.isArray(capability?.resolutions)?capability.resolutions.map(String):[];
        if(!capability||!permitted||!creator.qualities.every(value=>supportedResolutions.includes(value))||!creator.durations.every(value=>supportedDurations.includes(value))){
          return NextResponse.json({ok:false,error:"Akses API atau spesifikasi model belum lengkap. Periksa akses dan spesifikasi sebelum mengaktifkan."},{status:409});
        }
      }
    }
    const {error}=await db.from("model_visibility_settings").upsert({model_id:dbModelId,is_enabled:enabled,updated_at:new Date().toISOString(),updated_by:user.id},{onConflict:"model_id"});
    if(error)throw error;
    return NextResponse.json({ok:true,model_id:modelId,is_enabled:enabled},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return fail(error);}
}