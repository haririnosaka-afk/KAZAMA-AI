"use client";
import { formatRupiah, formatDate, useCustomerOverview } from "../customer-data";
export default function BalanceHistoryPage() {
  const { data, loading, error } = useCustomerOverview();
  return <main className="shell customer-page">
    <section className="customer-page-heading"><div className="eyebrow">SALDO</div><h1>Riwayat Saldo</h1><p className="notice">Saldo saat ini: {data ? formatRupiah(data.profile.balance) : "Memuat..."}</p></section>
    {loading && <p className="notice">Memuat transaksi...</p>}{error && <p className="notice" role="alert">{error}</p>}
    {data && <section className="panel">{data.ledger.length === 0 ? <p className="notice">Belum ada transaksi saldo.</p> : data.ledger.map((item,index) => <article className="customer-list-row" key={item.created_at+"-"+index}>
      <div><strong>{item.note || item.entry_type || "Transaksi saldo"}</strong><p className="notice">{formatDate(item.created_at)}</p></div>
      <strong className={Number(item.amount_idr) >= 0 ? "amount-positive" : "amount-negative"}>{Number(item.amount_idr) > 0 ? "+" : Number(item.amount_idr) < 0 ? "−" : ""}{formatRupiah(Math.abs(Number(item.amount_idr || 0)))}</strong>
    </article>)}</section>}
  </main>;
}