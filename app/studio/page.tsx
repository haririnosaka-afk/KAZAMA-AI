import Link from "next/link";
import { KAZAMA_MODELS, formatRupiah } from "@/lib/kazama-models";

export default function StudioPage() {
  return (
    <main className="shell">
      <header className="topbar"><Link className="brand" href="/">KAZAMA AI</Link><Link className="nav" href="/login">Masuk</Link></header>
      <section className="hero">
        <div className="eyebrow">KAZAMA workspace</div>
        <h1>Studio Video</h1>
        <p>Katalog model yang ditetapkan untuk web dan bot Telegram KAZAMA AI.</p>
        <div className="grid">
          {KAZAMA_MODELS.map((model) => (
            <article className="panel" key={model.id}>
              <h2>{model.name}</h2>
              <p><strong>{formatRupiah(model.salePrice)}</strong></p>
              <p>{model.input}</p>
              {model.notes && <p className="notice">{model.notes}</p>}
            </article>
          ))}
        </div>
        <p className="notice">Daftar ini adalah konfigurasi katalog. Fitur generate dan pemotongan saldo baru diaktifkan setelah integrasi akun, ledger, dan API server diverifikasi.</p>
      </section>
    </main>
  );
}
