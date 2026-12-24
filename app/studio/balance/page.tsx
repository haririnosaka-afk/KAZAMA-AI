"use client";
import { useState } from "react";
import { formatRupiah, formatDate, useCustomerOverview } from "../customer-data";

const packages = [
  { name: "STARTER", credit: 10000, amount: 10570 },
  { name: "PRO", credit: 25000, amount: 25760 },
  { name: "PLUS", credit: 50000, amount: 50370 },
  { name: "CREATOR", credit: 100000, amount: 100250 },
  { name: "STUDIO", credit: 200000, amount: 200200 },
  { name: "BUSINESS", credit: 500000, amount: 500150 },
  { name: "ULTIMATE", credit: 1000000, amount: 1000100 },
];
const whatsapp = "https://wa.me/6287790211303?text=" + encodeURIComponent("Halo Admin KAZAMA AI, saya ingin bertanya tentang pembayaran top up saldo.");
const telegram = "https://t.me/Renovt";

type PaymentOrder = { package:string; creditAmount:number; amount:number; transactionId:string; qrString:string; expiresAt:string };
export default function BalanceHistoryPage() {
  const { data, loading, error } = useCustomerOverview();
  const [order,setOrder] = useState<PaymentOrder|null>(null);
  const [busy,setBusy] = useState(false);
  const [paymentStatus,setPaymentStatus] = useState("");
  const [paymentError,setPaymentError] = useState("");

  async function createOrder(index:number) {
    setBusy(true); setPaymentError(""); setPaymentStatus("");
    try {
      const response=await fetch("/api/casaku",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"create",packageIndex:index}),cache:"no-store"});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||!result.ok||!result.order)throw new Error(result.error||"QRIS belum dapat dibuat. Silakan coba kembali.");
      setOrder(result.order); setPaymentStatus("Menunggu pembayaran");
    } catch(e) { setPaymentError(e instanceof Error?e.message:"Pembayaran belum dapat diproses."); }
    finally { setBusy(false); }
  }

  async function checkStatus() {
    if(!order)return;
    setBusy(true);setPaymentError("");
    try {
      const response=await fetch("/api/casaku",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"status",transactionId:order.transactionId}),cache:"no-store"});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||!result.ok)throw new Error(result.error||"Status pembayaran belum dapat diperiksa.");
      const status=String(result.status||"pending").toLowerCase();
      setPaymentStatus(status==="paid"?"Pembayaran berhasil — saldo sudah masuk":status==="expired"?"QRIS kedaluwarsa":status==="cancel"?"Pembayaran dibatalkan":"Menunggu pembayaran");
      if(status==="paid")window.location.reload();
    } catch(e) { setPaymentError(e instanceof Error?e.message:"Status pembayaran belum dapat diperiksa."); }
    finally { setBusy(false); }
  }

  return <main className="shell customer-page topup-page">
    <section className="customer-page-heading">
      <div className="eyebrow">SALDO KAZAMA AI</div>
      <h1>Top Up Saldo</h1>
      <p className="notice">Pilih nominal saldo, lalu bayar melalui QRIS. Saldo masuk otomatis setelah pembayaran terverifikasi.</p>
    </section>

    <section className="topup-balance-card">
      <div><span className="topup-label">SALDO SAAT INI</span><strong>{loading ? "Memuat..." : data ? formatRupiah(data.profile.balance) : "—"}</strong></div>
      <span className="topup-balance-icon">▣</span>
    </section>

    <section className="topup-payment-panel">
      <div className="topup-panel-heading"><span className="topup-step">01</span><div><h2>Pilih Paket Saldo</h2><p>Nominal pembayaran sudah termasuk kode pembeda sesuai daftar harga.</p></div></div>
      <div className="topup-package-grid">
        {packages.map((item,index)=><button type="button" className="topup-package" key={item.credit} onClick={()=>createOrder(index)} disabled={busy}>
          <span>{item.name}</span><strong>{formatRupiah(item.credit)}</strong><small>Bayar {formatRupiah(item.amount)}</small>
        </button>)}
      </div>
      {busy&&<p className="notice">Sedang memproses permintaan...</p>}
      {paymentError&&<p className="topup-error" role="alert">{paymentError}</p>}
      {order&&<div className="topup-order">
        <div className="topup-order-heading"><div><span className="eyebrow">TRANSAKSI QRIS</span><h3>{order.package}</h3></div><span className="topup-pending">MENUNGGU</span></div>
        <div className="topup-qr"><img src={"/api/casaku/qr?data="+encodeURIComponent(order.qrString)} alt="QRIS pembayaran KAZAMA AI"/></div>
        <div className="topup-order-amount"><span>Total pembayaran</span><strong>{formatRupiah(order.amount)}</strong></div>
        <div className="topup-order-amount"><span>Saldo yang diterima</span><strong>{formatRupiah(order.creditAmount)}</strong></div>
        <p className="topup-transaction-id">ID transaksi: {order.transactionId}</p>
        <p className="notice">Batas pembayaran: {formatDate(order.expiresAt)}</p>
        <p className="notice">{paymentStatus||"Selesaikan pembayaran dengan memindai QRIS di atas."}</p>
        <button type="button" className="topup-check-button" onClick={checkStatus} disabled={busy}>Periksa Status Pembayaran</button>
      </div>}
      <p className="topup-note">Pastikan nominal pada aplikasi pembayaran sama persis dengan total yang ditampilkan. Jangan membayar setelah QRIS kedaluwarsa. Jika pembayaran mengalami kendala, hubungi admin.</p>
    </section>

    <section className="topup-payment-panel">
      <div className="topup-panel-heading"><span className="topup-step">02</span><div><h2>Pembayaran Manual</h2><p>Jika QRIS otomatis mengalami kendala, hubungi admin melalui kontak resmi.</p></div></div>
      <div className="topup-contact-actions">
        <a className="topup-contact-button whatsapp" href={whatsapp} target="_blank" rel="noreferrer"><span>☏</span><span><strong>WhatsApp Admin</strong><small>087790211303</small></span><b>↗</b></a>
        <a className="topup-contact-button telegram" href={telegram} target="_blank" rel="noreferrer"><span>➤</span><span><strong>Telegram Admin</strong><small>@Renovt</small></span><b>↗</b></a>
      </div>
    </section>

    <section className="topup-history-panel">
      <div className="topup-history-heading"><div><div className="eyebrow">AKTIVITAS AKUN</div><h2>Riwayat Saldo</h2></div><span>▤</span></div>
      {loading && <p className="notice">Memuat transaksi...</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      {data && (data.ledger.length === 0 ? <p className="notice">Belum ada transaksi saldo.</p> : data.ledger.map((item,index) => <article className="customer-list-row" key={item.created_at+"-"+index}>
        <div><strong>{item.note || item.entry_type || "Transaksi saldo"}</strong><p className="notice">{formatDate(item.created_at)}</p></div>
        <strong className={Number(item.amount_idr) >= 0 ? "amount-positive" : "amount-negative"}>{Number(item.amount_idr) > 0 ? "+" : Number(item.amount_idr) < 0 ? "−" : ""}{formatRupiah(Math.abs(Number(item.amount_idr || 0)))}</strong>
      </article>))}
    </section>
  </main>;
}
