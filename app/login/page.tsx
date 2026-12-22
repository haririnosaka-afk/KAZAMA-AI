"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

export default function LoginPage() {
  const router = useRouter();
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [mode,setMode] = useState<"login"|"signup">("login");

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const supabase=createSupabaseBrowserClient();
      if(mode==="signup") {
        const {data,error}=await supabase.auth.signUp({email:email.trim(),password,options:{emailRedirectTo:window.location.origin+"/auth/callback?next=/studio"}});
        if(error)throw error;
        if(data.session)router.replace("/studio");
        else setMessage("Pendaftaran berhasil. Periksa email untuk mengonfirmasi akun.");
      } else {
        const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
        if(error)throw error;
        router.replace("/studio");
      }
    } catch(error:any) {
      setMessage(error?.message||"Akun belum dapat diproses. Periksa email dan kata sandi.");
    } finally {setBusy(false);}
  }

  async function google() {
    setBusy(true);setMessage("");
    try {
      const supabase=createSupabaseBrowserClient();
      const {error}=await supabase.auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin+"/auth/callback?next=/studio"}});
      if(error)throw error;
    } catch(error:any) {setMessage(error?.message||"Login Google belum dapat diproses.");setBusy(false);}
  }

  return (
    <main className="shell">
      <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><Link className="nav" href="/">Beranda</Link></header>
      <section className="hero" style={{maxWidth:520}}>
        <div className="eyebrow">Akun KAZAMA</div>
        <h1 style={{fontSize:"clamp(38px,7vw,58px)"}}>{mode==="login"?"Masuk akun":"Buat akun"}</h1>
        <div className="panel">
          <form className="form" onSubmit={submit}>
            <label>Email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="nama@email.com"/></label>
            <label>Kata sandi<input type="password" autoComplete={mode==="login"?"current-password":"new-password"} minLength={6} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimal 6 karakter"/></label>
            <button className="button" type="submit" disabled={busy}>{busy?"Memproses...":mode==="login"?"Masuk":"Daftar"}</button>
          </form>
          <button className="button secondary" style={{width:"100%",marginTop:12}} onClick={google} disabled={busy}>Lanjutkan dengan Google</button>
          {message&&<p className="notice" role="status">{message}</p>}
          <p className="notice">{mode==="login"?"Belum punya akun?":"Sudah punya akun?"} <button type="button" className="textButton" onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("");}}>{mode==="login"?"Daftar sekarang":"Masuk"}</button></p>
        </div>
      </section>
    </main>
  );
}
