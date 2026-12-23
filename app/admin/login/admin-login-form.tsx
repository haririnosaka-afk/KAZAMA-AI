"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
export default function AdminLoginForm() {
  const router=useRouter(); const [email,setEmail]=useState(""); const [password,setPassword]=useState("");
  const [busy,setBusy]=useState(false); const [message,setMessage]=useState("");
  useEffect(()=>{
    const error=new URLSearchParams(window.location.search).get("error");
    if(error==="forbidden")setMessage("Akun ini tidak memiliki hak akses admin.");
    else if(error==="unavailable")setMessage("Akses admin sementara tidak tersedia. Silakan coba kembali.");
    void (async()=>{
      try {
        const {data:{user}}=await createSupabaseBrowserClient().auth.getUser();
        if(!user)return;
        const response=await fetch("/api/admin/access-check",{cache:"no-store"});
        if(response.ok)router.replace("/admin");
        else if(response.status===403){await createSupabaseBrowserClient().auth.signOut();setMessage("Akun ini tidak memiliki hak akses admin.");}
      } catch {setMessage(current=>current||"Pemeriksaan akun belum berhasil. Silakan coba kembali.");}
    })();
  },[router]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;setBusy(true);setMessage("");
    const supabase=createSupabaseBrowserClient();
    try{
      const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
      if(error)throw error;
      const response=await fetch("/api/admin/access-check",{cache:"no-store"});
      if(!response.ok){await supabase.auth.signOut();if(response.status===403)throw new Error("forbidden");throw new Error("unavailable");}
      router.replace("/admin");router.refresh();
    }catch(error){
      setMessage(error instanceof Error&&error.message==="forbidden"?"Akun ini tidak memiliki hak akses admin.":error instanceof Error&&error.message==="unavailable"?"Akses admin sementara tidak tersedia. Silakan coba kembali.":"Email atau kata sandi belum benar. Periksa kembali, lalu coba lagi.");
    }finally{setBusy(false);}
  }
  return <div className="panel">
    <form className="form" onSubmit={submit}>
      <label>Alamat email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email admin"/></label>
      <label>Kata sandi<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Kata sandi admin"/></label>
      <button className="button" type="submit" disabled={busy}>{busy?"Memeriksa akses...":"Masuk ke Panel Admin"}</button>
    </form>
    {message&&<p className="notice" role="alert">{message}</p>}
  </div>;
}