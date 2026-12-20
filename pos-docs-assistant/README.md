# Asisten Dokumentasi POS

Proyek belajar untuk menjawab pertanyaan tentang POS Kopi Senja. SQLite FTS5 mencari potongan dokumen secara lokal, lalu klien Gemini merangkai jawaban dan menyebutkan sumbernya. Model default `gemini-3.8-flash`; akses model dan Free Tier akun harus diverifikasi oleh pengguna.

```text
pos-docs-assistant/
├── docs/   Dokumen yang sudah diperiksa, siap diindeks
├── eval/   Pertanyaan uji, jawaban acuan, dan rujukan dokumen
└── src/    CLI, pencarian dokumen, dan klien Gemini
```

Acuan implementasi: [PRD Asisten Dokumentasi POS](../PRD_POS_REST_API.md). `docs/` hanya untuk salinan yang sudah dimasking secara lokal dan diperiksa, bukan dokumen asli. Mulai pengujian dengan data sintetis. Jangan masukkan sumber sensitif ke repo, termasuk melalui nama file.

CLI masking, pengindeks, pemeriksaan, dan klien Gemini sudah tersedia. Pengujian otomatis memakai data sintetis dan provider tiruan, bukan API sungguhan.

## Mencoba CLI dengan data sintetis

Jalankan dari root repo dengan Python 3.10+ yang mendukung SQLite FTS5. Tidak ada dependensi tambahan.

1. Tes koneksi (opsional, **mengirim ke cloud**). Di terminal tempat kamu menyetel `GEMINI_API_KEY` dan `GEMINI_MODEL`, jalankan:

   ```powershell
   python -B pos-docs-assistant/src/assistant.py smoke --send
   ```

   Ketik `KIRIM` untuk mengirim satu prompt tetap: `Balas hanya dengan OK.`. Tidak ada dokumen yang dikirim. Key dibaca aplikasi saat itu saja; jangan tampilkan nilainya. File `.env` **tidak dibaca otomatis**. Jika key hanya disimpan di `.env`, setel environment sesi PowerShell sendiri sebelum menjalankan perintah.

2. Bangun indeks lokal dari `docs/*.md`:

   ```powershell
   python -B pos-docs-assistant/src/assistant.py index --rules pos-docs-assistant/eval/rules.synthetic.json
   ```

   Contoh `docs/pos-ringkas.md` berisi aturan POS yang ditinjau dari README, bukan data pelanggan. Aturan kosong hanya untuk contoh nonrahasia ini. Semua potongan baru berstatus `pending`. Rebuild mengganti seluruh indeks dan menghapus persetujuan sebelumnya.

3. Lihat ID potongan, lalu tinjau satu per satu:

   ```powershell
   python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json
   python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json --id 1
   ```

   Perintah kedua menampilkan isi lokal. Ketik `SETUJUI` hanya setelah memeriksa seluruh teks, atau `BLOKIR`. Ulangi dengan ID lain yang diperlukan. Tidak ada persetujuan otomatis.

4. Pratinjau pertanyaan dan sumber **tanpa jaringan**:

   ```powershell
   python -B pos-docs-assistant/src/assistant.py ask --rules pos-docs-assistant/eval/rules.synthetic.json --question-file pos-docs-assistant/eval/question.synthetic.txt
   ```

5. Setelah memeriksa pratinjau, gunakan perintah yang sama dengan tambahan `--send`. CLI menampilkan pratinjau lagi dan meminta `KIRIM` sebelum satu request Gemini. Tanpa hasil pencarian yang disetujui, tanpa konfirmasi, atau saat pemeriksaan gagal, tidak ada request dan key tidak dibaca.

Tidak ada retry, pergantian model/provider otomatis, atau jaminan tagihan gratis dari kode. Akun/proyek provider menentukan kuota dan biaya. Error autentikasi, model tidak tersedia, kuota habis, timeout, respons rusak, atau ID sumber palsu ditampilkan tanpa body error mentah.

CLI ini untuk satu pengguna lokal yang berwenang. Jangan jalankan rebuild bersamaan dengan review/ask. Transaksi mengunci perubahan persetujuan selama pratinjau dan request (timeout jaringan 90 detik). Tidak ada autentikasi multiuser atau pembatasan akses per pelanggan. Pratinjau dicetak hanya saat pengguna menjalankan review/ask; jangan redirect keluarannya ke log atau terminal bersama.

## Menjalankan masking lokal

`src/mask.py` menerima dokumen Markdown atau pertanyaan sebagai **teks UTF-8**, maksimal 1 MiB. PDF, gambar, dan dump database belum didukung. Tidak ada koneksi jaringan atau dependensi tambahan.

Siapkan folder lokal dengan akses terbatas **di luar repo dan folder sinkronisasi cloud**. Simpan teks asli, aturan, serta hasil yang belum diperiksa di sana. File aturan berisi nilai nama, alamat, atau informasi lain yang harus diganti; file ini juga sensitif. Contoh berikut seluruhnya sintetis:

```json
{"redact": ["Sinta Contoh", "Jalan Uji 7"]}
```

Dari root repo, gunakan path file lokalmu (folder dan file input harus sudah ada):

```powershell
python -B pos-docs-assistant/src/mask.py --input "C:\POS-private\input.md" --rules "C:\POS-private\rules.json" --output "C:\POS-private\hasil.json"
```

Perintah yang sama bisa memakai file `.txt` berisi pertanyaan. Jangan tulis data sensitif langsung sebagai argumen terminal. Keluaran JSON berisi `masked_text`, `masking_version`, dan `review_status: pending`; tidak memuat path asal atau pemetaan alias. File keluaran yang sudah ada tidak akan ditimpa.

Masker mengganti email, rangkaian minimal tujuh digit (termasuk nomor berformat spasi/tanda hubung), dan nilai dalam `redact` dengan `[DISAMARKAN]`. Angka panjang yang bukan identitas juga bisa ikut terganti. Nilai `redact` dicocokkan literal tanpa membedakan huruf besar/kecil; semua variasi nama/alamat yang relevan perlu didaftarkan. Aturan kosong `{"redact": []}` diperbolehkan, tetapi tidak menyamarkan nama/alamat secara otomatis.

Pola kredensial yang dikenali (penugasan password/secret/API key, Bearer token, beberapa format key/token, private key, dan URL berisi kredensial) menyebabkan penolakan sebelum hasil dibuat. Daftar pola ini tidak mencakup semua bentuk rahasia. Tidak ada auto-approval walaupun tidak ditemukan pola sensitif.

Periksa seluruh hasil secara lokal. Nama yang tidak didaftarkan, email yang sengaja ditulis tersamar, dan rahasia bisnis masih bisa lolos. Jangan kirim JSON hasil masking ke AI tanpa pemeriksaan. CLI `mask.py` tidak mengindeks atau mengirim hasilnya. Setelah pemeriksaan, salin hanya isi `masked_text` yang layak ke berkas `.md` di `docs/` dengan nama aman, lalu jalankan `assistant.py index`. Pengindeks menjalankan masker yang sama dan mewajibkan review ulang.

## Skema indeks

`src/schema.sql` berisi skema SQLite untuk indeks lokal:

- `documents`: label sumber aman (misalnya `dokumen-001`) dan hash SHA-256 hasil masking, bukan path atau hash dokumen asli.
- `chunks`: `masked_heading`, `masked_text`, versi aturan masking, urutan potongan, dan status pemeriksaan. Status awal `pending`; hanya `approved` boleh dipilih untuk AI. `blocked` tidak boleh dikirim.
- `chunks_fts`: indeks teks hasil masking yang disinkronkan lewat trigger.
- `approved_chunks`: view sumber yang sudah disetujui. `src/search.sql` memakai view ini dan membatasi hasil maksimal tiga potongan.
- `meta`: metadata indeks, yaitu `schema_version` dan `built_at` (UTC, ISO-8601).

Lokasi database: `pos-docs-assistant/index.db` (diabaikan git). Versi skema ada di `PRAGMA user_version = 2`; `meta.schema_version` berisi `2`. Rebuild menyiapkan file sementara, memeriksa FTS, lalu mengganti indeks lama setelah koneksi ditutup. Jika gagal sebelum penggantian, indeks lama dipertahankan. Semua potongan hasil rebuild harus disetujui ulang. Setiap koneksi mengaktifkan `PRAGMA foreign_keys = ON`.

Pengindeks hanya membaca Markdown di tingkat pertama `docs/`, tidak mengikuti symlink atau subfolder. Pemecahan bagian mendukung heading ATX (`#` sampai `######`), bukan Setext. Heading di dalam fenced code block tidak memecah bagian. Batas MVP: 100 dokumen, 1 MiB per berkas, total 10 MiB teks, 8.000 karakter per potongan, 2.000 karakter per pertanyaan. Potongan terlalu panjang ditolak, bukan dipotong diam-diam.

Perubahan teks, heading, asal potongan, versi masking, label sumber, atau hash membatalkan persetujuan menjadi `pending`. Peninjau harus memeriksa ulang sebelum mengubahnya menjadi `approved`.

## Batas keamanan dan kontrak aplikasi

Skema ini **tidak menjalankan masking** dan tidak dapat membuktikan isi kolom benar-benar aman. Aplikasi penulis database tetap dapat memasukkan teks asli atau memberi status `approved` yang salah. View bukan pembatas izin SQLite.

Alur aplikasi:

1. Baca sumber asli di luar repo, lakukan masking lokal pada isi, heading, dan metadata. Jangan simpan teks asli, pemetaan alias, kredensial, atau path asli di indeks maupun log.
2. Periksa hasil masking, termasuk rahasia bisnis dan identitas yang masih bisa disimpulkan dari konteks. Operator lokal yang berwenang menyetujui potongan secara manual.
3. Masking pertanyaan secara lokal. Jika masking atau pemeriksaan gagal, batalkan request, tanpa fallback ke teks asli.
4. Bentuk kueri FTS dari token yang di-quote dan di-escape, lalu bind parameter `:query` di `search.sql`; parameter SQL saja tidak menetralkan sintaks FTS.
5. Periksa ulang pertanyaan, sumber, dan status persetujuan tepat sebelum request. Kirim hanya pertanyaan hasil masking, ID, label aman, heading, dan teks yang disetujui. Tanpa sumber yang lolos, jangan panggil AI.

Integrasi lokal sudah diuji dengan respons tiruan. Akses model, kuota, kualitas jawaban, dan ketahanan model terhadap prompt injection belum diuji dengan API sungguhan. Validasi memastikan ID sumber berasal dari konteks yang dikirim, bukan membuktikan bahwa setiap klaim benar. Tetap gunakan data sintetis sampai evaluasi selesai.

Masking tidak otomatis membuat dokumen rahasia boleh dikirim ke cloud; penggunaan provider tetap memerlukan persetujuan dan ketentuan perlindungan data yang sesuai. SQLite ini tidak terenkripsi; batasi akses file, backup, dan file sementara. Penghapusan baris tidak menjamin bekas teks terhapus dari file atau backup.

Uji masker, CLI, dan skema tanpa jaringan atau data asli, dari root repo:

```powershell
python -B -m unittest discover -s pos-docs-assistant/eval -p "test_*.py"
```
