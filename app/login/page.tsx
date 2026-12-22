"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

export default function LoginPage() {
  const router = useRouter();
  const telegramMount = useRef<HTMLDivElement>(null);
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [mode,setMode] = useState<"login"|"signup">("login");
  const [adminMode,setAdminMode] = useState(false);
  const [modeReady,setModeReady] = useState(false);
  function getDestination() {
    const nextPath = new URLSearchParams(window.location.search).get("next");
    return nextPath && nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/studio";
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const isAdminLogin = params.get("next") === "/admin";
    setAdminMode(isAdminLogin);
    setModeReady(true);
    if (params.has("telegram_error")) setMessage("Login Telegram gagal atau sesi telah kedaluwarsa. Silakan coba kembali.");
    if (isAdminLogin) return;
    (window as any).onTelegramAuth = async (telegramUser: Record<string, unknown>) => {
      setBusy(true); setMessage("");
      try {
        const response = await fetch("/api/auth/telegram-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(telegramUser) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.url) throw new Error("Login Telegram belum berhasil.");
        window.location.assign(result.url);
      } catch (error: any) {
        setMessage("Login Telegram belum berhasil. Silakan coba kembali.");
        setBusy(false);
      }
    };
    const telegramScript = document.createElement("script");
    telegramScript.src = "https://telegram.org/js/telegram-widget.js?22";
    telegramScript.async = true;
    telegramScript.setAttribute("data-telegram-login", "KazamaAIBot");
    telegramScript.setAttribute("data-size", "large");
    telegramScript.setAttribute("data-onauth", "onTelegramAuth(user)");
    telegramScript.setAttribute("data-request-access", "write");
    telegramMount.current?.appendChild(telegramScript);
    return () => {
      telegramScript.remove();
      delete (window as any).onTelegramAuth;
    };
  }, []);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const supabase=createSupabaseBrowserClient();
      if(mode==="signup") {
        const {data,error}=await supabase.auth.signUp({email:email.trim(),password,options:{emailRedirectTo:window.location.origin+"/auth/callback?next="+encodeURIComponent(getDestination())}});
        if(error)throw error;
        if(data.session)router.replace(getDestination());
        else setMessage("Pendaftaran berhasil. Periksa email untuk mengonfirmasi akun.");
      } else {
        const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
        if(error)throw error;
        router.replace(getDestination());
      }
    } catch(error:any) {
      setMessage("Email atau kata sandi belum benar. Periksa kembali, lalu coba lagi.");
    } finally {setBusy(false);}
  }

  async function google() {
    setBusy(true);setMessage("");
    try {
      const supabase=createSupabaseBrowserClient();
      const {error}=await supabase.auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin+"/auth/callback?next="+encodeURIComponent(getDestination())}});
      if(error)throw error;
    } catch {setMessage("Login Google belum dapat diproses. Silakan coba kembali.");setBusy(false);}
  }

  return (
    <main className="shell">
      <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><Link className="nav" href="/">Beranda</Link></header>
      <section className="hero" style={{maxWidth:520}}>
        <div className="eyebrow">AKUN KAZAMA AI</div>
        <h1 style={{fontSize:"clamp(38px,7vw,58px)"}}>{adminMode?"Masuk Admin":mode==="login"?"Masuk ke akun":"Daftar akun"}</h1>
        <div className="panel">
          <form className="form" onSubmit={submit}>
            <label>Alamat email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="nama@email.com"/></label>
            <label>Kata sandi<input type="password" autoComplete={mode==="login"?"current-password":"new-password"} minLength={6} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Masukkan minimal 6 karakter"/></label>
            <button className="button" type="submit" disabled={busy}>{busy?"Sedang diproses...":mode==="login"?"Masuk":"Daftar"}</button>
          </form>
          <button className="button secondary" style={{width:"100%",marginTop:12}} onClick={google} disabled={busy}>Masuk dengan Google</button>
          {modeReady&&!adminMode&&<div style={{marginTop:18,textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",gap:12}}>
            <p className="notice" style={{margin:0}}>Atau masuk menggunakan Telegram</p>
            <div ref={telegramMount} style={{width:"100%",minHeight:44,display:"flex",justifyContent:"center",alignItems:"center"}} />
          </div>}
          {message&&<p className="notice" role="status">{message}</p>}
          {modeReady&&!adminMode&&<p className="notice">{mode==="login"?"Belum memiliki akun?":"Sudah memiliki akun?"} <button type="button" className="textButton" onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("");}}>{mode==="login"?"Buat akun":"Masuk"}</button></p>}
        </div>
      </section>
    </main>
  );
}
