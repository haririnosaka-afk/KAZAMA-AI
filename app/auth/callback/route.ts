import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function GET(request:NextRequest) {
  const url=new URL(request.url);
  const code=url.searchParams.get("code");
  const next=url.searchParams.get("next")||"/studio";
  const destination=next.startsWith("/")&&!next.startsWith("//")?next:"/studio";
  if(code) {
    const jar=await cookies();
    const supabase=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
      cookies:{
        getAll(){return jar.getAll();},
        setAll(values: Array<{name:string;value:string;options?:any}>){try{values.forEach(({name,value,options})=>jar.set(name,value,options));}catch{}}
      }
    });
    await supabase.auth.exchangeCodeForSession(code);
  }
  return NextResponse.redirect(new URL(destination,url.origin));
}
