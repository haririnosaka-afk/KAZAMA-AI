"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

function rupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
}

type Payment = { transaction_id: string; amount_idr: number; credit_amount_idr: number; qr_string: string; expires_at: string; status?: string; credited?: boolean };

export default function TopupPage() {
  const [amount, setAmount] = useState("10000");
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState("pending");

  useEffect(() => {
    if (!payment || paymentStatus !== "pending") return;
    let active = true;
    const check = async () => {
      try {
        const response = await fetch("/api/payments/casaku/" + encodeURIComponent(payment.transaction_id), { cache: "no-store" });
        const data = await response.json();
        if (!active || !response.ok || !data.ok) return;
        setPaymentStatus(data.status);
        if (data.status === "paid" && data.credited) setError("");
      } catch { /* A temporary status-check failure must not interrupt the payment. */ }
    };
    void check();
    const timer = window.setInterval(check, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [payment?.transaction_id, paymentStatus]);

  async function createPayment() {
    setLoading(true); setError(""); setPayment(null); setPaymentStatus("pending");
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
        <img alt="QRIS pembayaran KAZAMA AI" width="300" height="300" src={`https://larabert-qrgen.hf.space/v1/create-qr-code?size=300x300&style=2&color=111111&data=${encodeURIComponent(payment.qr_string)}`} style={{ display: "block", maxWidth: "100%", height: "auto", background: "#fff", borderRadius: 12, padding: 12 }} />
        <details style={{ marginTop: 12 }}><summary>Lihat kode pembayaran</summary><p style={{ overflowWrap: "anywhere" }}>{payment.qr_string}</p></details>
        <p className="muted">QRIS berlaku sampai {new Date(payment.expires_at).toLocaleString("id-ID")}.</p>
        {paymentStatus === "pending" ? <p role="status">Menunggu pembayaran… Status diperiksa otomatis.</p> : null}
        {paymentStatus === "paid" ? <p role="status"><strong>Pembayaran berhasil.</strong> Saldo sudah ditambahkan. <Link href="/studio">Kembali ke Studio</Link></p> : null}
        {paymentStatus === "expired" || paymentStatus === "cancel" ? <p role="status">QRIS sudah tidak berlaku. Silakan buat transaksi baru.</p> : null}
      </div> : null}
    </section>
  </main>;
}
