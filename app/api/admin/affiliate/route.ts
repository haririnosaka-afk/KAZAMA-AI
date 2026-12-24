import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";
export const dynamic = "force-dynamic";
function dbAdmin(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!url||!key)throw new Error("Layanan Affiliate belum tersedia.");return createClient(url,key,{auth:{persistSession:false}});}
async function requireAdmin(){
 const auth=await supabaseServer();const {data:{user},error}=await auth.auth.getUser();
 if(error||!user)throw Object.assign(new Error("Silakan masuk sebagai admin."),{status:401});
 const db=dbAdmin();const {data:profile,error:pe}=await db.from("profiles").select("is_admin").eq("id",user.id).maybeSingle();
 if(pe)throw pe;if(!isKazamaAdmin(user,profile))throw Object.assign(new Error("Akses admin ditolak."),{status:403});return db;
}
function fail(e:unknown){const status=Number((e as any)?.status)||500;return NextResponse.json({ok:false,error:status===500?"Permintaan Affiliate belum dapat diproses.":(e instanceof Error?e.message:"Permintaan gagal.")},{status,headers:{"Cache-Control":"no-store"}});}
export async function GET(){
 try{
  const db=await requireAdmin();
  const [{data:withdrawals,error:we},{data:events,error:ee}]=await Promise.all([
   db.from("kazama_affiliate_withdrawals").select("id,source,user_id,amount_idr,payout_method,account_name,account_number,bank_name,status,admin_note,requested_at,reviewed_at,paid_at").order("requested_at",{ascending:false}).limit(500),
   db.from("kazama_affiliate_withdrawal_events").select("id,withdrawal_id,source,user_id,old_status,new_status,note,created_at").order("created_at",{ascending:false}).limit(1000)
  ]);
  if(we||ee)throw we||ee;
  const ids=[...new Set((withdrawals||[]).map((x:any)=>String(x.user_id)))];
  const [{data:profiles,error:pe},{data:native},{data:linked}]=await Promise.all([
   ids.length?db.from("profiles").select("id,email,display_name").in("id",ids):Promise.resolve({data:[],error:null}),
   ids.length?db.from("telegram_native_accounts").select("user_id,telegram_username").in("user_id",ids):Promise.resolve({data:[]}),
   ids.length?db.from("telegram_account_links").select("user_id,telegram_username").in("user_id",ids):Promise.resolve({data:[]})
  ]);
  if(pe)throw pe;
  const names=new Map((profiles||[]).map((x:any)=>[String(x.id),x.display_name||x.email||"Akun"]));
  const tg=new Map<string,string>();for(const x of [...(native||[]),...(linked||[])])tg.set(String(x.user_id),x.telegram_username?"@"+String(x.telegram_username).replace(/^@/,""):String(names.get(String(x.user_id))||"Akun Telegram"));
  const label=(id:string,source:string)=>source==="telegram"?(tg.get(id)||String(names.get(id)||"Akun Telegram")):String(names.get(id)||"Akun Website");
  return NextResponse.json({ok:true,withdrawals:(withdrawals||[]).map((x:any)=>({...x,member_name:label(x.user_id,x.source)})),events:events||[]},{headers:{"Cache-Control":"no-store"}});
 }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
 try{
  const db=await requireAdmin();const body=await req.json().catch(()=>({}));
  const id=String(body.id||"");const status=String(body.status||"");const note=String(body.note||"").trim();
  if(!id||!["approved","rejected","paid"].includes(status)||note.length>500)return NextResponse.json({ok:false,error:"Data perubahan status tidak valid."},{status:400});
  const {error}=await db.rpc("kazama_affiliate_review_withdrawal",{p_withdrawal_id:id,p_status:status,p_admin_note:note||null});
  if(error){const m=String(error.message||"");if(m.includes("approve_before_paid"))return NextResponse.json({ok:false,error:"Pengajuan harus disetujui sebelum ditandai dibayar."},{status:409});if(m.includes("withdrawal_already_final"))return NextResponse.json({ok:false,error:"Status pengajuan sudah final."},{status:409});throw error;}
  return NextResponse.json({ok:true});
 }catch(e){return fail(e);}
}
