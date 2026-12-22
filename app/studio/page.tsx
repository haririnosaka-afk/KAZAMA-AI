export const dynamic = "force-dynamic";

import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-server";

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
    .select("display_name,balance")
    .eq("user_id", userId)
    .maybeSingle();
  const balance = profileError ? null : Number(profile?.balance ?? 0);

  return (
    <main className="shell">
      <nav className="nav">
        <Link className="brand" href="/">KAZAMA<span> AI</span></Link>
        <span className="muted">{claimsData.claims.email ?? ""}</span>
      </nav>
      <section className="hero" style={{ paddingTop: 54 }}>
        <div className="eyebrow">WORKSPACE</div>
        <h1 style={{ fontSize: 52 }}>Studio kamu.</h1>
        <p className="lead">Selamat datang{profile?.display_name ? ", " + profile.display_name : ""}. Fondasi studio baru sedang disiapkan.</p>
      </section>
      <section className="panel">
        <h2>Saldo akun</h2>
        {balance === null ? <p className="muted">Saldo belum dapat dimuat. Silakan muat ulang beberapa saat lagi.</p> : <p style={{ fontSize: 32, fontWeight: 700 }}>{rupiah(balance)}</p>}
        <p className="muted">Fitur generator akan dibuka setelah seluruh alur biaya dan pengembalian diuji.</p>
      </section>
    </main>
  );
}
