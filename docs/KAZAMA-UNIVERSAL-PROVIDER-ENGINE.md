# KAZAMA Universal Provider Engine (KUPE)

**Kode/pola standar integrasi provider KAZAMA AI.** Gunakan nama ini ketika menambahkan provider baru: "pasang provider baru mengikuti KUPE".

## Tujuan

- Pengguna tetap di web/Telegram KAZAMA AI; provider hanya dipanggil server-to-server.
- Referensi upload disimpan di Syln (penyimpanan kompatibel S3 melalui env `SYLN_S3_*`) pada path `inputs/<user_id>/<namespace>/<file>`.
- URL input diberikan kepada provider sebagai presigned GET URL Syln yang berumur pendek.
- Referensi tetap disimpan di Syln untuk riwayat pelanggan dan review admin. Jangan hapus otomatis saat generate.
- Video hasil disimpan di Syln pada path `results/<job_id>/result.<ext>`. URL provider tetap dicatat pada job, lalu video ditampilkan melalui proxy KAZAMA.
- Web dan Telegram menerima hasil secara independen.
- Status job disimpan agar proses tidak bergantung pada browser yang sedang terbuka.
- Timeout sementara tidak boleh otomatis membuat submit ulang yang dapat menimbulkan job/biaya ganda.

## Alur standar

1. Web/Telegram mengunggah file melalui endpoint KAZAMA.
2. KAZAMA mengunggah file ke Syln dan membuat presigned GET URL berumur pendek (6 jam).
3. Adapter provider mengirim prompt, parameter, dan URL input ke provider.
4. Simpan provider job ID pada baris job yang sudah ada.
5. Poll status atau terima callback. Jangan membuat job kedua saat submit pertama timeout dan hasil submit belum diketahui.
6. Referensi input dipertahankan di Syln untuk riwayat dan review admin (`cleanupProviderInputFiles` tidak menghapus referensi baru). Referensi lama dari Supabase `universeai-inputs` dipindahkan ke Syln sebelum generate.
7. Saat provider selesai, unduh video hasil dan simpan ke Syln `results/<job_id>/result.<ext>` melalui `storeRemoteVideoInSyln`. Simpan path dan ukurannya di `generation_options.syln_result_path`, `syln_result_content_type`, dan `syln_result_size`. URL provider tetap dicatat di `result_url` dan `generation_options.provider_result_url`.
8. Web memakai `/api/video/result?id=<job-id>` untuk mem-proxy video Syln melalui domain KAZAMA, termasuk dukungan HTTP Range agar pemutar video bisa seek. Data lama dengan `result_storage_path` atau `provider_result_url` tetap didukung.
9. Untuk video sampai 40 MB, Telegram menyalin hasil ke bucket Supabase lama `universeai-results` pada path `telegram-temp` khusus job, lalu mengirim file tersebut. Setelah Telegram mengonfirmasi `sendVideo` berhasil dan penanda pengiriman tersimpan, file sementara dihapus. Jika pengiriman gagal, file sementara dipertahankan dan dipakai ulang saat retry. Video di atas 40 MB dikirim sebagai link aman KAZAMA. Kegagalan Telegram tidak boleh menghapus hasil web.
10. Progress 100% hanya setelah provider menyatakan selesai dan video tersimpan di Syln.

## Kontrak adapter provider baru

Implementasikan `UniversalProviderAdapter` dari `lib/universal-provider-engine.ts`:

- `providerId`: ID internal provider.
- `submit(input, idempotencyKey)`: kirim pekerjaan.
- `getStatus(providerJobId)`: baca status.
- `getProviderJobId(response)`: ekstrak ID provider.
- `getStatusValue(response)`: ubah status provider menjadi queued/processing/succeeded/failed/unknown.
- `getResultUrl(response)`: ekstrak URL hasil HTTPS.
- `hasConsumedInput(response)` (opsional): hanya true jika provider secara eksplisit mengonfirmasi file input sudah diambil/tidak dibutuhkan lagi.

Jangan pernah menaruh API key provider di browser. Semua request provider harus dilakukan dari server KAZAMA.

## Aturan timeout dan pencegahan duplikasi

- Timeout pada GET status: retry dengan jeda bertahap; jangan mengubah job menjadi failed hanya karena satu kali timeout.
- Timeout pada POST submit: status menjadi `submission_unknown`. Jangan mengulang POST otomatis tanpa dukungan idempotency/reconciliation provider.
- Jika provider menerima `callback_url`, sertakan ID job internal KAZAMA sebagai korelasi callback.
- Bila provider menyediakan idempotency key, gunakan key stabil yang sama untuk retry.
- Batas retry dan durasi timeout disesuaikan dengan batas hosting dan API provider. Tidak ada sistem yang dapat menjamin timeout nol.

## Penyimpanan

- Input: Syln `inputs/<user_id>/<namespace>/<file>`, dipertahankan untuk riwayat pelanggan dan review admin.
- Output Web: Syln `results/<job_id>/result.<ext>`, diputar melalui proxy KAZAMA.
- Output Telegram: salinan sementara di Supabase `universeai-results` (hanya untuk video sampai 40 MB); hapus setelah Telegram mengonfirmasi berhasil. Jika gagal, simpan sementara untuk retry. Video lebih besar dikirim sebagai link aman.
- Legacy: bucket Supabase `universeai-inputs` dan `universeai-results` hanya dibaca untuk data lama. Referensi lama dipindahkan ke Syln saat generate.
- Database: gunakan tabel/kolom job yang sudah ada. KUPE tidak memerlukan migration atau perubahan schema.

## Berkas implementasi KUPE saat ini

- `lib/universal-provider-engine.ts`: kontrak adapter, normalisasi status, ekstraksi URL hasil, HTTP retry.
- `app/api/posbot/generate/route.ts`: submit, idempotency KAZAMA, status timeout tidak pasti, polling.
- `app/api/posbot/webhook/route.ts`: callback dan korelasi ID job.
- `app/api/telegram/progress/route.ts`: pemantauan job untuk Telegram.
- `app/api/video/result/route.ts`: proxy video provider melalui KAZAMA.
- `lib/telegram-video-delivery.ts`: staging sementara hasil Telegram, retry dari file yang sama, penanda sukses, validasi host unduhan, dan cleanup setelah konfirmasi Telegram.
- `app/api/telegram/progress/route.ts`: menyelaraskan status gagal dengan job, melakukan refund melalui mekanisme yang sudah ada, dan tidak menyatakan video terkirim jika pengiriman masih gagal.
- `lib/provider-input-storage.ts`: migrasi referensi lama ke Syln dan presigned URL input.
- `lib/video-result-storage.ts`: upload, baca, verifikasi, presigned URL, dan penyimpanan hasil provider di Syln.
- `app/api/posbot/upload/route.ts`: penyimpanan input di Syln.

## Batasan PosBot yang perlu diketahui

Dokumentasi PosBot yang diperiksa mendokumentasikan endpoint generate/status dan URL hasil CDN, tetapi belum mendokumentasikan endpoint khusus yang mengonfirmasi bahwa file referensi selesai diunduh. Karena itu, implementasi tidak boleh menghapus referensi tepat setelah POST generate sukses. Penghapusan aman perlu menunggu sinyal konsumsi input yang terverifikasi; jika sinyal itu tidak tersedia, gunakan status terminal/expiry sebagai fallback yang aman.

Dokumentasi yang sama belum menjanjikan idempotency atau pencarian job berdasarkan client reference. Maka timeout submit yang tidak jelas tidak boleh di-retry secara buta.

## Checklist sebelum provider baru diaktifkan

- [ ] Dokumentasi submit/status/callback provider diperiksa.
- [ ] Batas file, tipe media, jumlah referensi, dan URL akses dipetakan.
- [ ] Adapter mengembalikan provider job ID yang stabil.
- [ ] Strategi idempotency/reconciliation ditentukan.
- [ ] Sinyal input-consumed diketahui atau fallback aman dipilih.
- [ ] URL hasil HTTPS dan host hasil dibatasi/diizinkan.
- [ ] Proxy KAZAMA mendukung Range/streaming.
- [ ] Telegram retry dan batas ukuran diuji.
- [ ] Tidak ada provider key di client/browser.
- [ ] Build lulus dan alur web + Telegram diverifikasi tanpa mengubah harga, saldo, katalog, atau schema database.
