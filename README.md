# POS REST API + Asisten Dokumentasi POS (Golang + Gin + PostgreSQL + Gemini)

Proyek ini berisi dua bagian yang berjalan terpisah:

- **POS Kopi Senja**: REST API Go + Gin + PostgreSQL dengan frontend kasir React + Vite di `web/`. Fase 1 sampai 7 sudah jalan: server, PostgreSQL, migrasi, CRUD kategori dan produk, login JWT, pembatasan role, checkout tunai, riwayat transaksi, ringkasan dashboard, dan pengaturan status meja manual.
- **Asisten Dokumentasi POS**: CLI Python di `pos-docs-assistant/` untuk menjawab pertanyaan tentang POS berdasarkan dokumen Markdown yang sudah diperiksa. Pencarian dan masking berjalan lokal (SQLite FTS5), lalu hanya potongan berstatus `approved` yang dikirim ke Gemini (`gemini-3.8-flash`). Asisten tidak mengakses database transaksi atau endpoint POS.

Panduan instalasi lengkap dari nol (POS + konfigurasi AI): [`PANDUAN_INSTALASI.md`](PANDUAN_INSTALASI.md). Acuan asisten: [`PRD_POS_REST_API.md`](PRD_POS_REST_API.md). Detail skema, masking, dan batas keamanan asisten: [`pos-docs-assistant/README.md`](pos-docs-assistant/README.md).

## Yang sudah ada

- Module Go `pos-api` dengan Gin v1.12, GORM v1.31, driver PostgreSQL, dan godotenv.
- Konfigurasi lewat `.env`, gagal cepat kalau `DATABASE_URL` atau `JWT_SECRET` belum diisi.
- Koneksi database dengan connection pool dan ping saat start.
- `GET /health` yang benar-benar mengecek database (200 sehat, 503 kalau DB mati).
- Format response seragam `{success, message, data, errors}`.
- Migrasi SQL yang di-embed ke binary dan dijalankan berurutan lewat `cmd/migrate`.
- CRUD kategori dan produk dengan validasi, pagination, pencarian, dan filter.
- Uang disimpan sebagai `NUMERIC(12,2)` dan dikirim sebagai string, bukan float.
- Login email + password (Argon2id), token JWT dengan sesi yang tersimpan sebagai digest di tabel `sessions`, dan role `owner`, `admin`, `cashier`.
- Middleware auth memuat ulang pengguna dari database dan memeriksa sesi aktif, jadi akun nonaktif, sesi yang di-logout, atau password yang di-reset langsung kehilangan akses.
- Checkout tunai menyimpan header, item, pembayaran, dan audit log dalam satu transaksi database.
- Riwayat transaksi tidak punya endpoint hapus; nomor invoice memakai sequence agar unik saat checkout bersamaan.
- Ringkasan dashboard menghitung penjualan sungguhan per hari, produk terlaris, dan transaksi terbaru.
- Tabel meja menyimpan status manual `available`, `booked`, `maintenance`, dan `billed`; status tidak berubah otomatis dari transaksi.
- Stok produk dihapus dari skema, API, dan tampilan. Produk selalu bisa dipesan; pengaturan stok dilakukan di luar aplikasi.
- `docker-compose.yml` untuk PostgreSQL 18.
- Graceful shutdown.
- Frontend kasir React + Vite di `web/`: login ke API, katalog dari database, meja dari database, keranjang, pembayaran tunai, struk, dan riwayat dengan log.
- Lapisan keamanan API: security header, batas body, rate dan concurrency limit login/SOP/health, validasi nominal ketat, sanitasi log database, timeout HTTP server, serta rate limit memakai IP koneksi langsung.
- Asisten dokumentasi AI di `pos-docs-assistant/`: indeks lokal SQLite FTS5 (skema v2), masking lokal, alur review `pending`/`approved`/`blocked`, dan klien Gemini tanpa retry/fallback otomatis.
- CLI asisten: `index` (bangun indeks), `review` (setujui/blokir potongan), `ask` (pratinjau lokal, kirim hanya dengan `--send` dan konfirmasi `KIRIM`), serta `smoke` (tes koneksi dengan prompt sintetis).
- Hanya potongan `approved` yang boleh dikirim ke Gemini. Masking lokal mengganti email, angka minimal 7 digit, dan nilai `redact` dengan `[DISAMARKAN]`; pola kredensial yang dikenali ditolak.
- 48 tes Python lulus memakai data sintetis dan provider tiruan (tanpa jaringan); `go test ./...` lulus.

## Struktur

```
golang_RestApi/
├── cmd/
│   ├── api/main.go              wiring: config, database, router, shutdown
│   ├── migrate/main.go          menjalankan migrasi SQL
│   └── seed/main.go             membuat akun owner, katalog, dan meja awal
├── internal/
│   ├── apperr/                  error bertipe untuk handler
│   ├── config/config.go         baca env, validasi
│   ├── database/                koneksi, pool, ping, close, runner migrasi
│   ├── dto/                     bentuk request, response, dan tipe uang
│   ├── handler/                 binding, validasi pesan, handler per resource
│   ├── middleware/              auth JWT, role, batas body, header, rate limit
│   ├── model/                   entitas database
│   ├── repository/              query database
│   ├── response/                envelope JSON sukses dan error
│   ├── routes/routes.go         pendaftaran endpoint dan pembagian akses
│   ├── security/                hash Argon2id dan token JWT
│   └── service/                 aturan bisnis
├── web/                         frontend kasir React + Vite
│   ├── src/pages/               satu file per layar
│   ├── src/components/          layout, panel pesanan, komponen kecil
│   ├── src/lib/                 klien API, tipe, format uang dan waktu
│   ├── src/store/pos.tsx        sesi, katalog, meja, keranjang, dan struk
│   └── src/styles.css           seluruh tampilan
├── pos-docs-assistant/          asisten dokumentasi AI (Python, tanpa dependensi)
│   ├── src/                     CLI assistant, klien Gemini, masker, skema dan query SQL
│   ├── docs/                    salinan dokumen yang sudah diperiksa dan dimasking
│   └── eval/                    tes, aturan sintetis, pertanyaan contoh
├── migrations/                  file SQL + embed
├── docker-compose.yml
├── PANDUAN_INSTALASI.md         panduan instalasi lengkap POS + asisten AI
├── PRD_POS_REST_API.md          PRD asisten dokumentasi
├── .env.example
└── go.mod
```

## Menjalankan

Panduan langkah demi langkah lengkap ada di [`PANDUAN_INSTALASI.md`](PANDUAN_INSTALASI.md). Ringkasnya untuk POS:

1. Siapkan `.env` dari contoh, lalu isi password dan `JWT_SECRET`:

   ```powershell
   Copy-Item .env.example .env
   ```

   `POSTGRES_PASSWORD` dan password di `DATABASE_URL` harus sama, karena satu
   `.env` dipakai oleh aplikasi dan oleh Docker Compose. Buat `JWT_SECRET`
   acak minimal 32 karakter, misalnya:

   ```powershell
   $rng = New-Object Security.Cryptography.RNGCryptoServiceProvider
   $b = New-Object byte[] 32; $rng.GetBytes($b); [Convert]::ToBase64String($b)
   ```

2. Nyalakan PostgreSQL:

   ```powershell
   docker compose up -d
   ```

3. Jalankan migrasi:

   ```powershell
   go run ./cmd/migrate
   ```

   Migrasi `0006_sessions.sql` menambah tabel `sessions`. Setelah backend baru
   berjalan, token lama yang belum punya baris sesi ditolak sehingga semua
   pengguna perlu login ulang sekali.

4. Buat akun owner pertama. Isi `SEED_OWNER_EMAIL` dan `SEED_OWNER_PASSWORD` di
   `.env` (minimal 8 karakter), lalu:

   ```powershell
   go run ./cmd/seed
   ```

   Perintah ini aman diulang. Kalau email sudah terdaftar, data lain dilewati;
   password owner diselaraskan dengan `SEED_OWNER_PASSWORD` bila berbeda dan
   seluruh sesi login owner tersebut dicabut. Langkah ini satu-satunya cara memulihkan akun owner, karena tidak ada
   endpoint ganti password. Seed juga mengisi kategori, 12 produk contoh, dan
   12 meja bila datanya belum ada. Status meja tidak diubah setelah dibuat.

5. Jalankan server:

   ```powershell
   go run ./cmd/api
   ```

6. Uji:

   ```powershell
   curl.exe http://127.0.0.1:8080/health
   ```

   ```json
   {"success":true,"message":"server sehat","data":{"database":"ok","time":"2026-12-12T15:34:34Z"}}
   ```

   Kalau PostgreSQL dimatikan, endpoint yang sama mengembalikan `503`:

   ```json
   {"success":false,"message":"database tidak dapat dijangkau"}
   ```

## Endpoint

Semua endpoint di bawah `/api/v1`, kecuali `/health`.

| Method | Endpoint                | Akses              |
| ------ | ----------------------- | ------------------ |
| POST   | `/auth/login`           | Public             |
| POST   | `/auth/logout`          | Authenticated      |
| GET    | `/users`                | Owner              |
| POST   | `/users`                | Owner              |
| PATCH  | `/users/:id/status`     | Owner              |
| GET    | `/categories`           | Authenticated      |
| GET    | `/categories/:id`       | Authenticated      |
| POST   | `/categories`           | Owner/Admin        |
| PUT    | `/categories/:id`       | Owner/Admin        |
| DELETE | `/categories/:id`       | Owner/Admin        |
| GET    | `/products`             | Authenticated      |
| GET    | `/products/:id`         | Authenticated      |
| POST   | `/products`             | Owner/Admin        |
| PUT    | `/products/:id`         | Owner/Admin        |
| DELETE | `/products/:id`         | Owner/Admin        |
| GET    | `/tables`               | Authenticated      |
| PATCH  | `/tables/:id/status`    | Owner/Admin        |
| GET    | `/guides`               | Authenticated      |
| POST   | `/sales`                | Authenticated      |
| GET    | `/sales`                | Authenticated      |
| GET    | `/sales/:id`            | Authenticated      |
| GET    | `/reports/summary`      | Authenticated      |
| POST   | `/shifts/open`          | Authenticated      |
| GET    | `/shifts/current`       | Authenticated      |
| POST   | `/shifts/:id/preview`   | Authenticated      |
| POST   | `/shifts/:id/close`     | Authenticated      |
| POST   | `/sop/sources`          | Owner/Admin        |
| GET    | `/sop/sources`          | Owner/Admin        |
| POST   | `/sop/drafts`           | Owner/Admin        |
| GET    | `/sop/drafts`           | Owner/Admin        |
| GET    | `/sop/drafts/:id`       | Owner/Admin        |
| POST   | `/sop/drafts/:id/generate` | Owner/Admin     |
| PUT    | `/sop/drafts/:id`       | Owner/Admin        |
| POST   | `/sop/drafts/:id/reject` | Owner/Admin       |
| POST   | `/sop/drafts/:id/publish` | Owner/Admin      |

Kontrak rinci panduan, shift, SOP, dan logout ada di `API_SPEC.md`. Endpoint shift hanya dapat mengakses shift milik akun login.

Catatan perilaku:

- `DELETE /products/:id` menonaktifkan produk (`is_active=false`), tidak menghapus baris.
- `DELETE /categories/:id` ditolak `409` kalau masih ada produk di kategori itu.
- Nama kategori unik tanpa peduli huruf besar/kecil; SKU juga unik.
- `PATCH /tables/:id/status` hanya menerima `available`, `booked`, `maintenance`, atau `billed`. Status diisi manual dan tidak berubah otomatis saat checkout.
- Tidak ada kolom stok. `POST /sales` tidak mengecek atau mengurangi stok.
- `PATCH /users/:id/status` tidak boleh menonaktifkan akun sendiri, dan harus
  selalu tersisa minimal satu owner aktif.
- `GET /products` menerima `search`, `category_id`, `is_active`, `page`, `limit`.
- Response daftar memakai bentuk `{"items": [...], "meta": {...}}`.

Contoh ubah status meja:

```powershell
curl.exe -X PATCH http://127.0.0.1:8080/api/v1/tables/1/status `
  -H "Authorization: Bearer TOKEN_DARI_LOGIN" `
  -H "Content-Type: application/json" `
  -d '{\"status\":\"maintenance\"}'
```

### Transaksi

`POST /sales` menerima:

```json
{
  "table_label": "Meja 07",
  "paid_amount": 100000,
  "items": [
    { "product_id": 4, "quantity": 2, "note": "less sugar" },
    { "product_id": 10, "quantity": 1 }
  ]
}
```

Harga, nama, dan SKU diambil dari database saat checkout, bukan dari client.
Total dan kembalian dihitung server. Satu request menyimpan `sales`,
`sale_items`, `payments`, dan satu baris `audit_logs` dalam transaksi database.

- `GET /sales` menerima `search`, `date_from`, `date_to` (`YYYY-MM-DD`), `status`,
  `page`, dan `limit`.
- `GET /sales/:id` mengembalikan detail transaksi beserta `logs`.
- Tidak ada `DELETE /sales`. Riwayat transaksi bersifat permanen.
- `GET /reports/summary?days=7` mengembalikan total harian, total hari ini,
  produk terlaris, transaksi terbaru, dan jumlah produk aktif.

Contoh login:

```powershell
curl.exe -X POST http://127.0.0.1:8080/api/v1/auth/login `
  -H "Content-Type: application/json" `
  -d '{\"email\":\"owner@kopisenja.test\",\"password\":\"ISI_PASSWORD_DARI_ENV\"}'
```

Lalu kirim token ke endpoint lain:

```powershell
curl.exe http://127.0.0.1:8080/api/v1/products `
  -H "Authorization: Bearer TOKEN_DARI_LOGIN"
```

Kesalahan validasi memakai bentuk yang sama:

```json
{"success":false,"message":"validasi gagal","errors":[{"field":"price","message":"harga tidak boleh negatif"}]}
```

## Frontend kasir

```powershell
cd web
npm install
npm run dev
```

Buka `http://localhost:5173`. Layar: masuk, beranda, pesanan, meja,
pembayaran, shift, struk, dan SOP (khusus owner/admin). Alurnya bisa diklik
penuh: masuk, buka shift, pilih produk, pilih meja, bayar tunai, lihat struk;
owner/admin juga dapat mengubah status meja dengan konfirmasi, menutup shift
dengan pratinjau, dan mengelola draf SOP. Detail frontend ada di `web/README.md`.

Catatan isinya:

- Login memakai `POST /auth/login`. Token hanya disimpan di memori React dan
  dikirim sebagai `Authorization: Bearer` pada setiap request. Memuat ulang
  halaman berarti harus login lagi. Logout memanggil `POST /auth/logout` untuk
  mencabut sesi di server; sisa sesi lama di `localStorage` dibersihkan dan
  tidak pernah dibaca kembali.
- Produk dan kategori diambil dari database. Kalau katalog gagal dimuat,
  halaman pesanan menampilkan pesan dan tombol coba lagi.
- Pembayaran memanggil `POST /sales` dan mensyaratkan shift terbuka milik akun
  login untuk semua peran. Server menghitung ulang total, jadi angka di
  keranjang hanya untuk tampilan. Pengguna melihat kekurangan/kembalian dan
  mencentang konfirmasi manual sebelum membayar. Setelah sukses, keranjang
  dikosongkan dan checkout tidak mengubah status meja.
- Halaman struk menampilkan struk terakhir dan riwayat 10 transaksi terbaru.
  Klik satu baris untuk melihat item dan log transaksi.
- Daftar meja diambil dari `GET /tables`. Owner dan admin memilih status baru
  lalu mengonfirmasinya sebelum disimpan; kasir hanya melihat statusnya.
- Halaman Shift menangani buka shift eksplisit, pratinjau uang fisik, koreksi
  nominal, tutup shift dengan konfirmasi, konflik revision 409, dan respons
  hilang tanpa retry otomatis. Halaman SOP hanya untuk owner/admin.
- Keranjang disimpan di memori React, bukan `localStorage`. Menekan F5
  mengosongkan keranjang.
- Pajak, diskon, dan metode selain tunai sengaja tidak ada, sesuai batas MVP
  POS.
- `npm run build` menjalankan `tsc --noEmit` lalu `scripts/build-safe.mjs`
  (build Vite programatik tanpa memuat `.env`) dan menghasilkan `web/dist`.
  Di dev, `/api` diteruskan ke `127.0.0.1:8080` lewat `vite.config.ts`.

### Akses HTTPS

API Go hanya mendengarkan di `127.0.0.1`. Untuk menyajikan build melalui
HTTPS, jalankan `caddy run --config Caddyfile` dari root repo di mesin yang
sama dengan API. Buka `https://localhost`. Caddy menyajikan `web/dist` dengan
CSP dan meneruskan `/api` serta `/health` ke port `8080`. Jika port API
diubah, sesuaikan target proxy.

Untuk akses LAN, ganti `localhost` di `Caddyfile` dengan nama host yang
bisa dijangkau klien dan gunakan sertifikat yang dipercaya di perangkat
kasir. Pertahankan API di loopback. Caddy dan Vite memakai satu koneksi
lokal ke API, sehingga batas per IP berlaku bersama bagi klien di balik
proxy.

## Asisten Dokumentasi POS (AI)

CLI di `pos-docs-assistant/` menjawab pertanyaan tentang POS berdasarkan dokumen Markdown yang sudah diperiksa di `pos-docs-assistant/docs/`. Pencarian dan masking berjalan lokal; Gemini hanya merangkai jawaban dari potongan yang disetujui. Cukup Python 3.10+ dengan SQLite FTS5, tanpa dependensi pip. Jalankan semua perintah dari root repo.

1. Setel API key di terminal PowerShell yang menjalankan CLI. Key hanya dibaca dari environment variable saat runtime; CLI **tidak** membaca `.env`. Jangan tulis nilainya di repo atau argumen terminal:

   ```powershell
   $secret = Read-Host "Gemini API key" -AsSecureString
   $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new("", $secret).Password
   $env:GEMINI_MODEL = "gemini-3.8-flash"
   Remove-Variable secret
   ```

   `GEMINI_MODEL` default-nya `gemini-3.8-flash`. Cek isi tanpa menampilkan nilai: `if ($env:GEMINI_API_KEY) { "kunci terisi" } else { "kunci kosong" }`.

2. Tes koneksi (opsional, mengirim prompt sintetis `Balas hanya dengan OK.`):

   ```powershell
   python -B pos-docs-assistant/src/assistant.py smoke --send
   ```

   Ketik `KIRIM`. Tidak ada dokumen yang dikirim.

3. Bangun indeks lokal, lalu setujui potongan:

   ```powershell
   python -B pos-docs-assistant/src/assistant.py index --rules pos-docs-assistant/eval/rules.synthetic.json
   python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json
   python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json --id 1
   ```

   Contoh `docs/pos-ringkas.md` menghasilkan tiga potongan `pending`. Periksa tiap potongan lalu ketik `SETUJUI` (boleh dikirim ke AI) atau `BLOKIR`. Rebuild mengganti seluruh indeks dan menghapus semua persetujuan.

4. Pratinjau tanpa jaringan, lalu kirim setelah memeriksa:

   ```powershell
   python -B pos-docs-assistant/src/assistant.py ask --rules pos-docs-assistant/eval/rules.synthetic.json --question-file pos-docs-assistant/eval/question.synthetic.txt
   python -B pos-docs-assistant/src/assistant.py ask --rules pos-docs-assistant/eval/rules.synthetic.json --question-file pos-docs-assistant/eval/question.synthetic.txt --send
   ```

   Dengan `--send`, CLI menampilkan pertanyaan dan sumber lalu meminta konfirmasi `KIRIM` sebelum satu request ke Gemini. Tanpa `--send`, tanpa konfirmasi, atau saat tidak ada potongan `approved`, tidak ada request.

Aturan penting:

- Hanya potongan `approved` yang boleh dikirim ke AI; `pending` dan `blocked` tidak. Tanpa hasil pencarian yang disetujui, CLI menjawab `Tidak ditemukan di dokumentasi.` tanpa memanggil Gemini.
- Masking lokal mengganti email, rangkaian minimal 7 digit, dan nilai `redact` dengan `[DISAMARKAN]`. Pola kredensial yang dikenali ditolak. Tidak ada auto-approval.
- Untuk dokumen sendiri: simpan dokumen asli dan aturan di folder lokal di luar repo, jalankan `src/mask.py`, periksa hasilnya, salin hanya `masked_text` yang aman ke `pos-docs-assistant/docs/<nama-aman>.md`, lalu `index` dan review ulang. Jangan masukkan data pelanggan asli ke repo, indeks, atau request.
- Klien memakai timeout 90 detik, tanpa retry atau fallback otomatis. Error autentikasi, model tidak tersedia, kuota habis, timeout, atau ID sumber palsu ditampilkan tanpa body respons mentah. Akses model dan Free Tier mengikuti akun Google yang dipakai.
- `index.db` dan `.env` diabaikan git. Jangan jalankan `index` bersamaan dengan `review`/`ask`.

Detail skema indeks, aturan masking, dan batas keamanan: [`pos-docs-assistant/README.md`](pos-docs-assistant/README.md).

## Alur request

```
client -> routes -> middleware -> handler -> service -> repository -> GORM -> PostgreSQL
```

Aturan yang dipegang sejak awal:

1. Handler tidak menyentuh database, hanya memanggil service.
2. Service tidak menerima `*gin.Context`, jadi bisa dites tanpa HTTP.
3. Repository yang tahu query, bukan handler.
4. Response ke client lewat `internal/response`, supaya bentuknya konsisten.
5. Error database dicatat secara umum di server tanpa parameter query, nama pengguna, atau isi data; detail error driver tidak dikirim ke client.
6. Batas ukuran body dipasang di grup `/api/v1`, sebelum handler membaca isinya.

## Keamanan

- Password disimpan sebagai Argon2id dengan salt acak. Login memakai pesan yang sama untuk email tidak terdaftar dan password salah.
- Token JWT HS256 memeriksa algoritma, issuer, waktu terbit, dan waktu kedaluwarsa. Masa berlaku default 120 menit dan dapat diatur lewat `JWT_TTL_MINUTES`. Setiap request juga memeriksa baris sesi aktif dan memuat ulang pengguna dari database, jadi akun nonaktif, sesi yang di-logout, atau password yang di-reset langsung ditolak. Tabel `sessions` hanya menyimpan digest SHA-256 token dan dibersihkan saat logout, reset password, atau login berikutnya.
- Rate limit disimpan di memori per proses: login 10 percobaan per menit per IP, 60 per menit global, maksimal 2 login bersamaan, dan maksimal 5 kali kredensial salah (email/password) per akun (dikunci berdasarkan digest email) per 30 menit; error server atau penolakan non-kredensial tidak mengurangi jatah, dan login berhasil mengatur ulang hitungan akun. Generate SOP dibatasi 1 proses aktif per pengguna, 5 request per menit per pengguna, 20 per menit global, dan maksimal 2 bersamaan. `/health` 120 per menit global dan maksimal 2 bersamaan; seluruh `/api/v1` 240 request per menit per IP. Kelebihan mengembalikan `429` dan header `Retry-After`.
- Nominal uang hanya menerima format desimal terbatas tanpa notasi eksponen; validasi dilakukan sebelum pembulatan. Log query GORM dimatikan dan error driver database disanitasi sebelum dicatat.
- Respons API memakai `Content-Security-Policy: default-src 'none'`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, dan `Cache-Control: no-store`. HSTS hanya aktif saat `APP_ENV=production`.
- Body request dibatasi 1 MB; server memakai `ReadHeaderTimeout`, `ReadTimeout`, `WriteTimeout`, `IdleTimeout`, dan `MaxHeaderBytes`.
- Tidak ada CORS terbuka. Frontend memakai origin yang sama atau proxy Vite/Caddy.
- API hanya mendengarkan di `127.0.0.1`. Rate limit memakai alamat koneksi langsung; header `X-Forwarded-For` dari klien tidak dipercaya. Untuk akses lewat jaringan, gunakan `Caddyfile` atau reverse proxy TLS lain.
- Token frontend disimpan di memori, bukan `localStorage`. Jika ada XSS selama halaman terbuka, token tetap bisa dibaca skrip; karena itu build produksi disajikan Caddy dengan CSP ketat. Cookie `HttpOnly` beserta proteksi CSRF dapat dipertimbangkan sebagai langkah berikutnya.

## Pengujian

Dari root repo:

```powershell
go test ./...
python -B -W error::ResourceWarning -m unittest discover -s pos-docs-assistant/eval -p "test_*.py"
```

Tes Python berjumlah 48 dan memakai data sintetis serta provider tiruan, tidak menghubungi Gemini. Tes frontend (`cd web` lalu `npm test`) berjumlah 39 dan memakai `fetch` tiruan. Build frontend diuji dengan `cd web` lalu `npm run build` (build aman tanpa memuat `.env`). Uji integrasi PostgreSQL memakai container sementara:

```powershell
go test -tags=integration ./internal/repository -run TestOperationsPostgres -v -count=1
```

## Catatan Windows

- Simpan `.env` tanpa BOM. PowerShell 5.1 menambahkan BOM pada `Set-Content -Encoding utf8`,
  dan godotenv akan gagal membaca file itu. Kalau ragu, cek tiga byte pertama:
  harus `41 50 50` (teks `APP`), bukan `EF BB BF`.
- Kalau `go` menolak menulis cache karena `Access is denied`, arahkan `GOPATH`
  ke folder yang bisa ditulis, misalnya `%LOCALAPPDATA%\go`.
- CLI asisten tidak membaca `.env`; setel `GEMINI_API_KEY` dan `GEMINI_MODEL` di environment terminal yang menjalankan perintah. Key yang disetel di terminal lain tidak terbaca.

## Langkah berikutnya

POS:

1. Fase 8: test dan dokumentasi Swagger.
2. Fase 9: Docker image untuk aplikasi.

Roadmap POS yang sudah selesai: Fase 2 (model, DTO, repository, service, CRUD kategori dan produk), Fase 3 (migration dan constraint database), Fase 4 (login, JWT, role, middleware otorisasi), Fase 6 (checkout dengan transaksi database), dan Fase 7 (riwayat transaksi dan laporan harian). Fase 5 (stok) dibatalkan atas permintaan: stok dihapus dari produk.

Asisten Dokumentasi POS:

1. Uji `smoke --send` ke Gemini sudah berhasil dengan prompt sintetis.
2. Lanjutkan evaluasi `ask --send` dengan pertanyaan sintetis serta kasus di `PRD_POS_REST_API.md` memakai kuota Free Tier yang tersedia.
3. Kualitas jawaban, ketahanan terhadap prompt injection, dan perilaku batas kuota masih perlu diuji dengan API sungguhan.
