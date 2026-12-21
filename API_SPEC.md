# Kontrak backend panduan, SOP, dan shift

Seluruh endpoint berikut berada di `/api/v1` dan memerlukan `Authorization: Bearer <token>`. Respons mengikuti pembungkus API yang sudah ada: `success`, `message`, `data` pada sukses; `errors` untuk detail validasi. Nominal uang dikembalikan sebagai string dua desimal. ID adalah bilangan bulat positif. Endpoint yang sudah selesai ditandai `[READY]`.

## Migrasi dan perubahan checkout

`POST /sales` [READY]

Jalankan migrasi `0005_shifts_guides.sql` melalui mekanisme migrasi proyek pada deployment yang sudah dikonfigurasi. Migrasi menambahkan `shifts`, `sop_sources`, `sop_drafts`, `guides`, dan FK nullable `sales.shift_id`. Unique partial index membatasi satu shift terbuka per pengguna. Tidak ada backfill penjualan historis.

**Breaking change:** `POST /sales` sekarang menolak checkout dengan HTTP 409 bila pengguna login tidak mempunyai shift terbuka. Ini berlaku bagi cashier, owner, dan admin. Body checkout tetap sama; jangan mengirim user ID atau shift ID dari frontend. Server menetapkan shift pengguna login secara atomik dan respons penjualan menyertakan `shift_id`. Penjualan lama dapat memiliki `shift_id: null`.

Validasi produk, perhitungan total, kecukupan pembayaran, kembalian, dan audit checkout tetap dijalankan. Total shift adalah jumlah `sales.total` untuk penjualan tunai berstatus paid, bukan jumlah uang tender. Checkout tidak mengubah status meja.

Frontend di `web/` sudah terintegrasi dengan kontrak ini: semua peran membuka shift secara eksplisit sebelum checkout, halaman Meja dan Pembayaran menampilkan panduan sesuai peran, status meja diubah manual dengan konfirmasi (kasir hanya membaca), dan halaman Shift serta SOP (khusus owner/admin) tersedia. Verifikasi frontend memakai tes mocked dan build aman tanpa memuat `.env`; belum ada uji end-to-end terhadap backend dan database nyata.

## Sesi login dan logout

Jalankan juga migrasi `0006_sessions.sql`. Migrasi menambahkan tabel `sessions` (`token_hash` sebagai kunci utama, `user_id` dengan foreign key cascade, `expires_at`) beserta indeks `user_id` dan `expires_at`.

**Breaking change:** token yang diterbitkan sebelum migrasi belum memiliki baris sesi sehingga ditolak HTTP 401. Semua pengguna harus login ulang sekali setelah migrasi dan backend baru diterapkan. Token yang diterbitkan sejak migrasi memiliki ID unik; server hanya menyimpan digest SHA-256 token di `sessions`, bukan token mentah.

Setiap request terautentikasi memeriksa masa berlaku token, baris sesi, dan status pengguna aktif. Reset password lewat `cmd/seed` menghapus seluruh sesi pengguna tersebut dalam transaksi yang sama dengan perubahan hash password.

`POST /auth/logout` [READY]

Tidak memerlukan body. Sukses 200 dengan envelope standar tanpa field `data` (`success: true`, `message: "logout berhasil"`) dan token langsung tidak berlaku. Pemanggilan ulang dengan token yang sama menghasilkan 401. Frontend tetap membersihkan sesi lokal; bila pencabutan server gagal, pengguna diberi tahu bahwa sesi belum terkonfirmasi dicabut.

## Panduan kontekstual

`GET /guides?page=tables` atau `GET /guides?page=payment` [READY]

- Peran diambil dari akun login, bukan query/body. Query `role` tidak mengganti peran.
- `data`: `page`, `role`, `body`, `version`, `draft_id`.
- `version: 0` berarti panduan bawaan backend. Versi berikutnya berasal dari penerbitan manual.
- Cashier hanya memperoleh versi terbit untuk perannya. Tidak ada sumber, payload cloud, atau draf dalam respons ini.
- Frontend harus menampilkan `body` sebagai teks, bukan HTML mentah.

Halaman Meja tetap memakai kontrol status yang sudah ada untuk owner/admin. Cashier tidak memperoleh izin perubahan status. Tampilan kekurangan/kembalian sebelum pembayaran merupakan pekerjaan frontend; backend tetap menghitung ulang dan memvalidasi checkout.

## Shift

Cashier, owner, dan admin dapat membuka, meninjau, dan menutup **shift sendiri**. ID shift pengguna lain menghasilkan 404, termasuk bila pemanggil adalah owner/admin.

### Buka dan cari shift

`POST /shifts/open` [READY]

```json
{"confirm": true}
```

Sukses 201. Shift aktif lain milik pengguna yang sama menghasilkan 409. Tidak ada pembukaan otomatis ketika login atau checkout.

`GET /shifts/current` [READY]

Sukses 200 untuk shift aktif; 404 bila tidak ada. Total dihitung dari transaksi yang tersimpan. Pada shift terbuka, `counted_cash` bernilai nol sebagai nilai awal formulir, bukan hasil hitungan kasir. Gunakan endpoint preview untuk nominal yang dihitung.

### Pratinjau

`POST /shifts/:id/preview` [READY]

```json
{"counted_cash": "100000.00"}
```

`data` memuat:

- `id`, `user_id`, `revision`, `opened_at`, `closed_at`.
- `transaction_count`: jumlah penjualan paid pada shift.
- `cash_total`: total penjualan tunai, tidak termasuk modal awal/pengeluaran laci.
- `counted_cash`: nominal fisik hasil penjualan yang dimasukkan pengguna.
- `difference`: `counted_cash - cash_total`, boleh negatif.

Nominal wajib nonnegatif, maksimal dua desimal, dan kurang dari 10 pangkat 18. Kosong, bukan angka, dan pecahan melebihi dua desimal ditolak. Tidak ada pembulatan input tutup shift.

Preview tidak menyimpan nominal atau menutup shift. Pengguna boleh mengoreksi nominal dan meminta preview lagi. Pembatalan cukup dengan tidak memanggil close. Untuk shift yang sudah ditutup, preview mengembalikan laporan tersimpan tanpa mengubah nominalnya.

### Konfirmasi tutup

`POST /shifts/:id/close` [READY]

```json
{"revision": 3, "counted_cash": "100000.00", "confirm": true}
```

Gunakan revision dari preview yang baru ditinjau. Jangan mengisi revision secara perkiraan.

- Sukses 200: laporan disimpan pada shift, `closed_at` terisi.
- Jika penjualan baru mengubah revision, 409: minta preview terbaru dan konfirmasi ulang setelah ditinjau.
- Pengiriman ulang revision dan nominal yang sama setelah sukses mengembalikan laporan yang sama.
- Nominal atau revision berbeda setelah penutupan menghasilkan 409. Tidak ada endpoint membuka kembali atau mengedit laporan tertutup.
- Checkout dan close mengunci baris shift yang sama dalam transaksi PostgreSQL. Penjualan yang berhasil disimpan menaikkan revision dalam transaksi yang sama.

## SOP, khusus owner/admin

Tidak ada endpoint membaca berkas lokal, database transaksi, laporan, atau pelanggan untuk materi AI. Hanya teks SOP yang dipilih manusia. Jangan memasukkan data pelanggan, transaksi, laporan shift, atau kredensial ke alur ini.

### 1. Siapkan sumber lokal

`POST /sop/sources` [READY]

```json
{"text": "Periksa pesanan sebelum mengonfirmasi pembayaran.", "redact": [], "sop_only": true}
```

Sukses 201 mengembalikan `data.source` (`id`, `text`, `created_by`, `created_at`) dan `masking_version`. Teks mentah serta daftar redact tidak disimpan. `sop_only` merupakan pernyataan pengguna bahwa sumber hanya SOP yang diizinkan, bukan hasil klasifikasi otomatis.

Masker Go mengikuti aturan CLI Python: normalisasi Unicode NFKC, pembuangan karakter format, penolakan kontrol/kredensial yang dikenali, masking email, rangkaian minimal tujuh digit, dan nilai redact tanpa membedakan huruf besar/kecil. Nama dan rahasia kontekstual yang tidak cocok pola memerlukan redact serta pemeriksaan manusia. Masking bukan jaminan bahwa teks bebas data sensitif.

Batas: 20.000 karakter teks, maksimal 500 nilai redact, maksimal 256 karakter tiap nilai. Sumber immutable; buat sumber baru untuk koreksi.

`GET /sop/sources` [READY] mengembalikan maksimal 100 sumber terbaru. Tidak mengirim ke cloud.

### 2. Buat dan periksa payload

`POST /sop/drafts` [READY]

```json
{"page": "payment", "role": "cashier", "source_ids": [1]}
```

`page`: `tables` atau `payment`. `role`: `owner`, `admin`, atau `cashier`. Pilih 1 sampai 10 ID unik yang benar-benar ada. Total teks sumber maksimal 80.000 byte.

Sukses 201 mengembalikan draf berstatus `preview`:
`id`, `page`, `role`, `source_ids` (array), `payload` (string JSON lengkap yang akan dikirim), `body`, `status`, `revision`, `base_version`, `created_by`, `published_by`, `created_at`, `updated_at`.

Tampilkan sumber dan **seluruh payload**, termasuk instruksi tetap, sebelum meminta persetujuan. Belum ada request Gemini. Jangan parsing lalu merakit ulang string payload untuk konfirmasi; simpan string asli.

`GET /sop/drafts` [READY] mengembalikan maksimal 100 draf terbaru.
`GET /sop/drafts/:id` [READY] memuat satu draf dan revision terkini. Kedua endpoint hanya untuk owner/admin.

### 3. Konfirmasi pengiriman

`POST /sop/drafts/:id/generate` [READY]

Body wajib memuat:

- `revision`: revision preview yang ditinjau.
- `reviewed_payload`: string `payload` yang sama persis dari preview.
- `confirm_send: true`: tindakan eksplisit setelah pemeriksaan.
- `sop_only: true`: konfirmasi ulang bahwa seluruh materi yang dikirim hanya SOP yang diizinkan.

Payload berbeda, revision lama, atau draf bukan `preview` menghasilkan 409 tanpa pengiriman baru. Backend menandai `generating` sebelum satu request provider; request paralel/ulang tidak mengirim ulang.

Sukses 200 menghasilkan status `review`, belum terbit. Kegagalan menghasilkan 409 dengan pesan aman dan status `failed` bila penyimpanan tersedia. Tidak ada detail respons mentah, header, atau key dalam error.

Tidak ada retry/fallback otomatis. Setelah kegagalan, buat preview baru lalu tinjau dan konfirmasi lagi bila memang ingin mencoba. Jika proses berhenti saat `generating`, muat status lalu tolak draf tersebut secara manual sebelum membuat preview baru; server tidak mengulangi request yang hasilnya tidak diketahui.

### 4. Edit, tolak, dan terbitkan

`PUT /sop/drafts/:id` [READY]

```json
{"revision": 3, "body": "Periksa pesanan, terima tunai, lalu konfirmasi pembayaran."}
```

Draf `review` diperbarui dan revision bertambah. Mengedit draf `published` membuat **ID draf baru** berstatus `review`; panduan live dan draf terbit lama tetap utuh. Selalu gunakan ID/revision dari respons. Body dibatasi 20.000 karakter dan diperiksa masker lokal.

`POST /sop/drafts/:id/reject` [READY]

```json
{"revision": 3, "confirm": true}
```

Menolak preview, draf tinjauan, kegagalan, atau pekerjaan generating yang ditinggalkan. Jika request provider sudah dikirim, tindakan ini tidak menarik kembali data yang telah dikirim. Versi terbit tidak berubah.

`POST /sop/drafts/:id/publish` [READY]

```json
{"revision": 3, "confirm": true}
```

Hanya draf `review` dengan revision terkini yang dapat diterbitkan. Pemeriksaan sumber dan keputusan akhir merupakan kewenangan owner/admin. Penerbitan mengunci draf dan panduan target, menaikkan versi panduan, serta mencatat penerbit. Bila versi panduan berubah sejak draf dibuat, 409; buat draf berdasarkan versi terbaru dan tinjau ulang. Tidak ada overwrite diam-diam oleh draf lama.

## Konfigurasi dan privasi

- Runtime process environment: `GEMINI_API_KEY` dan opsi `GEMINI_MODEL`. Key tidak menjadi parameter URL, respons API, atau log.
- Token JWT berlaku default 120 menit; ubah lewat `JWT_TTL_MINUTES` bila perlu.
- Pengisian dotenv pada konfigurasi POS dibatasi pada `APP_ENV`, `PORT`, `DATABASE_URL`, `JWT_SECRET`, dan `JWT_TTL_MINUTES`. Konfigurasi Gemini tidak diambil dari dotenv.
- Client memakai satu request HTTPS, timeout 90 detik, tanpa proxy environment, redirect, tool model, retry, atau fallback. Respons dibatasi ukuran dan hanya teks model yang selesai normal dapat menjadi draf.
- Default model mengikuti client Python yang sudah ada. Ketersediaan model/kuota belum diuji ke layanan nyata.
- Sumber, draf, dan payload tersimpan hanya dapat dibaca owner/admin melalui API. CLI Python lama tidak diubah.
- Nominal uang hanya menerima angka desimal tanpa notasi eksponen, maksimal 20 digit di depan koma dan 8 digit di belakang koma. Input di luar format itu ditolak sebagai validasi, bukan diproses lebih lanjut.
- Batas beban: login 10/menit per IP, 60/menit global, maksimal 2 login bersamaan, dan maksimal 5 kali kredensial salah (email/password) per akun per 30 menit (kunci berupa digest email; error server atau penolakan non-kredensial tidak mengurangi jatah, dan login berhasil mengatur ulang hitungan akun); generate SOP maksimal 1 proses aktif per pengguna, 5/menit per pengguna, 20/menit global, dan maksimal 2 bersamaan; `/health` 120/menit global dan maksimal 2 bersamaan; seluruh `/api/v1` tetap 240/menit per IP. Kelebihan mengembalikan 429 dengan `Retry-After`. Batas disimpan di memori per proses.
- Log query GORM dimatikan. Error driver database diganti pesan umum sebelum dicatat ke log aplikasi, dan detail error internal tidak dikirim ke client.

## Verifikasi dan batas yang belum diuji

Tes unit juga mencakup validasi nominal, batas login per akun, batas satu generate aktif per pengguna, pencabutan sesi, sanitasi error database, dan penguncian owner terakhir dengan driver database palsu. Jalankan `go test ./...`, `go build ./...`, dan `go vet ./...`.

Tes PostgreSQL opt-in:

```text
go test -tags=integration ./internal/repository -run TestOperationsPostgres -v -count=1
```

Tes ini membuat container PostgreSQL sementara yang hanya terikat ke loopback lalu menghapus container tersebut. Tidak menerima DSN dari environment, tidak memakai Docker Compose, dan tidak menyentuh database existing. Mencakup migrasi `0001` sampai `0006`, shift unik, checkout/close bersamaan, rollback, revision stale, nominal exact, idempotensi, pembuatan dan pencabutan sesi (logout dan reset password), perlombaan menonaktifkan dua owner terakhir, publikasi bersaing, serta akses cashier.

Tes ini lulus terhadap container PostgreSQL sementara. Koneksi HTTPS Caddy juga diuji lokal memakai sertifikat internal Caddy dan API tiruan untuk proxy `/api`, `/health`, fallback SPA, dan header keamanan frontend; akses dari perangkat kasir/LAN dengan sertifikat tepercaya belum diuji. Tidak ada request Gemini nyata.

Verifikasi frontend (dari `web/`):

```text
npm test
npm run build
```

`npm test` menjalankan 39 tes Vitest dengan `fetch` tiruan dan data sintetis untuk API client, validasi nominal/redaksi, format uang, sesi memori dan logout, gate shift dan konfirmasi pembayaran, alur pratinjau/tutup shift (stale 409 dan respons hilang), panduan, status meja per peran, serta alur SOP (masking, payload asli, consent generate, edit draf terbit, publish konflik, dan blokir akses kasir). `npm run build` menjalankan `tsc --noEmit` lalu build Vite programatik lewat `scripts/build-safe.mjs` dengan `configFile: false`, `envDir: false`, dan `envFile: false`. Tes dan build tidak memuat berkas `.env`, tidak menjalankan backend/database, dan belum merupakan uji end-to-end terhadap server nyata.
