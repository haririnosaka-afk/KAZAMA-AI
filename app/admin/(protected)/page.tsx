"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type User = { id: string; email: string; display_name: string; balance: number; created_at: string; account_type: string; label: string; detail: string; is_admin: boolean };
type Activity = { id: string; account_label: string; model: string; status: string; source: string; created_at: string; duration_seconds: number; customer_price_idr: number; charged_amount_idr: number; refunded_amount_idr: number; refund_status: string; error_message?: string | null; result_url?: string | null };
type CustomerMedia = { kind: string; name: string; available: boolean; url: string | null };
type CustomerActivity = { id: string; model: string; status: string; source: string; prompt: string; created_at: string; duration_seconds: number; result_url: string | null; media: CustomerMedia[] };
type Ticket = { id: string; user_id: string; email: string; subject: string; message: string; category: string; status: string; admin_reply?: string | null; created_at: string };

const money = (value: number) => "Rp" + Number(value || 0).toLocaleString("id-ID");
const date = (value: string) => value ? new Date(value).toLocaleString("id-ID") : "—";

async function api(url: string, body?: Record<string, unknown>) {
  const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" } : { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || "Permintaan belum berhasil.");
  return data;
}

export default function AdminDashboardPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [customerActivities, setCustomerActivities] = useState<CustomerActivity[]>([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerError, setCustomerError] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState("10000");
  const [topupSource, setTopupSource] = useState("website");
  const [reason, setReason] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [ticketStates, setTicketStates] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [smlBusy, setSmlBusy] = useState(false);
  const [smlResult, setSmlResult] = useState<any>(null);
  const [smlError, setSmlError] = useState("");

  async function checkSmlAccess() {
    setSmlBusy(true); setSmlError(""); setSmlResult(null);
    try {
      const result = await api("/api/admin/sml-diagnostics");
      setSmlResult(result);
    } catch (e) {
      setSmlError(e instanceof Error ? e.message : "Pemeriksaan belum berhasil.");
    } finally { setSmlBusy(false); }
  }

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [u, a, t] = await Promise.all([api("/api/admin?action=users"), api("/api/admin?action=activity"), api("/api/admin?action=tickets")]);
      setUsers(u.users || []); setActivities(a.activities || []); setTickets(t.tickets || []);
      setReplies(Object.fromEntries((t.tickets || []).map((x: Ticket) => [x.id, x.admin_reply || ""])));
      setTicketStates(Object.fromEntries((t.tickets || []).map((x: Ticket) => [x.id, x.status || "open"])));
    } catch (e) { setError(e instanceof Error ? e.message : "Data admin belum dapat dimuat."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function loadCustomerActivity(userId: string) {
    setCustomerLoading(true);
    setCustomerError("");
    setCustomerActivities([]);
    try {
      const result = await api("/api/admin?action=customer-activity&user_id=" + encodeURIComponent(userId));
      setCustomerActivities(result.activities || []);
    } catch (e) {
      setCustomerError(e instanceof Error ? e.message : "Riwayat pelanggan belum dapat dimuat.");
    } finally {
      setCustomerLoading(false);
    }
  }

  const selectedUser = users.find(u => u.id === selected);
  useEffect(() => { if (selectedUser) setTopupSource(selectedUser.account_type === "Telegram" ? "telegram" : "website"); }, [selectedUser?.id, selectedUser?.account_type]);
  const filteredUsers = useMemo(() => users.filter(u => [u.label, u.email, u.detail].join(" ").toLowerCase().includes(query.toLowerCase())), [users, query]);
  const totals = useMemo(() => ({ customers: users.length, balance: users.reduce((sum, u) => sum + Number(u.balance || 0), 0), jobs: activities.length, openTickets: tickets.filter(t => t.status !== "resolved").length }), [users, activities, tickets]);

  async function adjust(kind: "credit" | "deduct") {
    if (!selectedUser) { setError("Pilih pelanggan terlebih dahulu."); return; }
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < 1000) { setError("Nominal minimal Rp1.000."); return; }
    if (kind === "deduct" && reason.trim().length < 5) { setError("Alasan koreksi minimal 5 karakter."); return; }
    const after = selectedUser.balance + (kind === "credit" ? value : -value);
    if (kind === "deduct" && after < 0) { setError("Saldo pelanggan tidak cukup."); return; }
    const confirmation = window.confirm((kind === "credit" ? "Tambah saldo" : "Kurangi saldo") + " " + money(value) + " untuk " + selectedUser.label + "?");
    if (!confirmation) return;
    setBusy(kind); setError(""); setNotice("");
    try {
      const result = await api("/api/admin", { action: kind, user_id: selected, amount_idr: value, reason: reason.trim(), source: kind === "credit" ? topupSource : undefined });
      setNotice("Berhasil. Saldo terbaru " + money(result.balance) + ".");
      setReason(""); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Penyesuaian saldo gagal."); }
    finally { setBusy(""); }
  }

  async function sendNotification() {
    if (!title.trim() || !message.trim()) return;
    setBusy("notify"); setError(""); setNotice("");
    try {
      const result = await api("/api/admin", { action: "notify", user_id: selected, title: title.trim(), message: message.trim() });
      setNotice("Notifikasi terkirim ke " + result.sent + " akun.");
      setTitle(""); setMessage("");
    } catch (e) { setError(e instanceof Error ? e.message : "Notifikasi gagal dikirim."); }
    finally { setBusy(""); }
  }

  async function saveTicket(ticket: Ticket) {
    setBusy(ticket.id); setError(""); setNotice("");
    try {
      await api("/api/admin", { action: "reply-ticket", id: ticket.id, status: ticketStates[ticket.id] || ticket.status, admin_reply: replies[ticket.id] || "" });
      setNotice("Laporan " + ticket.subject + " berhasil diperbarui.");
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Laporan gagal diperbarui."); }
    finally { setBusy(""); }
  }

  return <div className="admin-dashboard-page">
    <div className="eyebrow">AREA ADMIN · KAZAMA AI</div>
    <h1 style={{ fontSize: "clamp(34px,6vw,52px)", margin: "12px 0" }}>Dashboard Admin</h1>
    <p className="notice">Kelola pelanggan, penyesuaian saldo, aktivitas generasi, dan laporan bantuan.</p>
    <section className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Pemeriksaan Akses SML</h2>
      <p className="notice">Periksa koneksi dan izin model tanpa membuat video atau menggunakan saldo.</p>
      <button className="button" type="button" onClick={() => void checkSmlAccess()} disabled={smlBusy}>
        {smlBusy ? "Memeriksa..." : "Periksa Akses SML"}
      </button>
      {smlError && <p className="notice" role="alert">{smlError}</p>}
      {smlResult && <div style={{ marginTop: 14, display: "grid", gap: 8 }}>
        <p className="notice" role="status">Kunci akses: {smlResult.api_key_configured ? "Tersedia" : "Belum tersedia"} · Pemeriksaan: {smlResult.ok ? "Berhasil" : "Perlu diperiksa"}</p>
        <p className="notice">Daftar model: {smlResult.endpoints?.types?.ok ? "Terhubung" : "Gagal"} (HTTP {smlResult.endpoints?.types?.http_status || "—"}) · Harga: {smlResult.endpoints?.prices?.ok ? "Terhubung" : "Gagal"} (HTTP {smlResult.endpoints?.prices?.http_status || "—"})</p>
        {smlResult.models?.map((model: { id: string; label: string; allowed: boolean | null }) => <p className="notice" key={model.id}>{model.label}: {model.allowed === true ? "Diizinkan menurut daftar model" : model.allowed === false ? "Tidak tercantum pada daftar model" : "Belum dapat dipastikan"}</p>)}
        <p className="notice">Pemeriksaan hanya membaca daftar model dan harga. Tidak membuat video, mengubah saldo, atau mengubah database.</p>
      </div>}
    </section>
    <section className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Pengaturan Model</h2>
      <p className="notice">Atur model yang ditampilkan pada generator website dan Telegram.</p>
      <a className="button" href="/admin/models" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}>Buka Pengaturan Model →</a>
    </section>
    <div id="ringkasan" className="grid admin-metrics" style={{ margin: "24px 0" }}>
      <article className="panel"><div className="eyebrow">PELANGGAN</div><h2>{totals.customers.toLocaleString("id-ID")}</h2></article>
      <article className="panel"><div className="eyebrow">TOTAL SALDO</div><h2>{money(totals.balance)}</h2></article>
      <article className="panel"><div className="eyebrow">AKTIVITAS TERCATAT</div><h2>{totals.jobs.toLocaleString("id-ID")}</h2></article>
      <article className="panel"><div className="eyebrow">LAPORAN AKTIF</div><h2>{totals.openTickets.toLocaleString("id-ID")}</h2></article>
    </div>
    {loading && <p className="notice">Memuat data admin...</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <section id="pelanggan" className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Daftar pelanggan</h2>
      <label className="form">Cari pelanggan<input value={query} onChange={e => setQuery(e.target.value)} placeholder="Nama, email, atau akun Telegram"/></label>
      <div style={{ display: "grid", gap: 8, maxHeight: 420, overflow: "auto" }}>
        {filteredUsers.map(user => <button key={user.id} type="button" className="button secondary" onClick={() => { setSelected(user.id); void loadCustomerActivity(user.id); }} style={{ display: "flex", justifyContent: "space-between", textAlign: "left", borderColor: selected === user.id ? "currentColor" : undefined }}>
          <span><strong>{user.label}</strong><br/><small>{user.account_type} · {user.detail} · {date(user.created_at)}</small></span><strong>{money(user.balance)}</strong>
        </button>)}
        {!loading && filteredUsers.length === 0 && <p className="notice">Pelanggan tidak ditemukan.</p>}
      </div>
      {selectedUser && {selectedUser && <p className="notice">Dipilih: {selectedUser.label} · saldo {money(selectedUser.balance)}</p>}
    </section>
    {selectedUser && <section className="panel admin-section" style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div><h2>Riwayat input pelanggan</h2><p className="notice">Bahan yang diunggah, prompt asli, dan hasil generate milik {selectedUser.label}.</p></div>
        <button className="button secondary" type="button" disabled={customerLoading} onClick={() => void loadCustomerActivity(selectedUser.id)}>{customerLoading ? "Memuat..." : "Muat ulang riwayat"}</button>
      </div>
      {customerError && <p className="notice" role="alert">{customerError}</p>}
      {customerLoading && <p className="notice">Memuat riwayat input pelanggan...</p>}
      {!customerLoading && !customerError && customerActivities.map(job => <article key={job.id} style={{ borderTop: "1px solid var(--border)", padding: "16px 0", display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <strong>{job.model} · {String(job.status).toUpperCase()}</strong>
          <small>{date(job.created_at)} · {job.source === "telegram" ? "Telegram" : "Website"}</small>
        </div>
        <div><strong>Bahan yang dimasukkan</strong>
          {job.media.length ? <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginTop: 8 }}>
            {job.media.map((file, index) => <div key={job.id + "-" + file.kind + "-" + index} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 8, minWidth: 0 }}>
              <strong style={{ textTransform: "capitalize" }}>{file.kind} referensi</strong>
              {file.available && file.url ? <>
                {file.kind === "foto" ? <a href={file.url} target="_blank" rel="noreferrer"><img src={file.url} alt="Foto referensi pelanggan" style={{ width: "100%", maxHeight: 220, objectFit: "contain", borderRadius: 8, marginTop: 8 }} /></a>
                  : file.kind === "video" ? <video src={file.url} controls playsInline preload="metadata" style={{ width: "100%", maxHeight: 220, borderRadius: 8, marginTop: 8 }} />
                  : <audio src={file.url} controls preload="metadata" style={{ width: "100%", marginTop: 12 }} />}
                <small style={{ display: "block", overflowWrap: "anywhere", marginTop: 6 }}>{file.name}</small>
              </> : <p className="notice">File sudah kedaluwarsa atau telah dibersihkan. Jenis referensi tetap tercatat.</p>}
            </div>)}
          </div> : <p className="notice">Tidak menggunakan foto, video, atau audio referensi.</p>}
        </div>
        <div><strong>Prompt asli pelanggan</strong><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--surface, rgba(127,127,127,.08))", border: "1px solid var(--border)", borderRadius: 10, padding: 12, marginTop: 6 }}>{job.prompt || "Tidak ada prompt yang tercatat."}</div></div>
        {job.duration_seconds > 0 && <p className="notice">Durasi: {job.duration_seconds} detik</p>}
        {job.result_url && <div><strong>Video hasil</strong><video src={job.result_url} controls playsInline preload="metadata" style={{ display: "block", width: "100%", maxWidth: 720, borderRadius: 12, marginTop: 8 }} /></div>}
      </article>)}
      {!customerLoading && !customerError && customerActivities.length === 0 && <p className="notice">Belum ada riwayat generate untuk pelanggan ini.</p>}
    </section>}
    <div id="saldo"}
    </section>
    <div id="saldo" className="grid admin-section" style={{ marginBottom: 20 }}>
      <section className="panel">
        <h2>Tambah saldo</h2>
        <label className="form">Nominal Rupiah<input type="number" min="1000" step="1000" value={amount} onChange={e => setAmount(e.target.value)}/></label>
        <label className="form">Sumber top-up untuk komisi referral<select value={topupSource} onChange={e => setTopupSource(e.target.value)}><option value="website">Website</option><option value="telegram">Telegram</option></select></label>
        <button className="button" disabled={!selected || !!busy} onClick={() => void adjust("credit")}>{busy === "credit" ? "Memproses..." : "Tambah saldo setelah pembayaran"}</button>
        <p className="notice">Pastikan pembayaran pelanggan sudah diterima. Jika pelanggan memiliki referral pada sumber yang dipilih, komisi 10% akan dicatat otomatis.</p>
      </section>
      <section className="panel">
        <h2>Koreksi saldo</h2>
        <label className="form">Nominal Rupiah<input type="number" min="1000" step="1000" value={amount} onChange={e => setAmount(e.target.value)}/></label>
        <label className="form">Alasan koreksi<input value={reason} maxLength={160} onChange={e => setReason(e.target.value)} placeholder="Alasan penyesuaian saldo"/></label>
        <button className="button secondary" disabled={!selected || !!busy || reason.trim().length < 5} onClick={() => void adjust("deduct")}>{busy === "deduct" ? "Memproses..." : "Periksa & kurangi saldo"}</button>
        <p className="notice">Saldo tidak dapat dikurangi hingga minus. Penyesuaian dicatat melalui transaksi yang sudah tersedia.</p>
      </section>
    </div>
    <section id="notifikasi" className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Kirim notifikasi pelanggan</h2>
      <p className="notice">{selectedUser ? "Penerima: " + selectedUser.label : "Belum memilih pelanggan: pesan akan dikirim ke semua pelanggan."}</p>
      <label className="form">Judul<input value={title} maxLength={100} onChange={e => setTitle(e.target.value)} placeholder="Judul notifikasi"/></label>
      <label className="form">Pesan<textarea value={message} maxLength={2000} onChange={e => setMessage(e.target.value)} placeholder="Tulis pesan untuk pelanggan"/></label>
      <button className="button" disabled={!title.trim() || !message.trim() || !!busy} onClick={() => void sendNotification()}>{busy === "notify" ? "Mengirim..." : "Kirim notifikasi"}</button>
    </section>
    <section id="aktivitas" className="panel admin-section" style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><h2>Aktivitas generasi</h2><button className="button secondary" onClick={() => void refresh()}>Muat ulang</button></div>
      <div style={{ display: "grid", gap: 12 }}>
        {activities.map(item => <article key={item.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
          <strong>{item.model || "Model video"} · {item.status}</strong>
          <p className="notice">{item.account_label} · {item.source === "telegram" ? "Telegram" : "Website"} · {date(item.created_at)}</p>
          <p className="notice">Biaya {money(item.customer_price_idr)} · Terpotong {money(item.charged_amount_idr)} · Refund {money(item.refunded_amount_idr)} ({item.refund_status})</p>
          {item.duration_seconds > 0 && <p className="notice">Durasi: {item.duration_seconds} detik</p>}
          {item.error_message && <p className="notice" role="alert">{item.error_message}</p>}
          {item.result_url && <div><video src={item.result_url} controls playsInline preload="metadata" style={{ width: "100%", maxWidth: 720, borderRadius: 12 }} /><p className="notice">Hasil video diputar di panel KAZAMA AI.</p></div>}
        </article>)}
        {!loading && activities.length === 0 && <p className="notice">Belum ada aktivitas generasi.</p>}
      </div>
    </section>
    <section id="bantuan" className="panel admin-section">
      <h2>Laporan bantuan pelanggan</h2>
      <div style={{ display: "grid", gap: 18 }}>
        {tickets.map(ticket => <article key={ticket.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
          <strong>{ticket.subject}</strong>
          <p className="notice">{ticket.email} · {ticket.category} · {date(ticket.created_at)}</p>
          <p style={{ whiteSpace: "pre-wrap" }}>{ticket.message}</p>
          <label className="form">Status<select value={ticketStates[ticket.id] || ticket.status} onChange={e => setTicketStates(s => ({ ...s, [ticket.id]: e.target.value }))}><option value="open">Terbuka</option><option value="in_progress">Diproses</option><option value="resolved">Selesai</option></select></label>
          <label className="form">Balasan admin<textarea value={replies[ticket.id] || ""} maxLength={3000} onChange={e => setReplies(s => ({ ...s, [ticket.id]: e.target.value }))}/></label>
          <button className="button secondary" disabled={!!busy} onClick={() => void saveTicket(ticket)}>{busy === ticket.id ? "Menyimpan..." : "Simpan balasan & status"}</button>
        </article>)}
        {!loading && tickets.length === 0 && <p className="notice">Belum ada laporan pelanggan.</p>}
      </div>
    </section>
  </div>;
}
