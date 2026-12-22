export const dynamic = "force-dynamic";

import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { KAZAMA_MODELS } from "@/lib/models";
import Generator from "./generator";
import LogoutButton from "./logout-button";

function rupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
}

export default async function StudioPage() {
  const supabase = await createSupabaseServerClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (claimsError || !userId) redirect("/login");

  // Customer rupiah balance is stored in profiles.balance. wallets.balance_idr is not the active balance source.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("display_name,balance,is_admin")
    .eq("user_id", userId)
    .maybeSingle();
  const balance = profileError ? null : Number(profile?.balance ?? 0);

  return (
    <main className="shell">
      <nav className="nav">
        <Link className="brand" href="/">KAZAMA<span> AI</span></Link>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}><span className="muted">{claimsData.claims.email ?? ""}</span>{profile?.is_admin ? <Link className="pill" href="/admin">Admin</Link> : null}<LogoutButton /></div>
      </nav>
      <section className="hero" style={{ paddingTop: 54 }}>
        <div className="eyebrow">WORKSPACE</div>
        <h1 style={{ fontSize: 52 }}>Studio kamu.</h1>
        <p className="lead">Selamat datang{profile?.display_name ? ", " + profile.display_name : ""}. Pilih model yang ingin kamu gunakan.</p>
      </section>
      <section className="panel">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><h2>Saldo akun</h2><Link className="pill" href="/topup">Isi saldo</Link></div>
        {balance === null ? <p className="muted">Saldo belum dapat dimuat. Silakan muat ulang beberapa saat lagi.</p> : <p style={{ fontSize: 32, fontWeight: 700 }}>{rupiah(balance)}</p>}
      </section>
      <Generator />
      <section style={{ padding: "34px 0 70px" }}>
        <div style={{ display: "flex", alignItems: "end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
          <div><div className="eyebrow">KATALOG RESMI</div><h2 style={{ fontSize: 30, marginBottom: 6 }}>Model video</h2><p className="muted" style={{ marginTop: 0 }}>10 model tersedia dalam katalog. Harga sudah termasuk biaya layanan.</p></div>
          <span className="pill">10 model</span>
        </div>
        <div className="model-grid">
          {KAZAMA_MODELS.map((model) => (
            <article className="model-card" key={model.id}>
              <div className="model-type">{model.input === "motion-control" ? "MOTION CONTROL" : model.input === "upscale" ? "VIDEO ENHANCER" : "VIDEO GENERATOR"}</div>
              <h3>{model.name}</h3>
              <p className="model-duration">{model.durationSeconds} detik maksimal / sesuai model</p>
              <div className="model-price">{rupiah(model.priceIdr)}</div>
              <span className="muted" style={{ fontSize: 12 }}>Tersedia di formulir generator</span>
            </article>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 18 }}>Unggah referensi melalui URL publik yang dapat diakses. Pastikan media tidak memerlukan login atau akses khusus.</p>
      </section>
    </main>
  );
}
