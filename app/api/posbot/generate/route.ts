import {NextRequest,NextResponse} from "next/server";
import {createClient} from "@supabase/supabase-js";
import {supabaseServer} from "@/lib/supabase-server";
import {isKazamaAdmin} from "@/lib/admin-access";
import {POSBOT_MODEL_CATALOG,getPosbotModel} from "@/lib/posbot-catalog";
function safeError(error?:any){const raw=String(error?.message||error||"");if(/moderation|content.?policy|safety.?filter|public.?figure|celebrity|artist|sensitive.?scene|face|facial|motion.?reference|reference.?motion|tokoh publik|artis|adegan sensitif|wajah|gerakan acuan/i.test(raw))return "Permintaan ditolak oleh pemeriksaan keamanan. Hindari nama artis atau tokoh publik, adegan sensitif, serta foto wajah atau gerakan acuan yang tidak diizinkan. Ubah prompt atau referensi, lalu coba lagi.";return "Video belum berhasil diproses. Silakan coba kembali nanti."}
export const dynamic="force-dynamic";
export const maxDuration=300;
const BASE="https://api.posbot.web.id/api/v1";
function dbAdmin(){const u=process.env.NEXT_PUBLIC_SUPABASE_URL,k=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!u||!k)throw new Error("Layanan akun belum siap.");return createClient(u,k,{auth:{persistSession:false}})}
async function userFrom(req:NextRequest){const secret=String(req.headers.get("x-kazama-internal-secret")||"");const expected=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");const tg=Number(req.headers.get("x-kazama-telegram-user-id")||0);const db=dbAdmin();if(expected&&secret===expected&&Number.isSafeInteger(tg)&&tg>0){const [{data:a},{data:b}]=await Promise.all([db.from("telegram_account_links").select("user_id").eq("telegram_user_id",tg).maybeSingle(),db.from("telegram_native_accounts").select("user_id").eq("telegram_user_id",tg).maybeSingle()]);const id=String(a?.user_id||b?.user_id||"");if(!id)throw Object.assign(new Error("Akun belum tertaut."),{status:401});const {data}=await db.auth.admin.getUserById(id);if(!data?.user)throw Object.assign(new Error("Akun tidak ditemukan."),{status:401});const {data:p}=await db.from("profiles").select("is_admin").eq("id",id).maybeSingle();return {...data.user,is_admin:p?.is_admin===true};}const auth=await supabaseServer();const {data,error}=await auth.auth.getUser();if(error||!data.user)throw Object.assign(new Error("Silakan masuk terlebih dahulu."),{status:401});if(isKazamaAdmin(data.user,null))return {...data.user,is_admin:true};const {data:p}=await db.from("profiles").select("is_admin").eq("id",data.user.id).maybeSingle();return {...data.user,is_admin:p?.is_admin===true};}
async function api(path:string,init:RequestInit={},timeoutMs=30000){
 const key=String(process.env.POSBOT_API_KEY||"").trim();
 if(!key)throw new Error("Layanan belum siap.");
 const r=await fetch(BASE+path,{...init,headers:{Authorization:"Bearer "+key,Accept:"application/json",...(init.body?{"Content-Type":"application/json"}:{}),...(init.headers||{})},cache:"no-store",signal:AbortSignal.timeout(timeoutMs)});
 const raw=await r.text();let d:any={};try{d=raw?JSON.parse(raw):{}}catch{}
 if(!r.ok||d?.success===false||d?.ok===false){
  const upstream=String(d?.message||d?.msg||d?.error?.message||d?.error||"").slice(0,240);
  console.error("[KAZAMA] PosBot request rejected",{path,status:r.status,code:String(d?.code||d?.error_code||"").slice(0,80),message:upstream.slice(0,160)});
  if(/balance|credit|saldo|insufficient/i.test(upstream))throw new Error("Layanan sedang tidak dapat memproses permintaan. Silakan hubungi admin KAZAMA.");
  if(/prompt|length|character/i.test(upstream))throw new Error("Prompt tidak sesuai persyaratan model. Periksa panjang dan isi prompt.");
  if(/moderation|content.?policy|safety.?filter|public.?figure|celebrity|artist|sensitive.?scene|face|facial|motion.?reference|reference.?motion|tokoh publik|artis|adegan sensitif|wajah|gerakan acuan/i.test(upstream))throw new Error("Permintaan ditolak oleh pemeriksaan keamanan. Hindari nama artis atau tokoh publik, adegan sensitif, serta foto wajah atau gerakan acuan yang tidak diizinkan. Ubah prompt atau referensi, lalu coba lagi.");
  if(/image|reference|file|url/i.test(upstream))throw new Error("Foto referensi belum dapat diterima. Periksa file dan coba unggah kembali.");
  if(r.status===401||r.status===403)throw new Error("Layanan video belum dapat menerima permintaan saat ini.");
  if(r.status===429||r.status>=500)throw new Error("Layanan video sedang sibuk atau mengalami gangguan sementara. Coba lagi beberapa saat.");
  throw new Error("Permintaan belum dapat diproses. Periksa prompt dan foto referensi, lalu coba lagi.");
 }
 return d;
}
function selected(id:string){return getPosbotModel(id)}
function posbotStoragePaths(references:any):string[]{
 const images=Array.isArray(references?.images)?references.images:[];
 const paths:string[]=[];
 for(const raw of images){
  try{
   const url=new URL(String(raw));
   const marker="/storage/v1/object/sign/universeai-inputs/";
   const index=url.pathname.indexOf(marker);
   if(index<0)continue;
   const path=decodeURIComponent(url.pathname.slice(index+marker.length));
   if(path.includes("/posbot/")&&!path.split("/").includes(".."))paths.push(path);
  }catch{}
 }
 return [...new Set(paths)];
}
async function cleanupPosbotReferences(db:any,references:any){
 const paths=posbotStoragePaths(references);
 if(!paths.length)return;
 try{
  const {error}=await db.storage.from("universeai-inputs").remove(paths);
  if(error)console.warn("[KAZAMA] PosBot temporary reference cleanup failed",error.message);
 }catch(error){console.warn("[KAZAMA] PosBot temporary reference cleanup failed",error);}
}
export async function POST(req:NextRequest){let user:any;try{user=await userFrom(req)}catch(e:any){return NextResponse.json({ok:false,error:e?.message||"Sesi akun tidak valid."},{status:e?.status||401})}let body:any;try{body=await req.json()}catch{return NextResponse.json({ok:false,error:"Data permintaan tidak valid."},{status:400})}
 const model=selected(String(body.model||""));if(!model)return NextResponse.json({ok:false,error:"Model tidak tersedia."},{status:400});
 const expectedTelegramSecret=String(process.env.TELEGRAM_WEBHOOK_SECRET||"");
 const isTelegramRequest=Boolean(expectedTelegramSecret)&&String(req.headers.get("x-kazama-internal-secret")||"")===expectedTelegramSecret&&Number(req.headers.get("x-kazama-telegram-user-id")||0)>0;
 if(!isTelegramRequest&&!POSBOT_MODEL_CATALOG.some(item=>item.id===model.id))return NextResponse.json({ok:false,error:"Model tidak tersedia."},{status:400});
 const prompt=String(body.prompt||"").trim();
 const images=Array.isArray(body.images)?body.images.map((x:any)=>String(x||"")).filter(Boolean):[];
 const videos=Array.isArray(body.videos)?body.videos.map((x:any)=>String(x||"")).filter(Boolean):[];
 const audioUrl=String(body.audio_url||"");
 const mode=String(body.mode||"");
 const requestedDuration=Number(body.duration||model.duration);
 const validUrl=(x:string)=>/^https?:\/\//i.test(x);
 if(model.prompt_max>0&&!prompt)return NextResponse.json({ok:false,error:"Prompt wajib diisi."},{status:400});
 if(prompt.length>Number(model.prompt_max||0))return NextResponse.json({ok:false,error:"Prompt melebihi batas model yang dipilih."},{status:400});
 if([...images,...videos,...(audioUrl?[audioUrl]:[])].some((x:string)=>!validUrl(x)))return NextResponse.json({ok:false,error:"Alamat referensi tidak valid."},{status:400});
 if(images.length>Number(model.max_images||0)||videos.length>Number(model.max_videos||0)||(audioUrl&&Number(model.max_audio||0)<1))return NextResponse.json({ok:false,error:"Jumlah atau jenis referensi melebihi batas model."},{status:400});
 if(model.id==="kling_30_std"&&(images.length!==1||videos.length!==1||Number(body.total_video_duration||0)<=0||Number(body.total_video_duration||0)>30))return NextResponse.json({ok:false,error:"Model ini membutuhkan satu foto dan satu video gerakan maksimal 30 detik."},{status:400});
 if(model.id==="upscale_video"&&(videos.length!==1||Number(body.total_video_duration||0)<=0||Number(body.total_video_duration||0)>30||![30,60].includes(Number(body.fps||60))))return NextResponse.json({ok:false,error:"Pilih satu video maksimal 30 detik dan FPS 30 atau 60."},{status:400});
 if(model.id==="happywan_480p_25s"&&(images.length<1||images.length>10||!["9:16","16:9"].includes(String(body.aspect_ratio||"9:16"))))return NextResponse.json({ok:false,error:"Model ini membutuhkan 1–10 foto dan rasio 9:16 atau 16:9."},{status:400});
 if(model.id==="kling4_ref_720p_15s"&&(images.length<1||images.length>10||videos.length>5))return NextResponse.json({ok:false,error:"Model ini membutuhkan 1–10 foto dan maksimal 5 video acuan."},{status:400});
 if(model.id==="wan3_ref_720p_30s"&&(images.length>9||videos.length>5||images.length+videos.length<1||![5,10,15,20,25,30].includes(requestedDuration)||requestedDuration+Number(body.total_video_duration||0)>30))return NextResponse.json({ok:false,error:"Jumlah referensi atau durasi gabungan video tidak sesuai batas 30 detik."},{status:400});
 if(["happywan_ref_480p_30s","happywan_ref_480p_45s","happywan_ref_720p_30s","happywan_ref_720p_45s"].includes(model.id)&&(images.length<1||images.length>50))return NextResponse.json({ok:false,error:"Model ini membutuhkan 1–50 foto referensi."},{status:400});
 if(model.id==="sd26_720p_30s"&&(!["t2v","i2v","r2v"].includes(mode)||images.length>10||(mode==="t2v"&&images.length>0)||(mode!=="t2v"&&images.length<1)))return NextResponse.json({ok:false,error:"Pilih mode Teks ke Video, Foto ke Video, atau Referensi ke Video dengan jumlah foto yang sesuai."},{status:400});
 const db=dbAdmin(),admin=user.is_admin===true,idem=String(req.headers.get("Idempotency-Key")||body.idempotency_key||crypto.randomUUID()).slice(0,120),ref=admin?null:"posbot-"+user.id+"-"+idem,price=model.price_idr;
 try{
  // Do not block every generation on a separate balance request.
  // The provider validates its own balance atomically when /generate is submitted.
  const {data:old}=await db.from("generation_jobs").select("id,provider_job_id,status,token_reference,customer_price_idr").eq("user_id",user.id).eq("provider","posbot").eq("request_idempotency_key",idem).maybeSingle();
  if(old?.provider_job_id)return NextResponse.json({ok:true,job_id:old.id,provider_task_id:old.provider_job_id,status:old.status,model_label:model.name,price_idr:admin?0:price,token_reference:old.token_reference,duplicate:true});
  const {data:job,error:ie}=await db.from("generation_jobs").insert({user_id:user.id,source:String(req.headers.get("x-kazama-telegram-user-id")||"")?"telegram":"website",provider:"posbot",model:model.name,model_mode:model.id==="upscale_video"?"upscale":(mode||model.modes[0]||"r2v"),status:"submitted",prompt, duration_seconds:model.id==="wan3_ref_720p_30s"?requestedDuration:model.id.includes("45s")?45:model.id.includes("30s")?30:model.id.includes("25s")?25:15,aspect_ratio:model.id==="happywan_480p_25s"?String(body.aspect_ratio||"9:16"):null,resolution:model.id.includes("720p")?"720p":"480p",reference_files:{images,videos,audios:audioUrl?[audioUrl]:[]},generation_options:{model_id:model.id,mode,fps:Number(body.fps||60),duration:requestedDuration,total_video_duration:Number(body.total_video_duration||0)},request_idempotency_key:idem,customer_price_idr:price,provider_cost_idr:model.cost_idr,token_reference:ref}).select("id").single();
  if(ie||!job)throw ie||new Error("Job gagal disimpan.");
  let charged=false;
  try{
   if(!admin){const {error}=await db.rpc("charge_rupiah",{p_user_id:user.id,p_reference_id:ref,p_amount_idr:price,p_description:"Generate video KAZAMA"});if(error){await db.from("generation_jobs").update({status:"failed",error_message:"Saldo tidak cukup."}).eq("id",job.id);return NextResponse.json({ok:false,error:"Saldo Rupiah tidak cukup. Silakan isi saldo terlebih dahulu."},{status:402});}charged=true;}
   const payload:any={model:model.id};
   if(prompt)payload.prompt=prompt;
   if(model.id==="kling_30_std"){payload.image_url=images[0];payload.video_url=videos[0];}
   else if(model.id==="upscale_video"){payload.video_url=videos[0];payload.fps=Number(body.fps||60);}
   else if(model.id==="happywan_480p_25s"){payload.image_urls=images;payload.image_url=images[0];payload.aspect_ratio=String(body.aspect_ratio||"9:16");}
   else if(model.id==="kling4_ref_720p_15s"){payload.image_urls=images;if(videos.length)payload.video_urls=videos;}
   else if(model.id==="wan3_ref_720p_30s"){if(images.length)payload.reference_image_urls=images;if(videos.length)payload.video_urls=videos;payload.duration=requestedDuration;}
   else if(model.id==="sd26_720p_30s"){payload.mode=mode;if(images.length)payload.image_urls=images;}
   else payload.image_urls=images;
   const task=await api("/generate",{method:"POST",body:JSON.stringify(payload)},45000);
   const taskId=String(task.job_id||task.job_code||task.task_id||task.task_code||task.id||task.data?.job_id||task.data?.job_code||task.data?.task_id||task.data?.task_code||task.task?.job_id||task.task?.job_code||"");
   if(task.ok===false||!taskId)throw new Error("Permintaan belum dapat dikonfirmasi.");
   await db.from("generation_jobs").update({provider_job_id:taskId,provider_task_id:taskId,status:String(task.status||"processing").toLowerCase()==="queued"?"queued":"processing",updated_at:new Date().toISOString()}).eq("id",job.id);
   return NextResponse.json({ok:true,job_id:job.id,provider_task_id:taskId,status:task.status||"processing",model_label:model.name,price_idr:admin?0:price,token_reference:ref},{status:201});
  }catch(error){if(charged){const {error:re}=await db.rpc("refund_rupiah",{p_user_id:user.id,p_reference_id:ref,p_reason:"Pengembalian biaya generate video"});if(re)console.error("[KAZAMA] PosBot refund needs review",re.message);}await db.from("generation_jobs").update({status:"failed",error_message:safeError(error),updated_at:new Date().toISOString()}).eq("id",job.id);return NextResponse.json({ok:false,error:safeError(error)},{status:502});}
 }catch(error){console.error("[KAZAMA] PosBot task submission failed",error);return NextResponse.json({ok:false,error:safeError()},{status:502});}
}
export async function GET(req:NextRequest){let user:any;try{user=await userFrom(req)}catch(e:any){return NextResponse.json({ok:false,error:e?.message||"Sesi akun tidak valid."},{status:e?.status||401})}const id=String(req.nextUrl.searchParams.get("id")||"");if(!id)return NextResponse.json({ok:false,error:"ID tugas tidak valid."},{status:400});const db=dbAdmin();const {data:job,error}=await db.from("generation_jobs").select("id,provider_job_id,model,status,result_url,user_id,reference_files").eq("id",id).eq("user_id",user.id).eq("provider","posbot").maybeSingle();if(error||!job)return NextResponse.json({ok:false,error:"Tugas tidak ditemukan."},{status:404});try{const remote=await api("/status/"+encodeURIComponent(String(job.provider_job_id)),{},10000);const status=String(remote.status||remote.data?.status||remote.task?.status||remote.data?.task?.status||"processing").toLowerCase();const done=["completed","complete","done","success","succeeded","finished"].includes(status);const failed=["failed","error","cancelled","canceled","rejected","blocked"].includes(status);const url=String(remote.result_url||remote.video_url||remote.output_url||remote.download_url||remote.data?.result_url||remote.data?.video_url||remote.data?.output_url||remote.data?.download_url||remote.task?.result_url||remote.data?.task?.result_url||"");const reportedDone=done&&Boolean(url);if(failed){const {data:transition,error:transitionError}=await db.from("generation_jobs").update({status:"failed",updated_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",user.id).not("status","in","(failed,completed,succeeded)").select("token_reference").maybeSingle();if(transitionError)throw transitionError;const ref=String(transition?.token_reference||"");if(ref){const {error:refundError}=await db.rpc("refund_rupiah",{p_user_id:user.id,p_reference_id:ref,p_reason:"Pengembalian biaya generate video"});if(refundError)console.error("[KAZAMA] PosBot refund needs review",refundError.message);}}else{await db.from("generation_jobs").update({status:reportedDone?"completed":done?"processing":status,result_url:reportedDone?url:null,updated_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",user.id);}if(reportedDone||failed)await cleanupPosbotReferences(db,job.reference_files);const rawProgress=remote.progress??remote.progress_percent??remote.data?.progress??remote.data?.progress_percent??null;const progress=reportedDone?100:done?95:typeof rawProgress==="number"?Math.max(0,Math.min(99,rawProgress<=1?rawProgress*100:rawProgress)):null;return NextResponse.json({ok:true,job:{id:job.id,status:reportedDone?"completed":failed?"failed":done?"processing":status,progress,url:reportedDone?url:null}})}catch(error){return NextResponse.json({ok:false,error:"Status video belum dapat diperbarui."},{status:502})}}
