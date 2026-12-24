# KAZAMA Universal Provider Engine (KUPE)

**Kode/pola standar integrasi provider KAZAMA AI.** Gunakan nama ini ketika menambahkan provider baru: "pasang provider baru mengikuti KUPE".

## Tujuan

- Pengguna tetap di web/Telegram KAZAMA AI; provider hanya dipanggil server-to-server.
- Referensi upload ditaruh sementara di Supabase Storage bucket `universeai-inputs`.
- URL input diberikan kepada provider. Hapus objek input hanya setelah provider benar-benar tidak membutuhkannya.
- Video hasil tidak disimpan ke Supabase. Simpan URL hasil provider pada job yang sudah ada, lalu tampilkan melalui proxy KAZAMA.
- Web dan Telegram menerima hasil secara independen.
- Status job disimpan agar proses tidak bergantung pada browser yang sedang terbuka.
- Timeout sementara tidak boleh otomatis membuat submit ulang yang dapat menimbulkan job/biaya ganda.

## Alur standar

1. Web/Telegram mengunggah file melalui endpoint KAZAMA.
2. KAZAMA menaruh file sementara di `universeai-inputs` dan membuat signed URL.
3. Adapter provider mengirim prompt, parameter, dan URL input ke provider.
4. Simpan provider job ID pada baris job yang sudah ada.
5. Poll status atau terima callback. Jangan membuat job kedua saat submit pertama timeout dan hasil submit belum diketahui.
6. Hapus file input setelah ada bukti provider telah mengambil/tidak lagi membutuhkan file. Jika API provider tidak memberi sinyal konsumsi input, jangan menghapus hanya karena HTTP submit berhasil; tunggu status terminal atau expiry aman.
7. Saat provider selesai, simpan URL hasil provider langsung ke `generation_jobs.result_url` dan metadata URL di `generation_options.provider_result_url`. Jangan upload video hasil ke Supabase.
8. Web memakai `/api/video/result?id=<job-id>` untuk mem-proxy video provider melalui domain KAZAMA, termasuk dukungan HTTP Range agar pemutar video bisa seek.
9. Telegram mengambil hasil provider, menyimpannya sementara di bucket Storage `universeai-results` pada path khusus job, lalu mengirim file tersebut. Setelah Telegram mengonfirmasi `sendVideo` berhasil dan penanda pengiriman tersimpan, file sementara dihapus. Jika pengiriman gagal, file sementara dipertahankan dan dipakai ulang saat retry. Kegagalan Telegram tidak boleh menghapus hasil web.
10. Progress 100% hanya setelah provider menyatakan selesai dan URL hasil tersedia.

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

- Input: Supabase Storage `universeai-inputs`, sementara.
- Output Web: tidak disimpan di Supabase; URL provider langsung pada job dan diputar melalui proxy KAZAMA.\n- Output Telegram: salinan sementara di `universeai-results`, hanya untuk proses pengiriman; hapus setelah Telegram mengonfirmasi berhasil. Jika gagal, simpan sementara untuk retry.
- Database: gunakan tabel/kolom job yang sudah ada. KUPE tidak memerlukan migration atau perubahan schema.
- Riwayat lama yang memiliki `generation_options.result_storage_path` tetap didukung oleh endpoint hasil agar video lama tidak rusak.

## Berkas implementasi KUPE saat ini

- `lib/universal-provider-engine.ts`: kontrak adapter, normalisasi status, ekstraksi URL hasil, HTTP retry.
- `app/api/posbot/generate/route.ts`: submit, idempotency KAZAMA, status timeout tidak pasti, polling.
- `app/api/posbot/webhook/route.ts`: callback dan korelasi ID job.
- `app/api/telegram/progress/route.ts`: pemantauan job untuk Telegram.
- `app/api/video/result/route.ts`: proxy video provider melalui KAZAMA.
- `lib/telegram-video-delivery.ts`: staging sementara hasil Telegram, retry dari file yang sama, penanda sukses, validasi host unduhan, dan cleanup setelah konfirmasi Telegram.\n- `app/api/telegram/progress/route.ts`: menyelaraskan status gagal dengan job, melakukan refund melalui mekanisme yang sudah ada, dan tidak menyatakan video terkirim jika pengiriman masih gagal.
- `app/api/posbot/upload/route.ts`: penyimpanan sementara input.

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
