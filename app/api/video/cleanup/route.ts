import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deliverTelegramVideo } from "@/lib/telegram-video-delivery";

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
    .select("id,user_id,model,status,result_url,generation_options")
    .eq("provider","posbot").eq("status","completed").not("result_url","is",null)
    .order("updated_at",{ascending:true}).limit(200);
  if (error) return NextResponse.json({ok:false},{status:500});
  let retried = 0, permanent = 0, removed = 0;
  const now = Date.now();
  for (const job of jobs || []) {
    const options = job.generation_options && typeof job.generation_options === "object" ? job.generation_options : {};
    const path = String(options.result_storage_path || "");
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
