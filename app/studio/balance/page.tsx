"use client";
import { formatRupiah, formatDate, useCustomerOverview } from "../customer-data";

const message = encodeURIComponent("Halo Admin KAZAMA AI, saya ingin top up saldo melalui QRIS. Mohon kirimkan QRIS dan panduan pembayarannya.\n\nEmail akun: ");
const whatsapp = "https://wa.me/6287790211303?text=" + message;
const telegram = "https://t.me/Renovt";

export default function BalanceHistoryPage() {
  const { data, loading, error } = useCustomerOverview();
  return <main className="shell customer-page topup-page">
    <section className="customer-page-heading">
      <div className="eyebrow">SALDO KAZAMA AI</div>
      <h1>Top Up Saldo</h1>
      <p className="notice">Isi saldo melalui pembayaran QRIS dengan konfirmasi manual kepada admin.</p>
    </section>

    <section className="topup-balance-card">
      <div><span className="topup-label">SALDO SAAT INI</span><strong>{loading ? "Memuat..." : data ? formatRupiah(data.profile.balance) : "—"}</strong></div>
      <span className="topup-balance-icon">▣</span>
    </section>

    <section className="topup-payment-panel">
      <div className="topup-panel-heading"><span className="topup-step">01</span><div><h2>Pembayaran QRIS</h2><p>Hubungi admin untuk mendapatkan kode QRIS resmi sebelum membayar.</p></div></div>
      <div className="topup-steps">
        <div><b>1</b><span>Hubungi admin melalui WhatsApp atau Telegram.</span></div>
        <div><b>2</b><span>Minta nominal top up dan kode QRIS resmi dari admin.</span></div>
        <div><b>3</b><span>Scan QRIS, selesaikan pembayaran, lalu kirim bukti transfer.</span></div>
        <div><b>4</b><span>Tunggu admin memverifikasi pembayaran dan menambahkan saldo ke akun.</span></div>
      </div>
      <div className="topup-contact-actions">
        <a className="topup-contact-button whatsapp" href={whatsapp} target="_blank" rel="noreferrer"><span>☏</span><span><strong>WhatsApp Admin</strong><small>087790211303</small></span><b>↗</b></a>
        <a className="topup-contact-button telegram" href={telegram} target="_blank" rel="noreferrer"><span>➤</span><span><strong>Telegram Admin</strong><small>@Renovt</small></span><b>↗</b></a>
      </div>
      <p className="topup-note">Penting: gunakan QRIS yang dikirim langsung oleh admin. Saldo akan masuk setelah pembayaran diverifikasi secara manual. Jangan mengirim pembayaran ke QRIS yang tidak terkonfirmasi.</p>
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
