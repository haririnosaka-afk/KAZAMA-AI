import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { internalVideoResultUrl, storeRemoteVideoInSyln, verifySylnVideoObject } from "@/lib/video-result-storage";
import { cleanupProviderInputFiles, migrateProviderInputUrl } from "@/lib/provider-input-storage";
import {NextRequest,NextResponse} from "next/server";
import {createClient} from "@supabase/supabase-js";
import {supabaseServer} from "@/lib/supabase-server";
import {isKazamaAdmin} from "@/lib/admin-access";
import { isOperationalStockError, OPERATIONAL_STOCK_UNAVAILABLE_MESSAGE } from "@/lib/operational-stock-status";
import {POSBOT_MODEL_CATALOG,getPosbotModel} from "@/lib/posbot-catalog";
import { getCreatorModel } from "@/lib/kupe/sml-catalog";
function safeError(error?:any){if(isOperationalStockError(error))return OPERATIONAL_STOCK_UNAVAILABLE_MESSAGE;const raw=String(error?.message||error||"");if(/maintenance|temporarily unavailable|service unavailable|under maintenance|overload/i.test(raw))return "Layanan video KAZAMA AI sedang dalam pemeliharaan atau mengalami gangguan. Generate belum dapat dipastikan; silakan periksa status kembali.";if(/moderation|content.?policy|safety.?filter|public.?figure|celebrity|artist|sensitive.?scene|face|facial|motion.?reference|reference.?motion|tokoh publik|artis|adegan sensitif|wajah|gerakan acuan/i.test(raw))return "Permintaan ditolak oleh pemeriksaan keamanan. Hindari nama artis atau tokoh publik, adegan sensitif, serta foto wajah atau gerakan acuan yang tidak diizinkan. Ubah prompt atau referensi, lalu coba lagi.";return "Video belum berhasil diproses. Silakan coba kembali nanti."}
export const dynamic="force-dynamic";
export const maxDuration=300;
const BASE="https://api.posbot.web.id/api/v1";
const PROVIDER_ISSUE_TEXT = "Layanan video sedang mengalami gangguan. Pekerjaan tetap tersimpan dan akan diperiksa kembali otomatis.";
function knownActiveProviderStatus(status:string){return ["queued","pending","submitted","accepted","processing","running","in_progress","in-progress"].includes(status);}
function providerJobOverdue(createdAt:string){const started=Date.parse(String(createdAt||""));return Number.isFinite(started)&&Date.now()-started>2*60*60*1000;}


function dbAdmin(){const u=process.env.NEXT_PUBLIC_SUPABASE_URL,k=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!u||!k)throw new Error("Layanan akun belum siap.");return createClient(u,k,{auth:{persistSession:false}})}
async function userFrom(req:NextRequest){const secret=String(req.headers.get("x-kazama-internal-secret")||"");const expected=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");const tg=Number(req.headers.get("x-kazama-telegram-user-id")||0);const db=dbAdmin();if(expected&&secret===expected&&Number.isSafeInteger(tg)&&tg>0){const [{data:a},{data:b}]=await Promise.all([db.from("telegram_account_links").select("user_id").eq("telegram_user_id",tg).maybeSingle(),db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id",tg).maybeSingle()]);const id=String(a?.user_id||b?.user_id||"");if(!id)throw Object.assign(new Error("Akun belum tertaut."),{status:401});const {data}=await db.auth.admin.getUserById(id);if(!data?.user)throw Object.assign(new Error("Akun tidak ditemukan."),{status:401});const {data:p}=await db.from("profiles").select("is_admin").eq("id",id).maybeSingle();return {...data.user,is_admin:p?.is_admin===true};}const auth=await supabaseServer();const {data,error}=await auth.auth.getUser();if(error||!data.user)throw Object.assign(new Error("Silakan masuk terlebih dahulu."),{status:401});if(isKazamaAdmin(data.user,null))return {...data.user,is_admin:true};const {data:p}=await db.from("profiles").select("is_admin").eq("id",data.user.id).maybeSingle();return {...data.user,is_admin:p?.is_admin===true};}
async function api(path:string,init:RequestInit={},timeoutMs=30000){
 const key=String(process.env.POSBOT_API_KEY||"").trim();
 if(!key)throw new Error("Layanan belum siap.");
 const r=await fetch(BASE+path,{...init,headers:{Authorization:"Bearer "+key,Accept:"application/json",...(init.body?{"Content-Type":"application/json"}:{}),...(init.headers||{})},cache:"no-store",signal:AbortSignal.timeout(timeoutMs)});
 const raw=await r.text();let d:any={};try{d=raw?JSON.parse(raw):{}}catch{}
 if(!r.ok||d?.success===false||d?.ok===false){
  const upstream=String(d?.message||d?.msg||d?.error?.message||d?.error||"").slice(0,240);
  console.error("[KAZAMA] Upstream request rejected",{status:r.status});
  if(/balance|credit|saldo|insufficient|quota|out of credits/i.test(upstream))throw Object.assign(new Error(OPERATIONAL_STOCK_UNAVAILABLE_MESSAGE),{code:"KAZAMA_STOCK_UNAVAILABLE"});
  if(/maintenance|maintainance|temporarily unavailable|under maintenance|service unavailable/i.test(upstream))throw Object.assign(new Error("Layanan video KAZAMA AI sedang dalam pemeliharaan atau mengalami gangguan."),{status:r.status,reason:"PROVIDER_MAINTENANCE"});
  if(/prompt|length|character/i.test(upstream))throw new Error("Prompt tidak sesuai persyaratan model. Periksa panjang dan isi prompt.");
  if(/moderation|content.?policy|safety.?filter|public.?figure|celebrity|artist|sensitive.?scene|face|facial|motion.?reference|reference.?motion|tokoh publik|artis|adegan sensitif|wajah|gerakan acuan/i.test(upstream))throw new Error("Permintaan ditolak oleh pemeriksaan keamanan. Hindari nama artis atau tokoh publik, adegan sensitif, serta foto wajah atau gerakan acuan yang tidak diizinkan. Ubah prompt atau referensi, lalu coba lagi.");
  if(/image|reference|file|url/i.test(upstream))throw new Error("Foto referensi belum dapat diterima. Periksa file dan coba unggah kembali.");
  if(r.status===401||r.status===403)throw new Error("Layanan video belum dapat menerima permintaan saat ini.");
  if(r.status===429||r.status>=500)throw Object.assign(new Error("Layanan video sedang sibuk atau mengalami gangguan sementara. Coba lagi beberapa saat."),{status:r.status});
  throw Object.assign(new Error("Permintaan belum dapat diproses. Periksa prompt dan foto referensi, lalu coba lagi."),{status:r.status});
 }
 return d;
}
function selected(id:string){return getPosbotModel(id)}
async function cleanupPosbotReferences(db:any,references:any){ await cleanupProviderInputFiles(db,references); }
export async function POST(req:NextRequest){
 const requestStartedAt=Date.now();
 const hasInternalSecret=Boolean(req.headers.get("x-kazama-internal-secret"));
 const telegramHeader=String(req.headers.get("x-kazama-telegram-user-id")||"");
 console.info("[KAZAMA GENERATOR] generate endpoint received",{telegramRequest:Boolean(telegramHeader),internalSecretPresent:hasInternalSecret,idempotencyKeyPresent:Boolean(req.headers.get("Idempotency-Key"))});
 let user:any;
 try{user=await userFrom(req)}catch(e:any){
  console.warn("[KAZAMA GENERATOR] request authentication rejected",{telegramRequest:Boolean(telegramHeader),status:Number(e?.status||401),errorName:e instanceof Error?e.name:"UnknownError"});
  return NextResponse.json({ok:false,error:e?.message||"Sesi akun tidak valid."},{status:e?.status||401})
 }
 let body:any;
 try{body=await req.json()}catch{
  console.warn("[KAZAMA GENERATOR] request body invalid",{telegramRequest:Boolean(telegramHeader)});
  return NextResponse.json({ok:false,error:"Data permintaan tidak valid."},{status:400})
 }
 const requestedCreatorId=String(body.model||body.model_key||body.model_id||"");
 const separator=requestedCreatorId.lastIndexOf(":");
 const suffixQuality=separator>0?requestedCreatorId.slice(separator+1):"";
 const creatorCandidate=separator>0&&["480p","720p","1080p"].includes(suffixQuality)?requestedCreatorId.slice(0,separator):requestedCreatorId;
 const creatorModel=getCreatorModel(creatorCandidate);
 if(creatorModel?.transport==="unified"){
  try{
   const headers=new Headers({"Content-Type":"application/json"});
   const idem=String(req.headers.get("Idempotency-Key")||body.idempotency_key||"");
   if(idem)headers.set("Idempotency-Key",idem);
   const internalTelegram=Boolean(String(process.env.TELEGRAM_WEBHOOK_SECRET||""))&&String(req.headers.get("x-kazama-internal-secret")||"")===String(process.env.TELEGRAM_WEBHOOK_SECRET||"")&&Number(req.headers.get("x-kazama-telegram-user-id")||0)>0;
   if(internalTelegram){
    headers.set("x-kazama-internal-secret",String(req.headers.get("x-kazama-internal-secret")||""));
    headers.set("x-kazama-telegram-user-id",String(req.headers.get("x-kazama-telegram-user-id")||""));
   }else{
    const cookie=req.headers.get("cookie");
    if(cookie)headers.set("cookie",cookie);
   }
   const response=await fetch(new URL("/api/creator/generate",req.nextUrl.origin),{method:"POST",headers,body:JSON.stringify({...body,model:creatorModel.id,...(!body.resolution&&["480p","720p","1080p"].includes(suffixQuality)?{resolution:suffixQuality}:{})}),cache:"no-store",signal:AbortSignal.timeout(60000)});
   return new NextResponse(response.body,{status:response.status,statusText:response.statusText,headers:{"Content-Type":response.headers.get("content-type")||"application/json","Cache-Control":"no-store"}});
  }catch(error){
   console.error("[KAZAMA GENERATOR] Creator route handoff failed",{errorName:error instanceof Error?error.name:"UnknownError"});
   return NextResponse.json({ok:false,error:"Layanan video belum dapat menerima permintaan. Silakan coba kembali."},{status:502});
  }
 }
 const model=selected(String(body.model||""));if(!model){console.warn("[KAZAMA GENERATOR] request model rejected",{telegramRequest:Boolean(telegramHeader)});return NextResponse.json({ok:false,error:"Model tidak tersedia."},{status:400});}
 console.info("[KAZAMA GENERATOR] request validated",{telegramRequest:Boolean(telegramHeader),modelId:model.id,imageCount:Array.isArray(body.images)?body.images.length:0,videoCount:Array.isArray(body.videos)?body.videos.length:0,hasPrompt:Boolean(String(body.prompt||"").trim())});
 const selectedAspectRatio=String(body.aspect_ratio||"9:16");
 const supportedAspectRatios=(model as any).aspect_ratios;
 if(Array.isArray(supportedAspectRatios)&&supportedAspectRatios.length&&!supportedAspectRatios.includes(selectedAspectRatio))return NextResponse.json({ok:false,error:"Rasio video tidak tersedia untuk model ini."},{status:400});
 const expectedTelegramSecret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const isTelegramRequest=Boolean(expectedTelegramSecret)&&String(req.headers.get("x-kazama-internal-secret")||"")===expectedTelegramSecret&&Number(req.headers.get("x-kazama-telegram-user-id")||0)>0;
 if(!isTelegramRequest&&!POSBOT_MODEL_CATALOG.some(item=>item.id===model.id))return NextResponse.json({ok:false,error:"Model tidak tersedia."},{status:400});
 const prompt=String(body.prompt||"").trim();
 let images=Array.isArray(body.images)?body.images.map((x:any)=>String(x||"")).filter(Boolean):[];
 let videos=Array.isArray(body.videos)?body.videos.map((x:any)=>String(x||"")).filter(Boolean):[];
 let audioUrl=String(body.audio_url||"");
 const mode=String(body.mode||"");
 const requestedDuration=Number(body.duration||model.duration);
 const validUrl=(x:string)=>/^https?:\/\//i.test(x);
 if((model.required_inputs as readonly string[]).includes("prompt")&&!prompt)return NextResponse.json({ok:false,error:"Prompt wajib diisi."},{status:400});
 if(prompt.length>Number(model.prompt_max||0))return NextResponse.json({ok:false,error:"Prompt melebihi batas model yang dipilih."},{status:400});
 if([...images,...videos,...(audioUrl?[audioUrl]:[])].some((x:string)=>!validUrl(x)))return NextResponse.json({ok:false,error:"Alamat referensi tidak valid."},{status:400});
 if(images.length>Number(model.max_images||0)||videos.length>Number(model.max_videos||0)||(audioUrl&&Number(model.max_audio||0)<1))return NextResponse.json({ok:false,error:"Jumlah atau jenis referensi melebihi batas model."},{status:400});
 if(model.id!=="sd26_720p_30s"&&images.length<Number((model as any).min_images||0))return NextResponse.json({ok:false,error:"Model ini membutuhkan foto referensi sesuai batas minimal."},{status:400});
 if(model.id!=="kling_30_std"&&model.id!=="upscale_video"&&videos.length<Number((model as any).min_videos||0))return NextResponse.json({ok:false,error:"Model ini membutuhkan video referensi sesuai batas minimal."},{status:400});
 if(model.id==="kling_30_std"&&(images.length!==1||videos.length!==1||Number(body.total_video_duration||0)<=0||Number(body.total_video_duration||0)>30||!Number.isInteger(requestedDuration)||requestedDuration<1||requestedDuration>30))return NextResponse.json({ok:false,error:"Model ini membutuhkan satu foto, satu video gerakan maksimal 30 detik, dan durasi output 1–30 detik."},{status:400});
 if(model.id==="upscale_video"&&(videos.length!==1||Number(body.total_video_duration||0)<=0||Number(body.total_video_duration||0)>30||![30,60].includes(Number(body.fps||60))))return NextResponse.json({ok:false,error:"Pilih satu video maksimal 30 detik dan FPS 30 atau 60."},{status:400});
 if(model.id==="happywan_480p_25s"&&(images.length<1||images.length>10||!["9:16","16:9"].includes(String(body.aspect_ratio||"9:16"))))return NextResponse.json({ok:false,error:"Model ini membutuhkan 1–10 foto dan rasio 9:16 atau 16:9."},{status:400});
 if(model.id==="kling4_ref_720p_15s"&&(images.length<1||images.length>10||videos.length>5))return NextResponse.json({ok:false,error:"Model ini membutuhkan 1–10 foto dan maksimal 5 video acuan."},{status:400});
 if(model.id==="wan3_ref_720p_30s"&&(images.length>9||videos.length>5||images.length+videos.length<1||![5,10,15,20,25,30].includes(requestedDuration)||requestedDuration+Number(body.total_video_duration||0)>30))return NextResponse.json({ok:false,error:"Jumlah referensi atau durasi gabungan video tidak sesuai batas 30 detik."},{status:400});
 if(["happywan_ref_480p_30s","happywan_ref_480p_45s","happywan_ref_720p_30s","happywan_ref_720p_45s"].includes(model.id)&&(images.length<1||images.length>50))return NextResponse.json({ok:false,error:"Model ini membutuhkan 1–50 foto referensi."},{status:400});
 if(model.id==="sd26_720p_30s"&&(!["t2v","i2v","r2v"].includes(mode)||images.length>10||(mode==="t2v"&&images.length>0)||(mode!=="t2v"&&images.length<1)))return NextResponse.json({ok:false,error:"Pilih mode Teks ke Video, Foto ke Video, atau Referensi ke Video dengan jumlah foto yang sesuai."},{status:400});
 try {
  const allRefs=[...images,...videos,...(audioUrl?[audioUrl]:[])];
  const migrated=await Promise.all(allRefs.map((value)=>migrateProviderInputUrl(String(user.id),"posbot",value)));
  images=migrated.slice(0,images.length);
  videos=migrated.slice(images.length,images.length+videos.length);
  if(audioUrl)audioUrl=migrated[migrated.length-1]||audioUrl;
 } catch {
  return NextResponse.json({ok:false,error:"File referensi belum dapat disiapkan. Silakan unggah ulang."},{status:502});
 }
 const db=dbAdmin(),admin=user.is_admin===true,idem=String(req.headers.get("Idempotency-Key")||body.idempotency_key||crypto.randomUUID()).slice(0,120),ref=admin?null:"posbot-"+user.id+"-"+idem;
 const [{data:priceSetting,error:priceSettingError},{data:visibilitySetting,error:visibilityError},{data:nameSetting,error:nameError}]=await Promise.all([
  db.from("model_price_settings").select("price_idr").eq("model_id",model.id).maybeSingle(),
  db.from("model_visibility_settings").select("is_enabled").eq("model_id",model.id).maybeSingle(),
  db.from("model_display_name_settings").select("display_name").eq("model_id",model.id).maybeSingle()
 ]);
 if(priceSettingError||visibilityError||nameError)return NextResponse.json({ok:false,error:"Pengaturan model belum dapat diverifikasi. Coba kembali."},{status:503});
 const modelDisplayName=String(nameSetting?.display_name||model.name);
 if(visibilitySetting?.is_enabled===false)return NextResponse.json({ok:false,error:"Model ini sedang tidak tersedia."},{status:404});
 const configuredPrice=Number(priceSetting?.price_idr);
 const price=priceSetting&&Number.isSafeInteger(configuredPrice)&&configuredPrice>=0?configuredPrice:model.price_idr;
 try{
  // Do not block every generation on a separate balance request.
  // The provider validates its own balance atomically when /generate is submitted.
  const {data:old}=await db.from("generation_jobs").select("id,provider_job_id,provider_task_id,status,token_reference,customer_price_idr").eq("user_id",user.id).eq("provider","posbot").eq("request_idempotency_key",idem).maybeSingle();
  if(old){console.info("[KAZAMA GENERATOR] idempotent job reused",{jobId:old.id,status:old.status,telegramRequest:isTelegramRequest});return NextResponse.json({ok:true,job_id:old.id,status:old.status==="submission_unknown"?"processing":old.status,model_label:modelDisplayName,price_idr:admin?0:price,duplicate:true,pending_confirmation:old.status==="submission_unknown"},{status:old.status==="submission_unknown"?202:200});}
  const expectedPrice=body.expected_price_idr===undefined?null:Number(body.expected_price_idr);
  if(expectedPrice!==null&&(!Number.isSafeInteger(expectedPrice)||expectedPrice!==price))return NextResponse.json({ok:false,error:"Harga model berubah. Periksa harga terbaru lalu konfirmasi kembali sebelum membuat video."},{status:409});
  const {data:job,error:ie}=await db.from("generation_jobs").insert({user_id:user.id,source:String(req.headers.get("x-kazama-telegram-user-id")||"")?"telegram":"website",provider:"posbot",model:modelDisplayName,model_mode:model.id==="upscale_video"?"upscale":(mode||model.modes[0]||"r2v"),status:"submitted",prompt, duration_seconds:model.id==="wan3_ref_720p_30s"?requestedDuration:model.id.includes("45s")?45:model.id.includes("30s")?30:model.id.includes("25s")?25:15,aspect_ratio:Array.isArray(model.optional_inputs)&&model.optional_inputs.includes("aspect_ratio")?String(body.aspect_ratio||"9:16"):null,resolution:model.id.includes("720p")?"720p":"480p",reference_files:{images,videos,audios:audioUrl?[audioUrl]:[]},generation_options:{model_id:model.id,mode,aspect_ratio:Array.isArray(model.optional_inputs)&&model.optional_inputs.includes("aspect_ratio")?String(body.aspect_ratio||"9:16"):null,fps:Number(body.fps||60),duration:requestedDuration,total_video_duration:Number(body.total_video_duration||0),progress:10,started_at:new Date().toISOString(),progress_updated_at:new Date().toISOString(),progress_source:"estimated"},request_idempotency_key:idem,token_reference:ref,customer_price_idr:price,provider_cost_idr:model.cost_idr}).select("id").single();
  if(ie||!job)throw ie||new Error("Job gagal disimpan.");
  let charged=false;
  try{
   if(!admin){const {error}=await db.rpc("charge_rupiah",{p_user_id:user.id,p_reference_id:ref,p_amount_idr:price,p_description:"Generate video KAZAMA"});if(error){await db.from("generation_jobs").update({status:"failed",error_message:"Saldo tidak cukup."}).eq("id",job.id);return NextResponse.json({ok:false,error:"Saldo Rupiah tidak cukup. Silakan isi saldo terlebih dahulu."},{status:402});}charged=true;}
   const callbackSecret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
   const payload:any={model:model.id,...(callbackSecret?{callback_url:"https://kazamaai.my.id/api/posbot/webhook?key="+encodeURIComponent(callbackSecret)+"&kazama_job_id="+encodeURIComponent(job.id)}:{})};
   if(prompt)payload.prompt=prompt;
   if(model.id==="kling_30_std"){payload.image_url=images[0];payload.video_url=videos[0];payload.duration=requestedDuration;}
   else if(model.id==="upscale_video"){payload.video_url=videos[0];payload.fps=Number(body.fps||60);}
   else if(model.id==="happywan_480p_25s"){payload.image_urls=images;payload.image_url=images[0];payload.aspect_ratio=String(body.aspect_ratio||"9:16");}
   else if(model.id==="kling4_ref_720p_15s"){payload.image_urls=images;if(videos.length)payload.video_urls=videos;}
   else if(model.id==="wan3_ref_720p_30s"){if(images.length)payload.reference_image_urls=images;if(videos.length)payload.video_urls=videos;payload.duration=requestedDuration;}
   else if(model.id==="sd26_720p_30s"){payload.mode=mode;if(images.length)payload.image_urls=images;}
   else payload.image_urls=images;
   if(Array.isArray(model.optional_inputs)&&model.optional_inputs.includes("aspect_ratio"))payload.aspect_ratio=selectedAspectRatio;
   console.info("[KAZAMA GENERATOR] upstream submission started",{jobId:job.id,modelId:model.id,telegramRequest:isTelegramRequest,referenceImageCount:images.length,referenceVideoCount:videos.length});
   const task=await api("/generate",{method:"POST",body:JSON.stringify(payload)},45000);
   const taskId=String(task.job_id||task.job_code||task.task_id||task.task_code||task.id||task.data?.job_id||task.data?.job_code||task.data?.task_id||task.data?.task_code||task.task?.job_id||task.task?.job_code||"");
   if(task.ok===false||!taskId)throw new Error("Permintaan belum dapat dikonfirmasi.");
   console.info("[KAZAMA GENERATOR] upstream submission accepted",{jobId:job.id,hasTaskId:Boolean(taskId),elapsedMs:Date.now()-requestStartedAt});
   await db.from("generation_jobs").update({provider_job_id:taskId,status:String(task.status||"processing").toLowerCase()==="queued"?"queued":"processing",generation_options:{model_id:model.id,mode,aspect_ratio:Array.isArray(model.optional_inputs)&&model.optional_inputs.includes("aspect_ratio")?String(body.aspect_ratio||"9:16"):null,fps:Number(body.fps||60),duration:requestedDuration,total_video_duration:Number(body.total_video_duration||0),progress:20,started_at:new Date().toISOString(),progress_updated_at:new Date().toISOString(),progress_source:"estimated"},updated_at:new Date().toISOString()}).eq("id",job.id);
   return NextResponse.json({ok:true,job_id:job.id,status:task.status||"processing",model_label:model.name,price_idr:admin?0:price},{status:201});
  }catch(error){const message=String((error as any)?.message||error||"");const stockUnavailable=isOperationalStockError(error);const explicitMaintenance=String((error as any)?.reason||"")==="PROVIDER_MAINTENANCE";const uncertain=!stockUnavailable&&!explicitMaintenance&&((error as any)?.name==="TimeoutError"||(error as any)?.name==="AbortError"||Number((error as any)?.status)>=500||/timeout|timed out|fetch failed|network error/i.test(message));console.error("[KAZAMA GENERATOR] submission stage failed",{jobId:job.id,modelId:model.id,errorName:error instanceof Error?error.name:"UnknownError",status:Number((error as any)?.status||0),uncertain,elapsedMs:Date.now()-requestStartedAt});if(uncertain){const now=new Date().toISOString();await db.from("generation_jobs").update({status:"submission_unknown",error_message:null,generation_options:{model_id:model.id,mode,progress:20,started_at:now,progress_updated_at:now,progress_source:"estimated",submission_state:"awaiting_provider_confirmation"},updated_at:now}).eq("id",job.id);return NextResponse.json({ok:true,job_id:job.id,status:"processing",model_label:model.name,price_idr:admin?0:price,pending_confirmation:true},{status:202});}if(charged){const {error:re}=await db.rpc("refund_rupiah",{p_user_id:user.id,p_reference_id:ref,p_reason:"Pengembalian biaya generate video"});if(re)console.error("[KAZAMA] Background refund needs review", { errorName: re.code || "DatabaseError" });else await db.from("generation_jobs").update({token_reference:ref,wallet_settled_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",user.id);}await db.from("generation_jobs").update({status:"failed",error_message:safeError(error),updated_at:new Date().toISOString()}).eq("id",job.id);return NextResponse.json({ok:false,error:safeError(error)},{status:stockUnavailable?409:502});}
 }catch(error){console.error("[KAZAMA] Video task submission failed",{name:error instanceof Error?error.name:"UnknownError",status:Number((error as any)?.status||0)});return NextResponse.json({ok:false,error:safeError()},{status:502});}
}
function estimateProgress(options:any,createdAt:string,now:number){const started=Date.parse(String(options?.started_at||createdAt||""));const elapsed=Math.max(0,(now-(Number.isFinite(started)?started:now))/1000);const duration=Number(options?.duration||options?.total_video_duration||0);const avg=duration>=45?720:duration>=30?540:duration>=25?420:duration>=15?300:240;return Math.min(90,Math.max(30,30+Math.floor((elapsed/avg)*60)));}
function nestedResultUrl(value:any):string{const candidates=[value?.result_url,value?.video_url,value?.output_url,value?.download_url,value?.file_url,value?.media_url,value?.url,typeof value?.result==="string"?value.result:null,value?.result?.url,value?.result?.video_url,value?.result?.result_url,value?.result?.download_url,value?.result?.file_url,value?.output?.url,value?.output?.video_url,value?.output?.download_url,value?.output?.file_url,typeof value?.output==="string"?value.output:null,value?.data?.result_url,value?.data?.video_url,value?.data?.output_url,value?.data?.download_url,value?.data?.file_url,value?.data?.media_url,value?.data?.url,typeof value?.data?.result==="string"?value.data.result:null,value?.data?.result?.url,value?.data?.result?.video_url,value?.data?.result?.result_url,value?.data?.result?.download_url,value?.data?.result?.file_url,value?.data?.output?.url,value?.data?.output?.video_url,value?.data?.output?.download_url,value?.data?.output?.file_url,value?.data?.job?.result_url,value?.data?.job?.video_url,value?.data?.job?.output_url,value?.data?.job?.result?.url,value?.job?.result_url,value?.job?.video_url,value?.job?.output_url,value?.job?.result?.url,value?.task?.result_url,value?.task?.video_url,value?.task?.output_url,value?.task?.result?.url,value?.data?.task?.result_url,value?.data?.task?.result?.url];return String(candidates.find((item)=>typeof item==="string"&&/^https?:\/\//i.test(item))||"");}
async function fetchProviderStatus(taskId:string){let last:any=null;let first:any=null;for(const path of ["/status/"+encodeURIComponent(taskId)]){try{const response=await api(path,{},20000);if(!first)first=response;const result=nestedResultUrl(response);if(result)return response;const status=String(response?.status||response?.data?.status||response?.job?.status||response?.data?.job?.status||"").toLowerCase();const done=["completed","complete","done","success","succeeded","finished"].includes(status);if(!done)return response;last=new Error("Status selesai tetapi alamat hasil belum tersedia; mencoba pemeriksaan cadangan.");}catch(error){last=error;const message=String((error as any)?.message||"");const code=Number((error as any)?.status||0);if(code!==404&&code!==405&&!/404|405|not found|endpoint/i.test(message))throw error;}}if(first)return first;throw last||new Error("Status belum tersedia.");}
export async function GET(req:NextRequest){
 let user:any;try{user=await userFrom(req)}catch(e:any){return NextResponse.json({ok:false,error:e?.message||"Sesi akun tidak valid."},{status:e?.status||401})}
 const id=String(req.nextUrl.searchParams.get("id")||"");if(!id)return NextResponse.json({ok:false,error:"ID tugas tidak valid."},{status:400});
 const db=dbAdmin();
 const {data:job,error}=await db.from("generation_jobs").select("id,provider_job_id,provider_task_id,model,status,result_url,user_id,source,reference_files,generation_options,created_at,error_message,token_reference,request_idempotency_key,duration_seconds").eq("id",id).eq("user_id",user.id).eq("provider","posbot").maybeSingle();
 if(error||!job)return NextResponse.json({ok:false,error:"Tugas tidak ditemukan."},{status:404});
 if(job.status==="succeeded"&&job.result_url){await deliverTelegramVideo(db,job,job.result_url);const {data:latest}=await db.from("generation_jobs").select("generation_options").eq("id",job.id).maybeSingle();const latestOptions=latest?.generation_options||{};return NextResponse.json({ok:true,job:{id:job.id,status:"succeeded",progress:100,url:new URL(internalVideoResultUrl(job.id),req.nextUrl.origin).toString(),telegram_video_sent:Boolean(latestOptions._kazama_telegram_video_sent_at),telegram_result_link_sent:Boolean(latestOptions._kazama_telegram_large_link_sent_at),telegram_delivery_method:String(latestOptions._kazama_telegram_delivery_method||''),telegram_video_delivery_pending:Boolean(latestOptions._kazama_telegram_delivery_claimed_at&&!latestOptions._kazama_telegram_video_sent_at&&!latestOptions._kazama_telegram_large_link_sent_at)}});}
  const providerTaskId=String(job.provider_job_id||job.provider_task_id||"").trim();
  if(!providerTaskId){
   const waiting=["submitted","submission_unknown","queued","processing"].includes(String(job.status||"").toLowerCase());
   if(waiting){const ageMs=Date.now()-Date.parse(String(job.created_at||""));const issue=Number.isFinite(ageMs)&&ageMs>5*60*1000;return NextResponse.json({ok:true,job:{id:job.id,status:job.status==="submission_unknown"?"submission_unknown":"processing",progress:Number(job.generation_options?.progress||0),pending_confirmation:true,service_issue:issue,status_message:PROVIDER_ISSUE_TEXT,submission_state:"awaiting_provider_task_id"}});}
  }
  if(job.status==="failed"){
  const reference=String(job.token_reference||("posbot-"+job.user_id+"-"+String(job.request_idempotency_key||"")));
  if(reference){
   const {data:charge}=await db.from("rupiah_ledger").select("id").eq("user_id",job.user_id).eq("reference_id",reference).eq("entry_type","generate_charge").maybeSingle();
   if(charge){
    const {error:refundError}=await db.rpc("refund_rupiah",{p_user_id:user.id,p_reference_id:reference,p_reason:"Pengembalian biaya generate video"});
    if(!refundError)await db.from("generation_jobs").update({token_reference:reference,wallet_settled_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",user.id);
    else console.error("[KAZAMA] Failed-job refund needs review",{errorName:refundError.code||"DatabaseError"});
   }
  }
  return NextResponse.json({ok:true,job:{id:job.id,status:"failed",progress:99,error:"Video belum berhasil diproses. Jika saldo terpotong, pengembalian diproses otomatis."}});
}
 try{
  const remote=await fetchProviderStatus(providerTaskId);
  const rawStatus=String(remote.status||remote.data?.status||remote.task?.status||remote.data?.task?.status||remote.job?.status||remote.data?.job?.status||"").toLowerCase();
  const status=rawStatus||"unknown";
  const done=["completed","complete","done","success","succeeded","finished"].includes(status);
  if(["maintenance","maintaining","unavailable","offline","paused","overloaded"].includes(status)||(!done&&!["failed","error","cancelled","canceled","rejected","blocked"].includes(status)&&!knownActiveProviderStatus(status))){
   const checkedAt=new Date().toISOString();const nextOptions={...job.generation_options,provider_health_state:"temporarily_unavailable",provider_health_checked_at:checkedAt,last_provider_status:status};
   await db.from("generation_jobs").update({generation_options:nextOptions,updated_at:checkedAt}).eq("id",job.id).eq("user_id",user.id).eq("status",job.status);
   return NextResponse.json({ok:true,job:{id:job.id,status:job.status,progress:Number(job.generation_options?.progress||0),service_issue:true,status_message:PROVIDER_ISSUE_TEXT}});
  }
  if(knownActiveProviderStatus(status)&&providerJobOverdue(String(job.created_at||""))){
   const checkedAt=new Date().toISOString();const nextOptions={...job.generation_options,provider_health_state:"stalled",provider_health_checked_at:checkedAt,last_provider_status:status};
   await db.from("generation_jobs").update({generation_options:nextOptions,updated_at:checkedAt}).eq("id",job.id).eq("user_id",user.id).eq("status",job.status);
   return NextResponse.json({ok:true,job:{id:job.id,status:job.status,progress:Number(job.generation_options?.progress||0),service_issue:true,status_message:"Pekerjaan melewati waktu pemrosesan normal. KAZAMA sedang memverifikasi status akhirnya; jangan mengirim generate ulang."}});
  }
  const failed=["failed","error","cancelled","canceled","rejected","blocked"].includes(status);
  const url=nestedResultUrl(remote);
  const reportedDone=done&&Boolean(url);
  const now=Date.now();
  const options=job.generation_options&&typeof job.generation_options==="object"?job.generation_options:{};
  const raw=remote.progress??remote.progress_percent??remote.data?.progress??remote.data?.progress_percent??null;
  const numericProgress=raw===null||raw===undefined||raw===""?NaN:Number(raw);
  const providerPct=Number.isFinite(numericProgress)?Math.max(0,Math.min(99,numericProgress<=1?Math.round(numericProgress*100):Math.round(numericProgress))):null;
  const estimated=estimateProgress(options,job.created_at,now);
  const prior=Math.max(10,Math.min(99,Number(options.progress)||10));
  const nextProgress=reportedDone?100:Math.max(prior,providerPct===null?estimated:providerPct);
  // A timeout or stale poll is not proof that the provider rejected a render.
  // Only an explicit terminal provider response may fail and settle a charged job.
  if(failed){
   const reason="Video tidak berhasil diproses oleh layanan.";
   const {data:transition,error:transitionError}=await db.from("generation_jobs").update({status:"failed",error_message:reason,generation_options:{...options,progress:99,progress_updated_at:new Date(now).toISOString(),progress_source:providerPct===null?"estimated":"provider",last_provider_status:status},updated_at:new Date(now).toISOString()}).eq("id",job.id).eq("user_id",user.id).not("status","in","(failed,completed,succeeded)").select("id,token_reference").maybeSingle();
   if(transitionError)throw transitionError;
   if(transition?.id){
    const ref=String(transition.token_reference||job.token_reference||("posbot-"+job.user_id+"-"+String(job.request_idempotency_key||"")));
    if(ref){const {error:refundError}=await db.rpc("refund_rupiah",{p_user_id:user.id,p_reference_id:ref,p_reason:"Pengembalian biaya generate video"});if(refundError)console.error("[KAZAMA] Background refund needs review", { errorName: refundError.code || "DatabaseError" });else await db.from("generation_jobs").update({token_reference:ref,wallet_settled_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",user.id);}
   }
   await cleanupPosbotReferences(db,job.reference_files);
   return NextResponse.json({ok:true,job:{id:job.id,status:"failed",progress:99,error:reason}});
  }
  let newOptions:any={...options,provider_health_state:"healthy",provider_health_checked_at:new Date(now).toISOString(),progress:nextProgress,progress_updated_at:new Date(now).toISOString(),progress_source:providerPct===null?"estimated":"provider",last_provider_status:status,...(done&&!url&&!options.provider_completed_at?{provider_completed_at:new Date(now).toISOString()}: {})};
  let storedResultUrl:string|null=null;
  let completedInSyln=false;
  if(reportedDone){
   try{
    const existingPath=String(options.syln_result_path||"");
    const existingReadable=existingPath?await verifySylnVideoObject(existingPath):false;
    const saved=existingReadable?{path:existingPath,contentType:options.syln_result_content_type||"video/mp4",size:options.syln_result_size||0}:await storeRemoteVideoInSyln(job.id,url);
    const savedAt=new Date(now).toISOString();
    newOptions={...newOptions,_kazama_web_ready_at:savedAt,provider_result_url:url,syln_result_path:saved.path,syln_result_content_type:saved.contentType,syln_result_size:saved.size,result_storage_path:null,result_persistence_pending:false,progress:100,progress_source:"provider"};
    storedResultUrl=url;
    completedInSyln=true;
   }catch(storageError){
    console.error("[KAZAMA] POSBOT result persistence pending",{jobId:job.id,errorName:storageError instanceof Error?storageError.name:"UnknownError"});
    newOptions={...newOptions,provider_result_url:url,provider_completed_at:options.provider_completed_at||new Date(now).toISOString(),result_persistence_pending:true,progress:99,progress_source:"provider"};
   }
  }
  const update:any={status:completedInSyln?"succeeded":"processing",result_url:reportedDone?url:null,error_message:null,generation_options:newOptions,updated_at:new Date(now).toISOString()};
  const {data:updatedJob,error:updateError}=await db.from("generation_jobs").update(update).eq("id",job.id).eq("user_id",user.id).not("status","in","(failed,completed,succeeded)").select("id").maybeSingle();
  if(updateError)throw updateError;
  if(!updatedJob?.id){
   const {data:currentJob,error:currentJobError}=await db.from("generation_jobs").select("status,result_url,generation_options").eq("id",job.id).eq("user_id",user.id).maybeSingle();
   if(currentJobError)throw currentJobError;
   if(currentJob?.status==="failed")return NextResponse.json({ok:true,job:{id:job.id,status:"failed",progress:99,error:"Video belum berhasil diproses. Jika saldo terpotong, pengembalian diproses otomatis."}});
   if(currentJob?.status==="succeeded"&&currentJob.result_url)return NextResponse.json({ok:true,job:{id:job.id,status:"succeeded",progress:100,url:new URL(internalVideoResultUrl(job.id),req.nextUrl.origin).toString()}});
   return NextResponse.json({ok:true,job:{id:job.id,status:"processing",progress:99,storage_pending:true}});
  }
  if(completedInSyln){job.generation_options=newOptions;await cleanupPosbotReferences(db,job.reference_files);await deliverTelegramVideo(db,job,storedResultUrl||url);}
  const {data:latestMeta}=await db.from("generation_jobs").select("generation_options").eq("id",job.id).maybeSingle();
  const telegramVideoSent=Boolean(latestMeta?.generation_options?._kazama_telegram_video_sent_at);
  const telegramDeliveryPending=Boolean(latestMeta?.generation_options?._kazama_telegram_delivery_claimed_at&&!telegramVideoSent);
  return NextResponse.json({ok:true,job:{id:job.id,status:completedInSyln?"succeeded":"processing",progress:completedInSyln?100:Math.min(99,nextProgress),url:completedInSyln?internalVideoResultUrl(job.id):null,storage_pending:reportedDone&&!completedInSyln,telegram_video_sent:telegramVideoSent,telegram_video_delivery_pending:telegramDeliveryPending}});
 }catch(error:any){
  const checkedAt=new Date().toISOString();const options=job.generation_options&&typeof job.generation_options==="object"?job.generation_options:{};
  const nextOptions={...options,provider_health_state:"temporarily_unavailable",provider_health_checked_at:checkedAt,provider_health_error_count:Number(options.provider_health_error_count||0)+1};
  await db.from("generation_jobs").update({generation_options:nextOptions,updated_at:checkedAt}).eq("id",job.id).eq("user_id",user.id).eq("status",job.status);
  console.warn("[KAZAMA] POSBOT status check deferred",{jobId:job.id,status:Number(error?.status||0),errorName:error instanceof Error?error.name:"UnknownError"});
  return NextResponse.json({ok:true,job:{id:job.id,status:job.status,progress:Number(options.progress||0),service_issue:true,status_message:PROVIDER_ISSUE_TEXT}});
 }
}
