# KAZAMA AI

Aplikasi web KAZAMA AI: studio generator video, akun pelanggan, panel admin, integrasi bot Telegram, dan pembayaran QRIS. Dibangun dengan Next.js App Router dan Supabase.

## Fitur utama

- Studio web dan riwayat hasil untuk pelanggan.
- Bot Telegram untuk generate dan menerima video.
- Katalog model PosBot dan SML dengan harga, saldo, idempotency, dan refund.
- Penyimpanan referensi dan hasil video di Syln (S3-compatible).
- Pembayaran QRIS Casaku dan saldo pelanggan.
- Panel admin untuk pelanggan, saldo, model, dan audit.

## Prinsip keselamatan data

- Tidak menjalankan migrasi, reset, truncate, atau penghapusan tabel Supabase tanpa persetujuan.
- Tidak membuat ulang akun pelanggan.
- Tidak menyimpan secret di repository.
- Konfigurasi diambil dari environment variables.

## Environment variables

Salin semua nama variabel dari `.env.example` ke pengaturan environment hosting. Jangan commit nilai rahasia. Variabel `SYLN_S3_*` wajib diisi agar upload referensi dan penyimpanan hasil video berjalan.

## Menjalankan lokal

```bash
npm install
npm run dev
```

## Pemeriksaan sebelum rilis

```bash
npm run build
npx tsc --noEmit
npm run lint
```

Ketiga perintah di atas juga berjalan otomatis di GitHub Actions (`.github/workflows/build.yml`).

## Dokumen

- `docs/KAZAMA-UNIVERSAL-PROVIDER-ENGINE.md` — kontrak integrasi provider (KUPE).
- `docs/POSBOT-CATALOG.md` — katalog model dan aturan harga.
- `docs/admin-release-checklist.md` — checklist rilis admin.
