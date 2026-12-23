import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";
import { storeProviderVideo, internalVideoResultUrl } from "@/lib/video-result-storage";

const PROVIDER_BASE = "https://api.posbot.web.id/api/v1";

function extractResultUrl(value:any):string {
  const candidates = [value?.result_url,value?.video_url,value?.output_url,value?.download_url,value?.file_url,value?.media_url,value?.url,value?.result?.url,value?.result?.video_url,value?.result?.result_url,value?.result?.download_url,value?.result?.file_url,value?.output?.url,value?.output?.video_url,value?.output?.download_url,value?.output?.file_url,value?.data?.result_url,value?.data?.video_url,value?.data?.output_url,value?.data?.download_url,value?.data?.file_url,value?.data?.media_url,value?.data?.url,value?.data?.result?.url,value?.data?.result?.video_url,value?.data?.result?.result_url,value?.data?.result?.download_url,value?.data?.result?.file_url,value?.data?.output?.url,value?.data?.output?.video_url,value?.data?.output?.download_url,value?.data?.output?.file_url,value?.data?.job?.result_url,value?.data?.job?.video_url,value?.data?.job?.output_url,value?.data?.job?.result?.url,value?.job?.result_url,value?.job?.video_url,value?.job?.output_url,value?.job?.result?.url];
  return String(candidates.find((item)=>typeof item==="string"&&/^https:\/\//i.test(item))||"");
}

async function fetchProviderResult(taskId:string) {
  const key=String(process.env.POSBOT_API_KEY||"").trim();
  if(!key) throw new Error("Provider unavailable");
  for(const path of ["/jobs/"+encodeURIComponent(taskId),"/status/"+encodeURIComponent(taskId)]) {
    const response=await fetch(PROVIDER_BASE+path,{headers:{Authorization:"Bearer "+key,Accept:"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000)});
    const raw=await response.text(); let data:any={}; try{data=raw?JSON.parse(raw):{};}catch{}
    if(response.status===404||response.status===405) continue;
    if(!response.ok) throw new Error("Provider status unavailable");
    return data;
  }
  throw new Error("Provider task unavailable");
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function dbAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Storage unavailable");
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function POST(req:NextRequest) {
  const expected = String(process.env.KAZAMA_ACTIVITY_MONITOR_SECRET || process.env.TELEGRAM_WEBHOOK_SECRET || "");
  const supplied = String(req.headers.get("x-kazama-monitor-secret") || "");
  if (!expected || supplied !== expected) return NextResponse.json({ok:false},{status:401});
  const db = dbAdmin();
  const { data: jobs, error } = await db.from("generation_jobs")
    .select("id,user_id,provider_job_id,model,status,result_url,generation_options")
    .eq("provider","posbot").in("status",["succeeded","failed"])
    .order("updated_at",{ascending:true}).limit(200);
  if (error) return NextResponse.json({ok:false},{status:500});
  let retried = 0, permanent = 0, removed = 0;
  const now = Date.now();
  for (const job of jobs || []) {
    let options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
    // Recover jobs that KAZAMA marked failed even though the provider completed them.
    if (job.status === "failed" && job.provider_job_id) {
      try {
        const remote = await fetchProviderResult(String(job.provider_job_id));
        const remoteStatus = String(remote?.status || remote?.data?.status || remote?.job?.status || remote?.data?.job?.status || "").toLowerCase();
        const remoteUrl = extractResultUrl(remote);
        if (["completed","complete","done","success","succeeded","finished"].includes(remoteStatus) && remoteUrl) {
          const savedAt = new Date().toISOString();
          let storedUrl = remoteUrl;
          try {
            const stored = await storeProviderVideo(db,job.id,remoteUrl);
            options = {...options,result_storage_path:stored.path,result_storage_bucket:"universeai-results",_kazama_video_storage_state:"temporary",_kazama_video_temp_saved_at:savedAt};
            storedUrl = internalVideoResultUrl(job.id);
          } catch (storageError) {
            console.error("[KAZAMA] Recovery storage delayed; keeping provider result URL for delivery", storageError);
            options = {...options,result_storage_path:null,_kazama_storage_pending:true,_kazama_video_storage_state:"temporary",_kazama_video_temp_saved_at:savedAt};
          }
          options = {...options,_kazama_web_ready_at:savedAt,progress:100,progress_source:"provider",last_provider_status:remoteStatus,provider_completed_at:savedAt};
          const {error:recoverError}=await db.from("generation_jobs").update({status:"succeeded",result_url:storedUrl,error_message:null,generation_options:options,updated_at:savedAt}).eq("id",job.id).eq("status","failed");
          if (recoverError) throw recoverError;
          job.status = "completed"; job.result_url = storedUrl; job.generation_options = options;
          const delivered = await deliverTelegramVideo(db,job,storedUrl);
          if (delivered) retried++;
          continue;
        }
      } catch (error) {
        console.error("[KAZAMA] Failed task recovery check failed", error);
      }
      continue;
    }
    if (job.status !== "succeeded" || !job.result_url) continue;
    let path = String(options.result_storage_path || "");
    if (!path && options._kazama_storage_pending && job.provider_job_id) {
      try {
        const remote = await fetchProviderResult(String(job.provider_job_id));
        const remoteUrl = extractResultUrl(remote);
        const remoteStatus = String(remote?.status || remote?.data?.status || remote?.job?.status || remote?.data?.job?.status || "").toLowerCase();
        if (remoteUrl && ["completed","complete","done","success","succeeded","finished"].includes(remoteStatus)) {
          try {
            const stored = await storeProviderVideo(db,job.id,remoteUrl);
            path = stored.path;
            const savedAt = new Date().toISOString();
            options = {...options,result_storage_path:path,result_storage_bucket:"universeai-results",_kazama_storage_pending:false,_kazama_web_ready_at:savedAt,_kazama_video_storage_state:"temporary",_kazama_video_temp_saved_at:savedAt};
            job.result_url = internalVideoResultUrl(job.id);
            await db.from("generation_jobs").update({result_url:job.result_url,generation_options:options,updated_at:savedAt}).eq("id",job.id);
          } catch (storageError) {
            console.error("[KAZAMA] Provider result storage retry delayed", storageError);
            await deliverTelegramVideo(db,job,remoteUrl);
            retried++;
            continue;
          }
        }
      } catch (recoveryError) {
        console.error("[KAZAMA] Provider result retry unavailable", recoveryError);
      }
    }
    if (!path) continue;
    if (options._kazama_video_storage_state === "permanent") { permanent++; continue; }
    if (!options._kazama_telegram_video_sent_at) {
      await deliverTelegramVideo(db,job,String(job.result_url || ""));
      retried++;
    }
    const { data: latest } = await db.from("generation_jobs").select("generation_options").eq("id",job.id).maybeSingle();
    const latestOptions = latest?.generation_options && typeof latest.generation_options === "object" ? latest.generation_options : options;
    if (latestOptions._kazama_video_storage_state === "permanent") { permanent++; continue; }
    const savedAt = Date.parse(String(latestOptions._kazama_video_temp_saved_at || ""));
    if (Number.isFinite(savedAt) && now - savedAt >= 10 * 60 * 1000 && !latestOptions._kazama_telegram_video_sent_at) {
      const { error: removeError } = await db.storage.from("universeai-results").remove([path]);
      if (!removeError) {
        await db.from("generation_jobs").update({
          result_url:null,
          error_message:"Video tidak berhasil dikirim dalam batas penyimpanan sementara. Silakan hubungi admin.",
          generation_options:{...latestOptions,result_storage_path:null,_kazama_video_storage_state:"expired",_kazama_video_expired_at:new Date().toISOString()}
        }).eq("id",job.id);
        removed++;
      }
    }
  }
  return NextResponse.json({ok:true,checked:(jobs||[]).length,retried,permanent,removed});
}
