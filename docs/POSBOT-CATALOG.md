# Katalog KAZAMA AI — PosBot Developer API

Sumber tunggal katalog untuk integrasi web dan Telegram: `lib/kazama-models.ts`.

## Aturan wajib
- Hanya 10 ID dalam `KAZAMA_MODELS` yang boleh tampil dan dapat dipanggil.
- Jangan mengubah ID teknis.
- `cost` adalah modal internal; jangan pernah memotong saldo pelanggan berdasarkan nilai ini.
- `salePrice` adalah nominal debit saldo pelanggan.
- Tolak generate sebelum request provider bila saldo pelanggan kurang dari `salePrice`.
- Catat debit dengan harga jual. Bila job dinyatakan gagal dan provider mengembalikan modal, lakukan refund penuh kepada pelanggan sesuai nominal debit.
- Jangan menampilkan modal, ID internal, atau detail teknis provider kepada pelanggan.
- Jangan mengirim `aspect_ratio` ke empat model HappyWan R2V; rasio mengikuti media acuan.

## Model yang dipertahankan

| ID | Nama | Modal | Harga jual |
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

## Parameter API
Gunakan ID teknis pada field `model` saat POST `/api/v1/generate`. URL media harus publik dan diawali HTTP(S).

- WAN 3.0 R2V: `prompt`, 1–9 gambar melalui `image_url` / `image_urls` / `reference_image_urls`, dan/atau 1–5 video melalui `video_url` / `video_urls`. Output duration + total durasi video referensi maksimal 30 detik.
- KLING 4 R2V: `prompt`, `image_urls` (1–10), opsional `video_urls` (0–5). Referensi prompt: @Image1, @Video1.
- HappyWan R2V 30s/45s: `prompt` dan `image_urls` (1–50). Jangan kirim `aspect_ratio`.
- Happy WAN 25s: `prompt`, `image_url` (1–10 foto jika API menerima daftar melalui alias `image_urls`), durasi fixed 25 detik, rasio 9:16 atau 16:9.
- Seedance 2.6: `prompt`, `mode` t2v/i2v/r2v, maksimal 10 gambar; audio aktif; filter menolak wajah orang asli.
- Motion Control 3.0: `image_url`, `video_url`, opsional `prompt`; video referensi maksimal 30 detik.
- Upscale Video: `video_url`, `fps` 60 (default) atau 30; durasi maksimal 30 detik; output maksimal 4K.

## Integrasi Telegram
Bot harus mengimpor katalog yang sama atau memakai endpoint katalog internal dari aplikasi. Jangan membuat salinan harga yang bisa berbeda. Semua menu, callback, command routing, dan validasi harus memakai allowlist `KAZAMA_MODEL_IDS`.

**Catatan implementasi:** repository baru yang sedang dibangun sebelumnya belum berisi source handler bot lama. File ini menyiapkan katalog bersama dan tampilan web; penghapusan handler lama di bot produksi belum dapat dilakukan dari repository ini tanpa source bot tersebut.
