"use client";

import { useState } from "react";
import Link from "next/link";

function rupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
}

export default function TopupPage() {
  const [amount, setAmount] = useState("10000");
  const [payment, setPayment] = useState<{ transaction_id: string; amount_idr: number; credit_amount_idr: number; qr_string: string; expires_at: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function createPayment() {
    setLoading(true); setError(""); setPayment(null);
    try {
      const response = await fetch("/api/payments/casaku", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: Number(amount) })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "QRIS belum dapat dibuat.");
      setPayment(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Terjadi kesalahan. Silakan coba lagi.");
    } finally { setLoading(false); }
  }

  return <main className="shell">
    <nav className="nav"><Link className="brand" href="/">KAZAMA<span> AI</span></Link><Link className="pill" href="/studio">Kembali ke Studio</Link></nav>
    <section className="hero"><div className="eyebrow">ISI SALDO</div><h1>Tambah saldo akun.</h1><p className="lead">Buat QRIS, lalu bayar sesuai nominal yang ditampilkan. Saldo masuk otomatis setelah pembayaran terverifikasi.</p></section>
    <section className="panel" style={{ maxWidth: 560 }}>
      <label htmlFor="amount">Nominal isi saldo (Rp)</label>
      <input id="amount" type="number" min="10000" max="1000000" step="1000" value={amount} onChange={e => setAmount(e.target.value)} />
      <p className="muted">Minimal Rp10.000 · Maksimal Rp1.000.000</p>
      <button className="primary" type="button" onClick={createPayment} disabled={loading}>{loading ? "Membuat QRIS..." : "Buat QRIS"}</button>
      {error ? <p role="alert">{error}</p> : null}
      {payment ? <div style={{ marginTop: 24 }}>
        <h2>QRIS pembayaran</h2><p>Total pembayaran: <strong>{rupiah(payment.amount_idr)}</strong></p>
        <p>Saldo yang akan ditambahkan: <strong>{rupiah(payment.credit_amount_idr)}</strong></p>
        <p className="muted">ID transaksi: {payment.transaction_id}</p>
        <div style={{ overflowWrap: "anywhere", padding: 16, background: "#fff", color: "#111", borderRadius: 12 }}>{payment.qr_string}</div>
        <p className="muted">QRIS berlaku sampai {new Date(payment.expires_at).toLocaleString("id-ID")}.</p>
      </div> : null}
    </section>
  </main>;
}
