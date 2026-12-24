"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

async function getAccountDestination(fallback = "/studio") {
  try {
    const response = await fetch("/api/auth/account-destination", { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (response.ok && result.destination === "/admin") return "/admin";
    return fallback === "/admin" ? "/studio" : fallback;
  } catch {
    return fallback === "/admin" ? "/studio" : fallback;
  }
}

export default function LoginPage() {
  const router = useRouter();
  const telegramMount = useRef<HTMLDivElement>(null);
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [mode,setMode] = useState<"login"|"signup">("login");
  const getDestination = () => {
    const next = new URLSearchParams(window.location.search).get("next");
    const allowed = ["/", "/studio", "/studio/generator", "/studio/history", "/studio/balance", "/studio/account", "/studio/affiliate", "/admin"];
    return next && allowed.includes(next) ? next : "/studio";
  };

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("telegram_error")) setMessage("Login Telegram belum berhasil atau sesi telah kedaluwarsa. Silakan coba kembali.");
    if (new URLSearchParams(window.location.search).has("auth_error")) setMessage("Login belum berhasil. Silakan coba kembali.");
    (window as any).onTelegramAuth = async (telegramUser: Record<string, unknown>) => {
      setBusy(true); setMessage("");
      try {
        const response = await fetch("/api/auth/telegram-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(telegramUser) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.url) throw new Error();
        window.location.assign(result.url);
      } catch { setMessage("Login Telegram belum berhasil. Silakan coba kembali."); setBusy(false); }
    };
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", "KazamaAIBot");
    script.setAttribute("data-size", "large");
    script.setAttribute("data-onauth", "onTelegramAuth(user)");
    script.setAttribute("data-request-access", "write");
    telegramMount.current?.appendChild(script);
    return () => { script.remove(); delete (window as any).onTelegramAuth; };
  }, []);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const supabase=createSupabaseBrowserClient();
      if(mode==="signup") {
        const {data,error}=await supabase.auth.signUp({email:email.trim(),password,options:{emailRedirectTo:window.location.origin+"/auth/callback?next="+encodeURIComponent(getDestination())+"&mode=signup&ref="+encodeURIComponent(new URLSearchParams(window.location.search).get("ref")||"")}});
        if(error)throw error;
        if(data.session) {
          const ref = new URLSearchParams(window.location.search).get("ref") || "";
          if (ref) await fetch("/api/affiliate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"attach_referral",referralCode:ref})}).catch(()=>{});
          const destination=await getAccountDestination();
          router.replace(destination); router.refresh();
        } else setMessage("Pendaftaran berhasil. Periksa email untuk mengonfirmasi akun.");
      } else {
        const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
        if(error)throw error;
        const destination=await getAccountDestination(getDestination());
        router.replace(destination); router.refresh();
      }
    } catch { setMessage("Email atau kata sandi belum benar. Periksa kembali, lalu coba lagi."); }
    finally {setBusy(false);}
  }

  async function google() {
    setBusy(true);setMessage("");
    try {
      const {error}=await createSupabaseBrowserClient().auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin+"/auth/callback?next="+encodeURIComponent(getDestination())+"&mode="+mode+"&ref="+encodeURIComponent(new URLSearchParams(window.location.search).get("ref")||"")}});
      if(error)throw error;
    } catch {setMessage("Login Google belum dapat diproses. Silakan coba kembali.");setBusy(false);}
  }

  return <main className="shell auth-page">
    <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><Link className="nav" href="/">Beranda</Link></header>
    <section className="hero auth-hero">
      <div className="eyebrow">SATU AKUN KAZAMA AI</div><h1>{mode==="login"?"Selamat datang kembali":"Buat akun KAZAMA AI"}</h1>
      <p>Masuk untuk melanjutkan ke ruang kerja KAZAMA AI.</p>
      <div className="panel auth-panel">
        <form className="form" onSubmit={submit}>
          <label>Alamat email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="nama@email.com"/></label>
          <label>Kata sandi<input type="password" autoComplete={mode==="login"?"current-password":"new-password"} minLength={6} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Masukkan minimal 6 karakter"/></label>
          <button className="button" type="submit" disabled={busy}>{busy?"Sedang diproses...":mode==="login"?"Masuk":"Daftar"}</button>
        </form>
        <button className="button secondary auth-google" onClick={google} disabled={busy}>Lanjutkan dengan Google</button>
        <div className="auth-telegram"><p className="notice">Atau lanjutkan dengan Telegram</p><div ref={telegramMount} className="telegram-login-mount" /></div>
        {message&&<p className="notice auth-message" role="status">{message}</p>}
        <p className="notice auth-switch">{mode==="login"?"Belum memiliki akun?":"Sudah memiliki akun?"} <button type="button" className="textButton" onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("");}}>{mode==="login"?"Buat akun":"Masuk"}</button></p>
      </div>
    </section>
  </main>;
}
