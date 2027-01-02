# Katalog KAZAMA AI — 10 model

Sumber tunggal katalog web dan Telegram: `lib/posbot-catalog.ts`. `lib/kazama-models.ts` hanya menyajikan format tampilan dari sumber yang sama.

## Aturan harga dan saldo
- Hanya 10 ID di katalog yang boleh ditampilkan atau dikirim ke endpoint generate.
- ID teknis tidak boleh diubah.
- `cost_idr` adalah modal internal dan tidak boleh ditampilkan ke pelanggan.
- `price_idr` adalah harga jual yang dipotong dari saldo pelanggan.
- Saldo dicek dan dipotong melalui RPC `charge_rupiah` sebelum permintaan diteruskan.
- Jika pengiriman gagal atau tugas dinyatakan gagal, pelanggan menerima refund penuh melalui `refund_rupiah`.
- Admin tidak dikenai debit saldo pelanggan; biaya proses tetap dikenakan di akun API.
- API key hanya dibaca dari environment server `POSBOT_API_KEY`.

## Daftar model

| ID teknis | Nama tampilan | Modal | Harga jual |
|---|---|---:|---:|
| wan3_ref_720p_30s | WAN 3.0 R2V 30s 720p | Rp5.500 | Rp10.000 |
| kling4_ref_720p_15s | KLING 4 R2V 15s 720p | Rp4.500 | Rp7.000 |
| happywan_ref_720p_30s | Seedance 2.5 R2V 30s 720p | Rp9.500 | Rp15.000 |
| happywan_ref_480p_30s | Seedance 2.5 R2V 30s 480p | Rp7.000 | Rp12.000 |
| happywan_ref_720p_45s | HappyWan R2V 45s 720p | Rp10.000 | Rp15.000 |
| happywan_ref_480p_45s | HappyWan R2V 45s 480p | Rp8.000 | Rp13.000 |
| happywan_480p_25s | Happy WAN 25s 480p | Rp2.500 | Rp5.000 |
| sd26_720p_30s | New Seedance 2.6 30s 720p | Rp10.000 | Rp18.000 |
| kling_30_std | Motion Control 3.0 30s | Rp2.000 | Rp3.000 |
| upscale_video | Upscale Video | Rp2.000 | Rp3.000 |

## Batas input
- WAN 3.0: prompt, 1–9 foto dan/atau 1–5 video; durasi output ditambah total durasi video acuan maksimal 30 detik.
- KLING 4: prompt, 1–10 foto, opsional 0–5 video; prompt dapat menyebut `@Image1` dan `@Video1`.
- Seedance 2.5 R2V 30s: prompt dan 1–50 foto.
- HappyWan R2V 45s: prompt dan 1–45 foto; durasi tetap 45 detik.
- Happy WAN 25s: prompt dan 1–10 foto; durasi tetap 25 detik; rasio 9:16 atau 16:9.
- Seedance 2.6: prompt, mode `t2v`, `i2v`, atau `r2v`; maksimal 10 foto; audio opsional; wajah orang asli dapat ditolak filter.
- Motion Control 3.0: satu foto karakter dan satu video gerakan; video maksimal 30 detik.
- Upscale Video: satu video; skala 2x atau 4x; FPS 60 (default) atau 30; durasi maksimal 30 detik.

## Endpoint
- `GET /api/posbot/models` — daftar 10 model dan harga jual.
- `POST /api/posbot/generate` — validasi input, cek/debit saldo, lalu kirim pekerjaan.
- `GET /api/posbot/generate?id=<job-id>` — cek status dan refund jika gagal.
- `POST /api/posbot/upload` — upload referensi web.

## Telegram
Webhook `app/api/telegram/webhook/route.ts` menampilkan katalog dari sumber yang sama. Menu generator diarahkan ke 10 model tersebut. Referensi foto, video, dan audio disimpan di Syln pada path `inputs/<user_id>/<namespace>/<file>`; presigned URL berumur pendek dikirim ke provider saat generate. Referensi lama dari Supabase `universeai-inputs` dipindahkan ke Syln lebih dulu.
