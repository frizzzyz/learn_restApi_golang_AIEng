# PRD Semi-Automasi Operasional POS Kopi Senja

**Status:** Backend MVP tersedia untuk panduan, draf SOP, shift, dan sesi login yang dapat dicabut. Integrasi frontend di `web/` sudah mencakup panduan per peran di Meja dan Pembayaran, gate buka shift eksplisit sebelum checkout, status meja manual untuk owner/admin, halaman pratinjau/tutup shift, halaman sumber dan draf SOP khusus owner/admin, serta token di memori dengan logout yang mencabut sesi di server. Verifikasi frontend berupa 39 tes Vitest mocked dan build aman tanpa memuat `.env`; belum diuji end-to-end terhadap backend/database nyata atau Gemini nyata. Kontrak API dan batas verifikasi berada di `API_SPEC.md`. PRD ini menggantikan spesifikasi chatbot dokumentasi.

## Tujuan dan batas MVP

Bantu kasir menjalankan transaksi dan tutup shift dari layar POS, serta bantu owner dan admin memperbarui panduan kerja. Sistem menampilkan petunjuk, menghitung angka, dan menyiapkan draf. **Keputusan akhir tetap pada pengguna yang berwenang.**

MVP mencakup panduan di halaman Meja dan Pembayaran, draf SOP dengan Gemini, serta ringkasan tutup shift. Tidak ada antarmuka chat. Gemini hanya digunakan untuk draf SOP dan tidak diperlukan saat transaksi atau tutup shift.

## 1. Panduan di halaman Meja dan Pembayaran

- **Meja:** Tampilkan petunjuk sesuai peran. Owner dan admin dapat mengubah status melalui kontrol yang ada. Kasir dapat melihat status dan tahu siapa yang bisa mengubahnya. Checkout tidak mengubah status meja.
- **Pembayaran:** Tampilkan kekurangan saat uang tunai belum cukup, atau perkiraan kembalian saat uang tunai mencukupi. Kasir memeriksa pembayaran dan menekan tombol konfirmasi. API tetap memvalidasi pembayaran dan menghitung ulang total sebelum mencatat transaksi.

## 2. Draf SOP dengan Gemini

1. Owner atau admin memilih teks SOP yang boleh dipakai untuk membuat draf. Aplikasi menyamarkan data sensitif secara lokal dan menampilkan pratinjau materi yang akan dikirim. Pengguna memeriksa pratinjau dan mengonfirmasi pengiriman.
2. Gemini merangkum atau menyusun ulang materi sebagai draf. Owner atau admin memeriksa kesesuaian draf dengan sumber, lalu dapat mengedit, menolak, atau menerbitkannya.
3. Kasir hanya melihat panduan yang sudah terbit. Draf baru, pembatalan, atau kegagalan Gemini tidak menggantikan versi yang sedang ditampilkan.

Gunakan dokumen sintetis untuk pengujian. Jangan kirim data pelanggan, transaksi, laporan shift, atau kredensial ke Gemini. API key tetap di konfigurasi server, di luar repo dan frontend. Gemini tidak dapat memanggil endpoint POS atau mengubah data.

## 3. Ringkasan tutup shift

1. Pengguna membuka shift secara eksplisit. **Keputusan terkonfirmasi: checkout wajib memiliki shift terbuka milik pengguna yang terautentikasi.** Dalam MVP, satu pengguna memiliki maksimal satu shift aktif. Aturan yang sama berlaku bagi owner dan admin ketika melakukan checkout.
2. Saat kasir memilih **Tutup shift**, POS menampilkan jumlah transaksi dan total penjualan tunai yang tercatat pada shift tersebut. Kasir memasukkan jumlah uang fisik hasil penjualan yang dihitung. POS menampilkan selisih terhadap total tercatat.
3. Kasir memeriksa ringkasan dan dapat mengoreksi angka fisik sebelum mengonfirmasi. Jika ada penjualan baru yang mengubah ringkasan sebelum konfirmasi, POS menampilkan angka terbaru agar kasir meninjaunya kembali.
4. Setelah konfirmasi, POS menyimpan laporan dan menutup shift sekali saja. Jika kasir membatalkan, shift tetap terbuka.

Rekonsiliasi MVP hanya membandingkan uang tunai hasil penjualan dengan transaksi tercatat. Modal awal laci dan pengeluaran kas belum termasuk. Selisih yang dicatat tidak mengubah transaksi.

Setiap penjualan baru menyimpan `shift_id`. Penjualan historis tetap boleh bernilai null dan tidak dipindahkan otomatis ke shift. Checkout dan tutup shift memakai kunci transaksi database yang sama. Tutup shift menolak revision pratinjau yang sudah berubah; pengguna wajib meninjau angka terbaru. Pengulangan konfirmasi yang sama mengembalikan laporan tersimpan, sedangkan perubahan nominal setelah tutup ditolak.

## Kontrak backend MVP

- `GET /api/v1/guides?page=tables|payment` memakai peran pengguna login. Panduan bawaan tersedia sebelum penerbitan pertama.
- Sumber SOP disamarkan lokal sebelum disimpan. Pembuatan pratinjau belum menghubungi Gemini. Pengiriman memerlukan payload yang sama persis dengan pratinjau, revision terkini, dan konfirmasi eksplisit bahwa materi hanya SOP yang boleh dikirim.
- Hanya owner/admin mengakses sumber dan draf. Hasil Gemini tetap draf; penerbitan memerlukan tindakan terpisah. Mengedit versi terbit membuat draf baru. Sumber dipilih berdasarkan ID yang tervalidasi, bukan berkas atau data transaksi.
- `POST /api/v1/shifts/open`, `GET /api/v1/shifts/current`, `POST /api/v1/shifts/:id/preview`, dan `POST /api/v1/shifts/:id/close` hanya mengoperasikan shift milik pengguna login.
- Backend tidak memanggil Gemini untuk panduan terbit, checkout, atau shift. Tidak ada retry, fallback provider, checkout, perubahan status meja, penerbitan, atau penutupan shift otomatis.

## Kriteria penerimaan

| Skenario | Hasil yang diharapkan |
| --- | --- |
| Kasir membuka halaman Meja | Panduan menjelaskan perannya. Kasir tidak dapat mengubah status, termasuk melalui API. |
| Owner atau admin membuka halaman Meja | Status baru tersimpan hanya setelah pengguna memilih dan mengonfirmasi perubahan. |
| Nominal tunai kurang dari total | POS menampilkan kekurangan dan API menolak checkout dengan nominal yang tidak mencukupi. |
| Nominal tunai mencukupi | POS menampilkan kembalian. Transaksi tercatat hanya setelah kasir mengonfirmasi dan API memvalidasi pembayaran. |
| Owner atau admin membatalkan pratinjau SOP | Aplikasi tidak mengirim materi ke Gemini. |
| Draf SOP masih ditinjau, ditolak, atau gagal dibuat | Versi terbit tetap tersedia. Kasir tidak melihat draf. |
| Owner atau admin menerbitkan draf | Kasir dapat melihat versi baru setelah tindakan terbit. |
| Kasir meninjau ringkasan tutup shift | Jumlah transaksi, total tunai, dan selisih berasal dari shift yang sedang ditinjau. Kasir dapat mengoreksi nominal fisik sebelum menutup shift. |
| Kasir membatalkan atau mengirim ulang konfirmasi | Pembatalan membiarkan shift terbuka. Pengiriman ulang setelah sukses tidak membuat laporan ganda. |
| Gemini tidak tersedia | Kasir tetap bisa menggunakan panduan terbit, checkout, dan tutup shift. |
| Checkout tanpa shift terbuka | API menolak dengan 409, termasuk untuk owner/admin. |
| Checkout bersamaan dengan konfirmasi tutup shift | Penjualan tercakup dalam revision baru atau ditolak setelah shift ditutup; tidak masuk laporan tertutup secara terlambat. |

## Urutan pengerjaan

1. Tambahkan panduan di halaman Meja dan Pembayaran dengan memakai aturan POS yang sudah ada.
2. Tambahkan alur draf SOP, pratinjau pengiriman ke Gemini, dan penerbitan manual.
3. Tambahkan pencatatan shift, ringkasan tunai, dan konfirmasi tutup shift.
