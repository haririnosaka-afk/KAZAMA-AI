"use client";
import { formatRupiah, formatDate, useCustomerOverview } from "../customer-data";
export default function CustomerAccountPage() {
  const { data, loading, error } = useCustomerOverview();
  return <main className="shell customer-page">
    <section className="customer-page-heading"><div className="eyebrow">PROFIL</div><h1>Akun Saya</h1><p className="notice">Informasi akun pelanggan KAZAMA AI.</p></section>
    {loading && <p className="notice">Memuat informasi akun...</p>}{error && <p className="notice" role="alert">{error}</p>}
    {data && <section className="panel account-details">
      <div><span className="notice">Email</span><strong>{data.profile.email || "Tidak tersedia"}</strong></div>
      <div><span className="notice">ID Akun</span><strong>{data.profile.id}</strong></div>
      <div><span className="notice">Saldo tersedia</span><strong>{formatRupiah(data.profile.balance)}</strong></div>
      <div><span className="notice">Bergabung sejak</span><strong>{formatDate(data.profile.created_at)}</strong></div>
    </section>}
  </main>;
}