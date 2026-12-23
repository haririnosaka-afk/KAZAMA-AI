import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { signedStoredVideoUrl } from "@/lib/video-result-storage";

export const dynamic = "force-dynamic";

export async function GET(req:NextRequest) {
  try {
    const auth = await supabaseServer();
    const { data:{user}, error } = await auth.auth.getUser();
    if (error || !user) return NextResponse.json({ok:false,error:"Silakan masuk terlebih dahulu."},{status:401});
    const id = String(req.nextUrl.searchParams.get("id") || "");
    if (!id) return NextResponse.json({ok:false,error:"Video tidak ditemukan."},{status:404});
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ok:false,error:"Video belum tersedia."},{status:503});
    const db = createClient(url,key,{auth:{persistSession:false}});
    const {data:job,error:jobError} = await db.from("generation_jobs").select("user_id,status,generation_options").eq("id",id).maybeSingle();
    if (jobError || !job || job.user_id !== user.id || job.status !== "succeeded") return NextResponse.json({ok:false,error:"Video tidak ditemukan."},{status:404});
    const path = String(job.generation_options?.result_storage_path || "");
    if (!path) return NextResponse.json({ok:false,error:"Video belum tersedia."},{status:404});
    const signed = await signedStoredVideoUrl(db,path);
    return NextResponse.redirect(signed,302);
  } catch (error) {
    console.error("[KAZAMA] Stored video access failed",error);
    return NextResponse.json({ok:false,error:"Video belum dapat diputar."},{status:503});
  }
}
