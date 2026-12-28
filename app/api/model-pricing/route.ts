import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
export const dynamic="force-dynamic";
export const revalidate=0;
export async function GET(){
  try{
    const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!key)throw new Error("Unavailable");
    const db=createClient(url,key,{auth:{persistSession:false}});
    const {data,error}=await db.from("model_price_settings").select("model_id,price_idr");
    if(error)throw error;
    const prices=Object.fromEntries((data||[]).map((row:any)=>{const id=String(row.model_id);return [id.startsWith("sml:")?"creator:"+id.slice(4):id,Number(row.price_idr)];}));
    return NextResponse.json({ok:true,prices},{headers:{"Cache-Control":"no-store"}});
  }catch{return NextResponse.json({ok:false,error:"Harga model sementara tidak dapat dimuat."},{status:503,headers:{"Cache-Control":"no-store"}});}
}