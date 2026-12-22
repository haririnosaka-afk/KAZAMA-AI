# KAZAMA AI

Source code baru KAZAMA AI yang dibangun dari fondasi kosong.

## Prinsip
- Tidak mengimpor atau menyalin implementasi dari aplikasi lama.
- Database Supabase lama hanya diperiksa untuk memahami struktur data yang perlu dipertahankan.
- Tidak ada migrasi atau perubahan data database pada tahap fondasi.
- Rahasia API hanya berada di environment server.
- Generator, pembayaran, Telegram, dan administrasi ditambahkan sebagai modul terpisah setelah kontrak database dan API diverifikasi.

## Menjalankan
1. Salin .env.example menjadi .env.local.
2. Isi variabel dari pengaturan environment yang sudah ada; jangan unggah file rahasia.
3. Jalankan npm install.
4. Jalankan npm run dev.

## Tahapan
1. Fondasi aplikasi dan autentikasi.
2. Audit RPC, saldo, dan ledger Supabase.
3. Katalog 10 model dan validasi input.
4. Jalur generasi aman dengan reservasi saldo, idempotensi, dan refund.
5. Integrasi Telegram dan sinkronisasi riwayat.
6. Pembayaran, pengujian, dan deployment terkontrol.


Build checks run on every push to `fresh-rebuild`.
