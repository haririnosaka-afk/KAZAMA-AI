"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type User = { id: string; email: string; display_name: string; balance: number; created_at: string; account_type: string; label: string; detail: string; is_admin: boolean };
type Activity = { id: string; account_label: string; model: string; status: string; source: string; created_at: string; duration_seconds: number; customer_price_idr: number; charged_amount_idr: number; refunded_amount_idr: number; refund_status: string; error_message?: string | null; result_url?: string | null };
type CustomerMedia = { kind: string; name: string; available: boolean; url: string | null };
type CustomerActivity = { id: string; model: string; status: string; source: string; prompt: string; created_at: string; duration_seconds: number; customer_price_idr: number; result_url: string | null; media: CustomerMedia[] };
type Ticket = { id: string; user_id: string; email: string; subject: string; message: string; category: string; status: string; admin_reply?: string | null; created_at: string };
type LedgerEntry = { id: string; user_id: string; account_label: string; email: string; amount_idr: number; entry_type: string; reference_id: string | null; note: string | null; created_at: string };
type AdminAudit = { id: string; admin_label: string; action: string; target_type: string; target_id: string | null; description: string | null; before_value: any; after_value: any; created_at: string };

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
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AdminAudit[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditError, setAuditError] = useState("");
  const [ledgerTotal, setLedgerTotal] = useState(0);
  const [ledgerPage, setLedgerPage] = useState(1);
  const ledgerPageSize = 50;
  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState("10000");
  const [topupSource, setTopupSource] = useState("website");
  const [topupRequest, setTopupRequest] = useState<{ signature: string; id: string } | null>(null);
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
  const [customerFilter, setCustomerFilter] = useState("all");
  const [customerPage, setCustomerPage] = useState(1);
  const [customerTotal, setCustomerTotal] = useState(0);
  const customerPageSize = 50;
  const [smlBusy, setSmlBusy] = useState(false);
  const [smlResult, setSmlResult] = useState<any>(null);
  const [smlError, setSmlError] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const recoveryJobId = "73c6b73d-4a03-4d9e-a38e-13c683f0d19d";

  async function recoverLegacyVideo() {
    if (!window.confirm("Periksa dan pulihkan hasil video lama ini? Tidak akan membuat generasi baru atau memotong saldo.")) return;
    setRecoveryBusy(true); setRecoveryMessage(""); setRecoveryError("");
    try {
      const result = await api("/api/admin/posbot/recover", { job_id: recoveryJobId });
      if (result.status === "succeeded" && result.stored_in_syln) {
        setRecoveryMessage("Video berhasil disimpan ke penyimpanan KAZAMA AI. Muat ulang aktivitas untuk memeriksa hasilnya.");
      } else if (result.status === "processing") {
        setRecoveryMessage("Proses lama masih berjalan. Belum ada video yang dapat dipulihkan.");
      } else if (result.status === "waiting_for_result_url") {
        setRecoveryMessage("Proses dinyatakan selesai, tetapi tautan hasil belum tersedia. Coba periksa lagi nanti.");
      } else {
        setRecoveryMessage("Pemeriksaan selesai dengan status: " + String(result.status || "belum diketahui") + ".");
      }
      await refresh();
    } catch (e) {
      setRecoveryError(e instanceof Error ? e.message : "Pemulihan video belum berhasil.");
    } finally {
      setRecoveryBusy(false);
    }
  }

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
      const params = new URLSearchParams({ action: "users", page: String(customerPage), page_size: String(customerPageSize), search: query.trim(), filter: customerFilter });
      const ledgerParams = new URLSearchParams({ action: "ledger", page: String(ledgerPage), page_size: String(ledgerPageSize) });
      const [u, a, t, l] = await Promise.all([api("/api/admin?" + params.toString()), api("/api/admin?action=activity"), api("/api/admin?action=tickets"), api("/api/admin?" + ledgerParams.toString())]);
      setUsers(u.users || []); setCustomerTotal(Number(u.total || 0)); setActivities(a.activities || []); setTickets(t.tickets || []);
      setLedger(l.transactions || []); setLedgerTotal(Number(l.total || 0));
      try {
        const auditParams = new URLSearchParams({ action: "admin-audit", page: String(auditPage), page_size: "50" });
        const audit = await api("/api/admin?" + auditParams.toString());
        setAuditEvents(audit.events || []); setAuditTotal(Number(audit.total || 0)); setAuditError("");
      } catch (auditFailure) {
        setAuditError("Riwayat aktivitas admin belum dapat dimuat. Pastikan migrasi audit sudah diterapkan.");
      }
      setReplies(Object.fromEntries((t.tickets || []).map((x: Ticket) => [x.id, x.admin_reply || ""])));
      setTicketStates(Object.fromEntries((t.tickets || []).map((x: Ticket) => [x.id, x.status || "open"])));
    } catch (e) { setError(e instanceof Error ? e.message : "Data admin belum dapat dimuat."); }
    finally { setLoading(false); }
  }, [customerPage, query, customerFilter, ledgerPage, auditPage]);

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
  const totals = useMemo(() => ({ customers: customerTotal, balance: users.reduce((sum, u) => sum + Number(u.balance || 0), 0), jobs: activities.length, openTickets: tickets.filter(t => t.status !== "resolved").length }), [customerTotal, users, activities, tickets]);
  const totalCustomerPages = Math.max(1, Math.ceil(customerTotal / customerPageSize));
  const totalLedgerPages = Math.max(1, Math.ceil(ledgerTotal / ledgerPageSize));
  const totalAuditPages = Math.max(1, Math.ceil(auditTotal / 50));

  async function adjust(kind: "credit" | "deduct") {
    if (!selectedUser) { setError("Pilih pelanggan terlebih dahulu."); return; }
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < 1000) { setError("Nominal minimal Rp1.000."); return; }
    if (kind === "deduct" && reason.trim().length < 5) { setError("Alasan koreksi minimal 5 karakter."); return; }
    const after = selectedUser.balance + (kind === "credit" ? value : -value);
    if (kind === "deduct" && after < 0) { setError("Saldo pelanggan tidak cukup."); return; }
    const confirmation = window.confirm((kind === "credit" ? "Tambah saldo" : "Kurangi saldo") + " " + money(value) + " untuk " + selectedUser.label + "?");
    if (!confirmation) return;
    const signature = kind + ":" + selected + ":" + value + ":" + topupSource + ":" + reason.trim();
    const requestId = topupRequest?.signature === signature ? topupRequest.id : crypto.randomUUID();
    setTopupRequest({ signature, id: requestId });
    setBusy(kind); setError(""); setNotice("");
    try {
      const result = await api("/api/admin", { action: kind, user_id: selected, amount_idr: value, reason: reason.trim(), source: kind === "credit" ? topupSource : undefined, reference_id: "admin-" + (kind === "credit" ? "topup-" : "adjust-") + requestId });
      setNotice("Berhasil. Saldo terbaru " + money(result.balance) + ".");
      setTopupRequest(null);
      setReason(""); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Penyesuaian saldo gagal."); }
    finally { setBusy(""); }
  }

  async function sendNotification() {
    if (!title.trim() || !message.trim()) return;
    if (!selected && !window.confirm("Kirim notifikasi ini ke SEMUA pelanggan? Tindakan ini tidak dapat dibatalkan.")) return;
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
      <h2>Pemeriksaan Akses Model</h2>
      <p className="notice">Periksa koneksi dan izin model tanpa membuat video atau menggunakan saldo.</p>
      <button className="button" type="button" onClick={() => void checkSmlAccess()} disabled={smlBusy}>
        {smlBusy ? "Memeriksa..." : "Periksa Akses Model"}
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
      <article className="panel"><div className="eyebrow">SALDO HALAMAN INI</div><h2>{money(totals.balance)}</h2></article>
      <article className="panel"><div className="eyebrow">AKTIVITAS TERCATAT</div><h2>{totals.jobs.toLocaleString("id-ID")}</h2></article>
      <article className="panel"><div className="eyebrow">LAPORAN AKTIF</div><h2>{totals.openTickets.toLocaleString("id-ID")}</h2></article>
    </div>
    {loading && <p className="notice">Memuat data admin...</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <section id="pelanggan" className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Daftar pelanggan</h2>
      <label className="form">Cari pelanggan<input value={query} onChange={e => { setQuery(e.target.value); setCustomerPage(1); setSelected(""); }} placeholder="Nama, email, ID, atau username Telegram"/></label>
      <label className="form">Filter pelanggan<select value={customerFilter} onChange={e => { setCustomerFilter(e.target.value); setCustomerPage(1); setSelected(""); }}><option value="all">Semua akun</option><option value="customers">Pelanggan biasa</option><option value="admins">Admin</option><option value="has_balance">Saldo di atas Rp0</option><option value="zero_balance">Saldo Rp0</option></select></label>
      <p className="notice">Menampilkan {customerTotal === 0 ? 0 : (customerPage - 1) * customerPageSize + 1}–{Math.min(customerPage * customerPageSize, customerTotal)} dari {customerTotal.toLocaleString("id-ID")} pelanggan · 50 akun per halaman.</p>
      <div style={{ display: "grid", gap: 8, maxHeight: 420, overflow: "auto" }}>
        {users.map(user => <button key={user.id} type="button" className="button secondary" onClick={() => { setSelected(user.id); void loadCustomerActivity(user.id); }} style={{ display: "flex", justifyContent: "space-between", textAlign: "left", borderColor: selected === user.id ? "currentColor" : undefined }}>
          <span><strong>{user.label}</strong><br/><small>{user.account_type} · {user.detail} · {date(user.created_at)}</small></span><strong>{money(user.balance)}</strong>
        </button>)}
        {!loading && users.length === 0 && <p className="notice">Pelanggan tidak ditemukan.</p>}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" className="button secondary" disabled={loading || customerPage <= 1} onClick={() => { setSelected(""); setCustomerPage(p => Math.max(1, p - 1)); }}>← Sebelumnya</button>
        <span className="notice">Halaman {customerPage} dari {totalCustomerPages}</span>
        <button type="button" className="button secondary" disabled={loading || customerPage >= totalCustomerPages} onClick={() => { setSelected(""); setCustomerPage(p => Math.min(totalCustomerPages, p + 1)); }}>Selanjutnya →</button>
      </div>
      {selectedUser && <p className="notice">Dipilih: {selectedUser.label} · saldo {money(selectedUser.balance)}</p>}
    </section>
    {selectedUser && <section className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Riwayat input pelanggan</h2>
      <p className="notice">Bahan yang diunggah dan prompt asli milik {selectedUser.label}.</p>
      <button className="button secondary" type="button" disabled={customerLoading} onClick={() => void loadCustomerActivity(selectedUser.id)}>{customerLoading ? "Memuat..." : "Muat ulang riwayat"}</button>
      {customerError ? <p className="notice" role="alert">{customerError}</p> : null}
      {customerLoading ? <p className="notice">Memuat riwayat...</p> : null}
      {!customerLoading && !customerError && customerActivities.length === 0 ? <p className="notice">Belum ada riwayat generate untuk pelanggan ini.</p> : null}
      {!customerLoading && !customerError ? customerActivities.map(job => (
        <article key={job.id} style={{ borderTop: "1px solid var(--border)", padding: "16px 0" }}>
          <strong>{job.model} · {String(job.status).toUpperCase()}</strong>
          <p className="notice">{date(job.created_at)} · {job.source === "telegram" ? "Telegram" : "Website"}</p>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", margin: "10px 0 14px", padding: "12px 14px", border: "1px solid var(--border)", borderRadius: 10 }}>
            <div><div className="eyebrow">HARGA GENERATE PELANGGAN</div><strong style={{ fontSize: 22, color: "var(--foreground)" }}>{money(job.customer_price_idr)}</strong></div>
            <span className="notice">Durasi: {Number(job.duration_seconds || 0)} detik</span>
          </div>
          <h3>Bahan yang dimasukkan</h3>
          {job.media.length === 0 ? <p className="notice">Tidak menggunakan foto, video, atau audio referensi.</p> : job.media.map((file, index) => (
            <div key={job.id + "-" + file.kind + "-" + index} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 10, margin: "8px 0" }}>
              <strong>{file.kind} referensi · {file.name}</strong>
              {!file.available || !file.url ? <p className="notice">File sudah kedaluwarsa atau telah dibersihkan.</p> : null}
              {file.available && file.url && file.kind === "foto" ? <a href={file.url} target="_blank" rel="noreferrer"><img src={file.url} alt="Foto referensi pelanggan" style={{ width: "100%", maxWidth: 320, maxHeight: 220, objectFit: "contain" }} /></a> : null}
              {file.available && file.url && file.kind === "video" ? <video src={file.url} controls playsInline preload="metadata" style={{ width: "100%", maxWidth: 420 }} /> : null}
              {file.available && file.url && file.kind === "audio" ? <audio src={file.url} controls preload="metadata" /> : null}
            </div>
          ))}
          <h3>Prompt asli pelanggan</h3>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", border: "1px solid var(--border)", borderRadius: 10, padding: 12 }}>{job.prompt || "Tidak ada prompt yang tercatat."}</div>
          {job.duration_seconds > 0 ? <p className="notice">Durasi: {job.duration_seconds} detik</p> : null}
          {job.result_url ? <div><h3>Video hasil</h3><video src={job.result_url} controls playsInline preload="metadata" style={{ display: "block", width: "100%", maxWidth: 720, borderRadius: 12 }} /></div> : null}
        </article>
      )) : null}
    </section>}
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
    <section id="transaksi-saldo" className="panel admin-section" style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <h2>Riwayat transaksi saldo</h2>
        <span className="notice">{ledgerTotal.toLocaleString("id-ID")} transaksi</span>
      </div>
      <p className="notice">Catatan perubahan saldo tersimpan di buku transaksi. Setiap halaman menampilkan 50 transaksi terbaru.</p>
      <div style={{ display: "grid", gap: 10 }}>
        {ledger.map(entry => <article key={entry.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <strong>{entry.account_label}</strong>
            <strong>{entry.amount_idr >= 0 ? "+" : "−"}{money(Math.abs(Number(entry.amount_idr || 0)))}</strong>
          </div>
          <p className="notice">{entry.email || entry.user_id} · {entry.entry_type} · {date(entry.created_at)}</p>
          {entry.note ? <p className="notice">{entry.note}</p> : null}
          {entry.reference_id ? <p className="notice">Referensi: {entry.reference_id}</p> : null}
        </article>)}
        {!loading && ledger.length === 0 ? <p className="notice">Belum ada transaksi saldo.</p> : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" className="button secondary" disabled={loading || ledgerPage <= 1} onClick={() => setLedgerPage(p => Math.max(1, p - 1))}>← Sebelumnya</button>
        <span className="notice">Halaman {ledgerPage} dari {totalLedgerPages}</span>
        <button type="button" className="button secondary" disabled={loading || ledgerPage >= totalLedgerPages} onClick={() => setLedgerPage(p => Math.min(totalLedgerPages, p + 1))}>Selanjutnya →</button>
      </div>
    </section>
    <section id="aktivitas-admin" className="panel admin-section" style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <h2>Riwayat aktivitas admin</h2>
        <span className="notice">{auditTotal.toLocaleString("id-ID")} aktivitas</span>
      </div>
      <p className="notice">Mencatat siapa yang mengubah saldo, harga, nama tampilan, dan status model. Maksimal 50 aktivitas per halaman.</p>
      {auditError && <p className="notice" role="alert">{auditError}</p>}
      <div style={{ display: "grid", gap: 10 }}>
        {auditEvents.map(event => <article key={event.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
          <strong>{event.action.replace(/_/g, " ").toUpperCase()}</strong>
          <p className="notice">{event.admin_label} · {event.target_type} · {event.target_id || "—"} · {date(event.created_at)}</p>
          {event.description && <p className="notice">{event.description}</p>}
          {event.before_value && <details><summary>Sebelum perubahan</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(event.before_value, null, 2)}</pre></details>}
          {event.after_value && <details><summary>Sesudah perubahan</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(event.after_value, null, 2)}</pre></details>}
        </article>)}
        {!auditError && auditEvents.length === 0 && <p className="notice">Belum ada aktivitas admin yang tercatat.</p>}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" className="button secondary" disabled={loading || auditPage <= 1} onClick={() => setAuditPage(p => Math.max(1, p - 1))}>← Sebelumnya</button>
        <span className="notice">Halaman {auditPage} dari {totalAuditPages}</span>
        <button type="button" className="button secondary" disabled={loading || auditPage >= totalAuditPages} onClick={() => setAuditPage(p => Math.min(totalAuditPages, p + 1))}>Selanjutnya →</button>
      </div>
    </section>
    <section id="notifikasi" className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Kirim notifikasi pelanggan</h2>
      <p className="notice">{selectedUser ? "Penerima: " + selectedUser.label : "Belum memilih pelanggan: pesan akan dikirim ke semua pelanggan."}</p>
      <label className="form">Judul<input value={title} maxLength={100} onChange={e => setTitle(e.target.value)} placeholder="Judul notifikasi"/></label>
      <label className="form">Pesan<textarea value={message} maxLength={2000} onChange={e => setMessage(e.target.value)} placeholder="Tulis pesan untuk pelanggan"/></label>
      <button className="button" disabled={!title.trim() || !message.trim() || !!busy} onClick={() => void sendNotification()}>{busy === "notify" ? "Mengirim..." : "Kirim notifikasi"}</button>
    </section>
    <section className="panel admin-section" style={{ marginBottom: 20 }}>
      <h2>Pemulihan video yang tertunda</h2>
      <p className="notice">Periksa kembali satu tugas video lama yang belum menampilkan hasil di akun pelanggan. Proses ini tidak membuat video baru dan tidak mengurangi saldo.</p>
      <button className="button" type="button" disabled={recoveryBusy} onClick={() => void recoverLegacyVideo()}>
        {recoveryBusy ? "Memeriksa & memulihkan..." : "Pulihkan video lama"}
      </button>
      {recoveryMessage && <p className="notice" role="status">{recoveryMessage}</p>}
      {recoveryError && <p className="notice" role="alert">{recoveryError}</p>}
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
