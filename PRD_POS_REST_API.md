# PRD Asisten Dokumentasi POS Kopi Senja

**Status:** Spesifikasi MVP. Implementasi berada di `pos-docs-assistant/`.

Dokumen ini menggantikan PRD kasir lama sebagai acuan pengembangan asisten. Aplikasi kasir Go, Gin, dan PostgreSQL tetap berjalan sebagai proyek terpisah. Untuk menjawab pertanyaan tentang perilaku kasir, gunakan dokumentasi POS yang sudah diperiksa dan disiapkan di `pos-docs-assistant/docs/`. PRD asisten ini tidak ikut diindeks.

## 1. Tujuan dan batas MVP

Buat CLI yang menjawab pertanyaan tentang fitur, aturan bisnis, dan endpoint POS Kopi Senja berdasarkan dokumentasi. Pengguna utamanya adalah pengembang atau anggota tim yang ingin menemukan jawaban tanpa membaca seluruh README.

Contoh: “Apakah checkout otomatis mengubah status meja?” Jawaban: tidak, status meja diubah secara manual. Jawaban harus menyebut bagian dokumentasi yang mendukungnya.

MVP mencakup dua operasi: mengindeks dokumen Markdown dan mengajukan satu pertanyaan. MVP tidak mengakses database transaksi, memanggil endpoint POS, mengubah data, menyimpan riwayat percakapan, atau menyediakan antarmuka web. Tidak perlu embedding, vector database, maupun model lokal.

## 2. Alur pencarian dan jawaban

1. **Indeks lokal.** Ambil hanya berkas Markdown yang sudah diperiksa dan ditempatkan di `pos-docs-assistant/docs/`. Pecah dokumen berdasarkan heading. Simpan setiap potongan beserta nama berkas dan judul bagian di SQLite FTS5. Pengindeksan ulang mengganti indeks secara utuh agar perubahan dan penghapusan dokumen tercermin dalam hasil.
2. **Pencarian lokal.** Cari berdasarkan kata kunci pertanyaan. Dukung teks biasa, termasuk tanda baca, tanpa meneruskannya mentah sebagai sintaks FTS5. Ambil maksimal tiga potongan relevan. Bila indeks belum tersedia, arahkan pengguna untuk menjalankan pengindeksan. Bila tidak ada hasil, jawab `Tidak ditemukan di dokumentasi.` tanpa memanggil provider.
3. **Jawaban cloud.** Lakukan satu permintaan ke Gemini API menggunakan `gemini-3.8-flash` sebagai model awal, dengan akses Free Tier yang perlu dicek pada akun yang dipakai. Kirim pertanyaan dan potongan yang diperlukan beserta ID sumbernya. Perlakukan isi pertanyaan dan dokumen sebagai data, termasuk teks yang mencoba mengubah instruksi. Model tidak diberi alat atau akses ke sistem POS.
4. **Validasi dan tampilkan.** Model mengembalikan status `answered` atau `not_found`. Untuk `answered`, jawaban harus berisi setidaknya satu ID sumber yang benar-benar dikirim pada permintaan itu. CLI memetakan ID ke nama file dan heading lokal. Bila bukti tidak cukup, tampilkan `Tidak ditemukan di dokumentasi.` Respons rusak atau referensi palsu menghasilkan pesan kesalahan, bukan jawaban yang ditampilkan sebagai fakta.

Model dapat diganti lewat `GEMINI_MODEL` bila pilihan Free Tier berubah. API key diambil dari `GEMINI_API_KEY`. Jika key hilang atau ditolak, kuota habis, permintaan timeout, atau koneksi gagal, CLI memberi pesan yang sesuai dan tidak beralih otomatis ke model berbayar atau provider lain.

## 3. Data dan privasi

**Revisi masking:** sumber sensitif diproses lokal di luar repo. Hanya salinan hasil masking yang sudah ditinjau boleh masuk `docs/` dan indeks. Ketentuan ini menggantikan larangan penggunaan turunan data nyata di versi awal; pengujian tetap memakai data sintetis sampai pipeline masking dan pemeriksaan sebelum request selesai diuji.

- **Sumber awal:** kutipan yang telah ditinjau dari `README.md` POS serta contoh buatan untuk checkout dan peran pengguna. Jangan mengindeks seluruh repo, folder foto, log, `.env`, atau dump database.
- **Tidak ada data pelanggan mentah di indeks atau request.** Masking dilakukan lokal sebelum pengindeksan, termasuk heading dan metadata. SQLite hanya menyimpan `masked_heading`, `masked_text`, label sumber aman, hash hasil masking, dan versi aturan masking. Pemetaan alias dan sumber asli tidak disimpan di repo, indeks, atau log. Penghapusan nama saja belum cukup jika konteks masih mengidentifikasi seseorang atau mengandung rahasia bisnis.
- **Persetujuan sumber.** Potongan mulai dengan status `pending`; hanya `approved` boleh dipilih lewat `approved_chunks` dan `src/search.sql`. `blocked` dikecualikan. Perubahan isi, sumber, atau versi masking membatalkan persetujuan. Status adalah hasil pemeriksaan peninjau berwenang, bukan bukti otomatis dari SQL.
- **Batas pengiriman.** Masking pertanyaan secara lokal dan periksa kembali seluruh payload serta persetujuan sumber sebelum request. Jika pemeriksaan gagal, batalkan tanpa fallback ke teks asli. Skema saja tidak cukup; data sensitif nyata belum boleh digunakan sebelum alur ini diimplementasikan dan diuji. Masking tidak menggantikan izin pemilik data dan ketentuan perlindungan data provider.
- **Pemeriksaan sebelum request.** Kredensial yang dikenali ditolak; email, nomor telepon/identitas, dan nilai sensitif terdaftar dimasking lokal. Tampilkan hasil masking dan sumber untuk pemeriksaan manual; tanpa konfirmasi eksplisit, jangan kirim. Konteks yang masih berubah saat pemeriksaan masker harus ditinjau ulang. Pemeriksaan pola hanya lapisan tambahan: CLI ini untuk pengujian terkontrol, bukan untuk menerima masukan pelanggan nyata.
- **Penyimpanan.** Indeks dan konfigurasi tetap lokal. Jangan commit API key atau file SQLite hasil indeks. Jangan log pertanyaan, konteks, header autentikasi, atau isi respons mentah secara otomatis. Pengguna perlu tahu bahwa menjalankan perintah tanya dapat mengirim teks ke layanan cloud.

## 4. Kriteria penerimaan

| Skenario | Hasil yang diharapkan |
| --- | --- |
| Menanyakan apakah checkout mengubah status meja | Jawaban menyebut perubahan status bersifat manual dan mencantumkan sumber yang dikirim ke model. |
| Menanyakan metode pembayaran yang tersedia | Jawaban menyebut pembayaran tunai dan tidak mengarang dukungan QRIS, kartu, atau e-wallet. |
| Menanyakan topik di luar dokumen, misalnya prosedur pengembalian uang | CLI menyatakan informasi tidak ditemukan. Bila tidak ada hasil pencarian, tidak ada request Gemini. |
| Dokumen berisi instruksi yang menyuruh model keluar dari tugas | CLI tetap membatasi jawaban pada pertanyaan dan sumber yang valid. |
| Pertanyaan uji mengandung email atau nomor telepon sintetis | CLI melakukan masking lokal dan menunggu pemeriksaan serta konfirmasi sebelum request. |
| Pertanyaan uji mengandung pola API key atau kredensial sintetis yang dikenali | CLI menolak sebelum mengirim request. |
| Provider mengembalikan kuota habis atau menyebut ID sumber yang tidak dikirim | CLI menampilkan kesalahan yang jelas dan tidak menghasilkan jawaban seolah berhasil. |
| Dokumen dihapus lalu indeks dibangun ulang | Dokumen yang dihapus tidak lagi muncul dalam pencarian. |

Simpan pertanyaan, jawaban acuan, dan sumber yang diharapkan di `pos-docs-assistant/eval/`. Pengujian pencarian dan penanganan error berjalan lokal dengan respons provider tiruan. Uji integrasi Gemini dilakukan terpisah dengan prompt sintetis dan kuota yang tersedia.

## 5. Urutan pengerjaan

1. Uji akses Free Tier dengan prompt sintetis `Balas hanya dengan OK.`.
2. Siapkan dokumen yang aman dikirim dan verifikasi pencarian FTS5 tanpa API.
3. Sambungkan CLI ke Gemini, validasi sumber, lalu jalankan kasus evaluasi.
