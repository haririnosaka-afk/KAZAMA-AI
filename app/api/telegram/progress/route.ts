import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { cleanupProviderInputFiles } from "@/lib/provider-input-storage";
import { fetchWithRetry } from "@/lib/universal-provider-engine";
import { storeRemoteVideoInSyln, verifySylnVideoObject } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const BASE = "https://api.posbot.web.id/api/v1";
const DONE = ["completed","complete","done","success","succeeded","finished"];
const FAILED = ["failed","error","cancelled","canceled","rejected","blocked"];

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}
function resultUrl(value:any):string {
  const candidates = [value?.result_url,value?.video_url,value?.output_url,value?.download_url,value?.file_url,value?.url,value?.result?.url,value?.result?.video_url,value?.result?.result_url,value?.output?.url,value?.data?.result_url,value?.data?.video_url,value?.data?.output_url,value?.data?.url,value?.data?.result?.url,value?.data?.result?.video_url,value?.data?.output?.url,value?.job?.result_url,value?.job?.video_url,value?.job?.result?.url,value?.data?.job?.result_url,value?.data?.job?.video_url,value?.data?.job?.result?.url];
  return String(candidates.find((x)=>typeof x==="string"&&/^https:\/\//i.test(x))||"");
}
async function providerStatus(id:string) {
  const key=String(process.env.POSBOT_API_KEY||"").trim();
  if(!key) throw new Error("Unavailable");
  for(const path of ["/status/"+encodeURIComponent(id)]) {
    const response=await fetchWithRetry(BASE+path,{headers:{Authorization:"Bearer "+key,Accept:"application/json"},cache:"no-store"},{attempts:2,timeoutMs:12000,baseDelayMs:800});
    const raw=await response.text(); let data:any={}; try{data=raw?JSON.parse(raw):{};}catch{}
    if(response.status===404||response.status===405) continue;
    if(!response.ok) throw new Error("Status unavailable");
    return data;
  }
  throw new Error("Task unavailable");
}
function progressBar(p:number) { const n=Math.max(0,Math.min(10,Math.round(p/10))); return "▓".repeat(n)+"░".repeat(10-n); }
async function notifyCustomerFailure(db:any,job:any) {
  const title="Video gagal diproses";
  const message="Video "+String(job.model||"KAZAMA AI")+" belum berhasil diproses. Silakan periksa riwayat aktivitas. ID riwayat: "+String(job.id);
  const {data,error}=await db.from("notifications").select("id").eq("user_id",job.user_id).eq("title",title).eq("message",message).limit(1).maybeSingle();
  if(error) throw error;
  if(data?.id) return false;
  const {error:insertError}=await db.from("notifications").insert({user_id:job.user_id,title,message,kind:"system"});
  if(insertError) throw insertError;
  return true;
}
function normalizeTelegramText(value:string):string {
  return String(value||"").replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\\r/g, "\n");
}
async function editTelegram(chatId:number,messageId:number,text:string) {
  text=normalizeTelegramText(text);
  const token=String(process.env.TELEGRAM_BOT_TOKEN||"");
  if(!token) throw new Error("Bot unavailable");
  const response=await fetch("https://api.telegram.org/bot"+token+"/editMessageText",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:chatId,message_id:messageId,text,disable_web_page_preview:true}),cache:"no-store",signal:AbortSignal.timeout(20000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok&&!/message is not modified/i.test(String(data.description||""))) throw new Error("Telegram update failed");
}

export async function GET(req:NextRequest) {
  const expected=String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET||process.env.TELEGRAM_WEBHOOK_SECRET||"");
  const supplied=String(req.headers.get("x-kazama-monitor-secret")||req.headers.get("authorization")||"").replace(/^Bearer\\s+/i,"");
  if(!expected||supplied!==expected) return NextResponse.json({ok:false},{status:401});
  const db=dbAdmin();
  const {data:jobs,error}=await db.from("generation_jobs")
    .select("id,user_id,provider_job_id,provider_task_id,model,status,created_at,generation_options,result_url,reference_files,token_reference")
    .eq("provider","posbot").in("status",["queued","pending","submitted","processing","running","submission_unknown","succeeded","failed"])
    .gte("created_at",new Date(Date.now()-7*24*60*60*1000).toISOString()).order("created_at",{ascending:true}).limit(100);
  if(error) return NextResponse.json({ok:false},{status:500});
  let checked=0,updated=0,delivered=0,failed=0;
  for(const job of jobs||[]) {
    let options=job.generation_options&&typeof job.generation_options==="object"&&!Array.isArray(job.generation_options)?{...job.generation_options}:{};
    const chatId=Number(options._kazama_telegram_chat_id||0);
    const messageId=Number(options._kazama_telegram_progress_message_id||0);
    const taskId=String(job.provider_job_id||job.provider_task_id||"");
    if(job.status==="failed") {
      try { await notifyCustomerFailure(db,job); } catch { /* Retry on the next scheduler cycle. */ }
      if(chatId>0&&messageId>0) try { await editTelegram(chatId,messageId,"❌ "+String(job.model||"KAZAMA AI")+"\\nVideo belum berhasil diproses. Silakan periksa riwayat aktivitas.\\nID riwayat: "+job.id); updated++; } catch {}
      continue;
    }
    if(job.status==="succeeded") {
      if(job.result_url) {
        const sent=await deliverTelegramVideo(db,job,String(job.result_url));
        if(sent) delivered++;
      }
      continue;
    }
    if(!taskId) {
      if(job.status==="submission_unknown"&&chatId>0&&messageId>0) {
        try {
          await editTelegram(chatId,messageId,"⏳ "+String(job.model||"KAZAMA AI")+"\nPermintaan belum dapat dikonfirmasi. Tim sistem sedang memeriksa statusnya. Jangan mengirim generate ulang dulu.\nID riwayat: "+job.id);
          updated++;
        } catch {}
      }
      continue;
    }
    let remote:any;
    try { remote=await providerStatus(taskId); } catch { continue; }
    checked++;
    const state=String(remote?.status||remote?.data?.status||remote?.job?.status||remote?.data?.job?.status||"processing").toLowerCase();
    const url=resultUrl(remote);
    if(DONE.includes(state)&&url) {
      const now=new Date().toISOString();
      const existingPath=String(options.syln_result_path||options.result_storage_path||"");
      let saved:{path:string;contentType:string;size:number};
      try {
        const existingReadable=existingPath?await verifySylnVideoObject(existingPath):false;
        saved=existingReadable
          ? {path:existingPath,contentType:String(options.syln_result_content_type||"video/mp4"),size:Number(options.syln_result_size||0)}
          : await storeRemoteVideoInSyln(job.id,url);
      } catch(storageError) {
        const pendingOptions={
          ...options,
          provider_result_url:url,
          provider_completed_at:options.provider_completed_at||now,
          result_persistence_pending:true,
          result_persistence_last_error:storageError instanceof Error?storageError.name:"StorageError",
          result_persistence_retry_at:new Date(Date.now()+60_000).toISOString(),
          progress:99,
          progress_source:"background_monitor",
          last_provider_status:state
        };
        const {error:pendingError}=await db.from("generation_jobs").update({
          status:"processing",
          result_url:null,
          error_message:null,
          generation_options:pendingOptions,
          updated_at:now
        }).eq("id",job.id).eq("user_id",job.user_id).in("status",["queued","pending","submitted","processing","running"]);
        if(pendingError) console.error("[KAZAMA] Telegram result persistence retry could not be saved.",{errorName:pendingError.name||"DatabaseError"});
        continue;
      }
      const storedOptions={
        ...options,
        provider_result_url:url,
        syln_result_path:saved.path,
        syln_result_content_type:saved.contentType,
        syln_result_size:saved.size,
        _kazama_syln_saved_at:now,
        _kazama_web_ready_at:now,
        result_persistence_pending:false,
        result_persistence_retry_at:null,
        progress:100,
        progress_source:"provider",
        provider_completed_at:options.provider_completed_at||now,
        last_provider_status:state
      };
      const {data:completed,error:saveError}=await db.from("generation_jobs").update({
        status:"succeeded",
        result_url:url,
        error_message:null,
        generation_options:storedOptions,
        updated_at:now
      }).eq("id",job.id).eq("user_id",job.user_id).in("status",["queued","pending","submitted","processing","running"]).select("id").maybeSingle();
      if(saveError||!completed?.id) continue;
      const completedJob={...job,status:"succeeded",result_url:url,generation_options:storedOptions};
      const sent=await deliverTelegramVideo(db,completedJob,url);
      if(sent) delivered++;
      await cleanupProviderInputFiles(db,job.reference_files);
      if(chatId>0&&messageId>0) try{
        await editTelegram(chatId,messageId,sent
          ? "✅ "+String(job.model||"KAZAMA AI")+" · 100%\\nVideo berhasil dikirim."
          : "✅ "+String(job.model||"KAZAMA AI")+" · 100%\\nVideo selesai. Pengiriman sedang dicoba kembali.");
      }catch{}
      updated++;
      continue;
    }
    if(DONE.includes(state)&&!url) {
      const checks=Number(options.completed_without_output_checks||0)+1;
      if(checks>=3) {
        const reason="Hasil video belum tersedia setelah beberapa pemeriksaan. Biaya akan dikembalikan jika sudah terpotong.";
        const {data:transition,error:transitionError}=await db.from("generation_jobs")
          .update({status:"failed",error_message:reason,generation_options:{...options,completed_without_output_checks:checks,last_provider_status:state,progress:99},updated_at:new Date().toISOString()})
          .eq("id",job.id).eq("user_id",job.user_id).not("status","in","(failed,completed,succeeded)")
          .select("token_reference").maybeSingle();
        if(transitionError) continue;
        try { await notifyCustomerFailure(db,{...job,user_id:job.user_id}); } catch { /* Retry through the failed-job lane. */ }
        if(transition?.token_reference) {
          const {error:refundError}=await db.rpc("refund_rupiah",{p_user_id:job.user_id,p_reference_id:transition.token_reference,p_reason:"Pengembalian biaya generate video"});
          if(refundError) console.error("[KAZAMA] Telegram monitor refund needs review",{errorCode:refundError.code||"DatabaseError"});
        }
        await cleanupProviderInputFiles(db,job.reference_files);
        if(chatId>0&&messageId>0) try{await editTelegram(chatId,messageId,"❌ Hasil video belum tersedia. Biaya akan dikembalikan jika sudah terpotong.\\nID riwayat: "+job.id);}catch{}
        failed++;
      } else {
        await db.from("generation_jobs").update({
          generation_options:{...options,completed_without_output_checks:checks,last_provider_status:state,progress:99,progress_source:"background_monitor"},
          updated_at:new Date().toISOString()
        }).eq("id",job.id).eq("user_id",job.user_id).in("status",["queued","pending","submitted","processing","running"]);
      }
      continue;
    }
    if(FAILED.includes(state)) {
      const reason="Video tidak berhasil diproses. Biaya akan dikembalikan jika sudah terpotong.";
      const {data:transition,error:transitionError}=await db.from("generation_jobs")
        .update({status:"failed",error_message:reason,generation_options:{...options,progress:99,progress_updated_at:new Date().toISOString(),last_provider_status:state},updated_at:new Date().toISOString()})
        .eq("id",job.id).eq("user_id",job.user_id).not("status","in","(failed,completed,succeeded)")
        .select("token_reference").maybeSingle();
      if(transitionError) continue;
      try { await notifyCustomerFailure(db,job); } catch { /* Retry through the failed-job lane. */ }
      if(transition?.token_reference) {
        const {error:refundError}=await db.rpc("refund_rupiah",{p_user_id:job.user_id,p_reference_id:transition.token_reference,p_reason:"Pengembalian biaya generate video"});
        if(refundError) console.error("[KAZAMA] Telegram monitor refund needs review",refundError.message);
      }
      await cleanupProviderInputFiles(db,job.reference_files);
      if(chatId>0&&messageId>0) try{await editTelegram(chatId,messageId,"❌ Video belum berhasil diproses. Biaya akan dikembalikan jika sudah terpotong.\\nID riwayat: "+job.id);}catch{}
      failed++;
      continue;
    }
    const elapsed=Math.max(0,Math.floor((Date.now()-(Date.parse(String(job.created_at||""))||Date.now()))/60000));
    const estimated=Math.min(90,Math.max(10,10+elapsed*5));
    const rawProgress=Number(remote?.progress??remote?.data?.progress??remote?.job?.progress??remote?.data?.job?.progress);
    const pct=Number.isFinite(rawProgress)&&rawProgress>0?Math.min(99,Math.max(estimated,Math.round(rawProgress))):estimated;
    const old=Number(options.progress||0);
    const progress=Math.min(99,Math.max(old,pct));
    if(progress!==old) {
      options={...options,progress,progress_updated_at:new Date().toISOString(),progress_source:Number.isFinite(rawProgress)&&rawProgress>0?"provider":"estimated",last_provider_status:state};
      await db.from("generation_jobs").update({generation_options:options}).eq("id",job.id).eq("user_id",job.user_id);
    }
    if(chatId>0&&messageId>0) try {
      await editTelegram(chatId,messageId,"🎬 PROGRES VIDEO KAZAMA AI\\n\\nStatus: "+(progress>=99?"Menunggu hasil video...":"Sedang dibuat")+
        "\\n"+progress+"%\\n"+progressBar(progress)+"\\n\\nID tugas: "+job.id);
      updated++;
    } catch {}
  }
  const {data:smlJobs,error:smlError}=await db.from("generation_jobs")
    .select("id,user_id,model,status,generation_options,created_at")
    .eq("provider","kupe_sml").eq("source","telegram")
    .in("status",["submitted","queued","processing","submission_unknown","failed","succeeded"])
    .gte("created_at",new Date(Date.now()-7*24*60*60*1000).toISOString()).order("created_at",{ascending:true}).limit(100);
  if(smlError) {
    console.error("[KAZAMA TELEGRAM] SML progress records could not be loaded.");
  } else {
    for(const job of smlJobs||[]) {
      const options=job.generation_options&&typeof job.generation_options==="object"&&!Array.isArray(job.generation_options)?{...job.generation_options}:{};
      const chatId=Number(options._kazama_telegram_chat_id||0);
      const messageId=Number(options._kazama_telegram_progress_message_id||0);
      if(!Number.isSafeInteger(chatId)||chatId<=0||!Number.isSafeInteger(messageId)||messageId<=0) continue;
      let message="";
      if(job.status==="succeeded") {
        message=options._kazama_telegram_result_link_sent_at
          ?"✅ "+String(job.model||"KAZAMA AI")+" · 100%\\nVideo selesai. Link hasil KAZAMA sudah dikirim."
          :"✅ "+String(job.model||"KAZAMA AI")+" · 100%\\nVideo selesai. Hasil sedang disiapkan.";
      } else if(job.status==="failed") {
        try { await notifyCustomerFailure(db,job); } catch { /* Retry on the next scheduler cycle. */ }
        message="❌ "+String(job.model||"KAZAMA AI")+"\\nVideo belum berhasil diproses. Silakan periksa riwayat aktivitas.";
      } else if(job.status==="submission_unknown") {
        const recoveryExhausted=Number(options.submission_recovery_attempts||0)>=3 || options.submission_recovery_exhausted===true;
        if(recoveryExhausted) {
          message="❌ PENGIRIMAN VIDEO TIDAK TERKONFIRMASI\\n\\n"+String(job.model||"KAZAMA AI")+"\\nSistem tidak menerima ID tugas maupun konfirmasi bahwa proses video berhasil dimulai setelah pemeriksaan berulang. Progres 99% sebelumnya bukan bukti video sedang dibuat.\\n\\nPekerjaan ini dihentikan dari tampilan progres aktif dan memerlukan pemeriksaan admin. Jangan kirim ulang dulu agar tidak membuat pekerjaan ganda. Status provider belum dapat dipastikan sebagai gagal.";
        } else {
          message="⏳ "+String(job.model||"KAZAMA AI")+"\\nPengiriman sedang diverifikasi. Jangan mengirim permintaan generate ulang. Status akan diperbarui otomatis setelah ada konfirmasi.";
        }
      } else {
        const progress=Math.max(1,Math.min(99,Number(options.progress)||10));
        message="🎬 PROGRES VIDEO KAZAMA AI\\n\\n"+String(job.model||"Video")+
          "\\nStatus: "+(progress>=99?"Menunggu hasil video...":"Sedang dibuat")+
          "\\n"+progress+"%\\n"+progressBar(progress);
      }
      try { await editTelegram(chatId,messageId,message); updated++; }
      catch { /* The progress message may have been deleted by the user. */ }
    }
  }

  return NextResponse.json({ok:true,checked,updated,delivered,failed});
}
