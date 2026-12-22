# KAZAMA AI

Fondasi aplikasi baru KAZAMA AI menggunakan Next.js App Router dan Supabase SSR.

## Prinsip keselamatan data

- Tidak menjalankan migrasi, reset, truncate, atau penghapusan tabel Supabase.
- Tidak membuat ulang akun pelanggan.
- Tidak menyimpan secret di repository.
- Konfigurasi Supabase diambil dari environment variables.
- Repository ini belum terhubung ke deployment produksi.

## Environment variables

Salin nama variabel dari `.env.example` ke pengaturan environment TokenKoding secara aman. Jangan commit nilai rahasia.

## Menjalankan lokal

```bash
npm install
npm run dev
```

## Status

Ini adalah fondasi awal. Autentikasi, saldo, pembayaran, generator Universal AI, dan sinkronisasi Telegram belum diaktifkan. Integrasi tersebut harus disambungkan dan diuji terhadap skema serta endpoint yang sudah ada sebelum aplikasi dipublikasikan.
