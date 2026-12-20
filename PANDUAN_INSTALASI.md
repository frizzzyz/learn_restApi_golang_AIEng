# Panduan Instalasi POS Kopi Senja + Asisten Dokumentasi AI

Panduan dari nol untuk Windows PowerShell. Ada dua bagian:

- **POS**: API Go + Gin, PostgreSQL, dan frontend React di `web/`.
- **Asisten Dokumentasi AI**: CLI Python lokal (SQLite FTS5) + Gemini di `pos-docs-assistant/`.

Jalankan semua perintah dari root repo (`golang_RestApi`), kecuali yang ditandai pindah folder.

## Prasyarat

- Git
- Go 1.27.4 atau lebih baru (sesuai `go.mod`; teruji dengan Go 1.27.4)
- Docker dengan Compose (PostgreSQL 18 lewat `docker-compose.yml`; teruji Docker 29.2.1)
- Node.js + npm untuk frontend (teruji Node 24.22.1)
- Python 3.10+ dengan SQLite FTS5 untuk asisten (teruji Python 3.13.7). Tidak ada dependensi pip tambahan.
- API key Gemini dari akun yang punya akses ke model. Free Tier mengikuti akun Google kamu; kode tidak menjamin tagihan gratis.

## 1. Ambil kode

```powershell
git clone https://github.com/frizzzyz/learn_restApi_golang.git golang_RestApi
cd golang_RestApi
```

## 2. Konfigurasi POS (`.env`)

```powershell
Copy-Item .env.example .env
```

Edit `.env`, minimal isi:

- `POSTGRES_PASSWORD`: password database. Harus sama dengan password di `DATABASE_URL`.
- `DATABASE_URL`: contoh `postgres://pos:PASSWORD_KAMU@127.0.0.1:5432/pos?sslmode=disable`, ganti `PASSWORD_KAMU` dengan nilai `POSTGRES_PASSWORD`.
- `JWT_SECRET`: string acak minimal 32 karakter.
- `SEED_OWNER_EMAIL` dan `SEED_OWNER_PASSWORD` (minimal 8 karakter): akun owner pertama.

Buat `JWT_SECRET` acak:

```powershell
$rng = New-Object Security.Cryptography.RNGCryptoServiceProvider
$b = New-Object byte[] 32; $rng.GetBytes($b); [Convert]::ToBase64String($b)
```

Catatan:

- `.env` sudah diabaikan git, jangan di-commit.
- Simpan `.env` tanpa BOM. PowerShell 5.1 menambahkan BOM saat `Set-Content -Encoding utf8`; godotenv bisa gagal membacanya.
- Jangan taruh `GEMINI_API_KEY` di `.env` untuk CLI asisten: CLI tidak membaca `.env` (lihat langkah 5).

## 3. Database, migrasi, seed, dan API

Dari root repo:

```powershell
docker compose up -d
go run ./cmd/migrate
go run ./cmd/seed
go run ./cmd/api
```

`go run ./cmd/api` menahan terminal. Buka terminal PowerShell kedua, lalu cek dari root repo:

```powershell
curl.exe http://127.0.0.1:8080/health
```

Seharusnya muncul `"success":true` dengan `"database":"ok"`.

- `go run ./cmd/seed` aman diulang. Jika database sudah ada, data lain dilewati dan password owner diselaraskan dengan `SEED_OWNER_PASSWORD`.
- Jika `/health` mengembalikan `503`, database belum siap atau kredensial salah. Cek `docker compose ps` dan pastikan password di `DATABASE_URL` sama dengan `POSTGRES_PASSWORD`.

## 4. Frontend kasir

Di terminal baru:

```powershell
cd web
npm install
npm run dev
```

Buka `http://localhost:5173`, lalu login dengan `SEED_OWNER_EMAIL` dan `SEED_OWNER_PASSWORD` dari `.env`. Pastikan API di `127.0.0.1:8080` sedang berjalan karena Vite meneruskan `/api` ke sana.

Untuk build produksi: `npm run build` (hasil di `web/dist`).

## 5. Asisten Dokumentasi AI (Gemini)

Kembali ke root repo. Bagian ini tidak butuh `go run`; cukup Python.

### 5.1 Setel API key di terminal yang menjalankan CLI

Key hanya dibaca dari environment variable saat perintah dijalankan. Key yang disetel di terminal lain tidak terbaca.

```powershell
$secret = Read-Host "Gemini API key" -AsSecureString
$env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new("", $secret).Password
$env:GEMINI_MODEL = "gemini-3.8-flash"
Remove-Variable secret
```

Cek tanpa menampilkan nilainya:

```powershell
if ($env:GEMINI_API_KEY) { "kunci terisi" } else { "kunci kosong" }
```

`GEMINI_MODEL` default-nya `gemini-3.8-flash`; isi hanya jika ingin memakai model lain yang tersedia di akunmu (format `gemini-...`).

Opsional agar tidak perlu disetel ulang setiap terminal baru (nilai key tersimpan plaintext di profil Windows; lewati jika tidak nyaman):

```powershell
[Environment]::SetEnvironmentVariable("GEMINI_API_KEY", $env:GEMINI_API_KEY, "User")
[Environment]::SetEnvironmentVariable("GEMINI_MODEL", $env:GEMINI_MODEL, "User")
```

Tutup lalu buka terminal baru setelah menjalankan perintah itu.

### 5.2 Tes koneksi (opsional, mengirim ke cloud)

```powershell
python -B pos-docs-assistant/src/assistant.py smoke --send
```

Ketik `KIRIM`. Hanya mengirim prompt tetap `Balas hanya dengan OK.`; tidak ada dokumen yang dikirim. Kalau berhasil, tercetak `OK`.

### 5.3 Bangun indeks lokal

Masih dari root repo:

```powershell
python -B pos-docs-assistant/src/assistant.py index --rules pos-docs-assistant/eval/rules.synthetic.json
```

Perintah ini offline. Indeks dibuat di `pos-docs-assistant/index.db`, semua potongan berstatus `pending`. Rebuild mengganti seluruh indeks dan menghapus persetujuan lama.

### 5.4 Setujui potongan dokumen

Lihat daftar ID:

```powershell
python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json
```

Periksa satu per satu (contoh untuk ID 1, 2, 3):

```powershell
python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json --id 1
python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json --id 2
python -B pos-docs-assistant/src/assistant.py review --rules pos-docs-assistant/eval/rules.synthetic.json --id 3
```

Baca isi yang ditampilkan, lalu ketik `SETUJUI` (boleh dikirim ke AI) atau `BLOKIR` (tidak boleh). Ketikan lain membatalkan. Hanya potongan `approved` yang dikirim ke Gemini.

### 5.5 Ajukan pertanyaan

Pratinjau tanpa jaringan:

```powershell
python -B pos-docs-assistant/src/assistant.py ask --rules pos-docs-assistant/eval/rules.synthetic.json --question-file pos-docs-assistant/eval/question.synthetic.txt
```

Kirim sungguhan (menambah `--send`):

```powershell
python -B pos-docs-assistant/src/assistant.py ask --rules pos-docs-assistant/eval/rules.synthetic.json --question-file pos-docs-assistant/eval/question.synthetic.txt --send
```

CLI menampilkan pratinjau pertanyaan dan sumber, lalu meminta konfirmasi. Ketik `KIRIM` untuk satu request ke Gemini. Pertanyaan contoh: "Apakah checkout otomatis mengubah status meja?" Jawaban yang diharapkan: status meja diubah manual, checkout tidak mengubahnya otomatis, dengan sumber `dokumen-001`.

Tanpa `--send`, atau jika konfirmasi tidak diketik `KIRIM`, tidak ada request. Jika tidak ada sumber yang disetujui, CLI menjawab tidak ditemukan tanpa memanggil Gemini.

### 5.6 Memakai dokumen sendiri

1. Simpan dokumen asli dan aturan masking di folder lokal di luar repo dan di luar folder sinkronisasi cloud, misalnya `C:\POS-private\`. File aturan berisi nilai yang harus disamarkan, contoh: `{"redact": ["Nama Orang", "Jalan Contoh 7"]}`.
2. Jalankan masking lokal:

   ```powershell
   python -B pos-docs-assistant/src/mask.py --input "C:\POS-private\input.md" --rules "C:\POS-private\rules.json" --output "C:\POS-private\hasil.json"
   ```

   Hasil JSON berisi `masked_text`. Email, angka 7 digit atau lebih, dan nilai `redact` diganti `[DISAMARKAN]`. Pola kredensial yang dikenali ditolak. Tidak ada persetujuan otomatis.
3. Periksa hasil masking. Salin hanya isi `masked_text` yang sudah aman ke file Markdown baru di `pos-docs-assistant/docs/` dengan nama file yang aman (bukan nama pelanggan).
4. Jalankan `index`, lalu `review --id N` dan ketik `SETUJUI` untuk potongan baru, baru `ask`.

Jangan pernah memasukkan data pelanggan asli, dokumen asli, atau API key ke repo, indeks, atau request ke AI. Detail keamanan ada di `pos-docs-assistant/README.md`.

## 6. Cek instalasi (opsional)

Dari root repo:

```powershell
go test ./...
python -B -W error::ResourceWarning -m unittest discover -s pos-docs-assistant/eval -p "test_*.py"
```

Tes Python memakai data sintetis dan provider tiruan, tidak menghubungi Gemini. Untuk frontend: `cd web` lalu `npm run build`.

## 7. Masalah umum

- **`GEMINI_API_KEY belum diisi di terminal ini`** atau **`mengandung spasi atau karakter tidak valid`**: setel ulang di terminal yang sama seperti langkah 5.1. Ingat CLI tidak membaca `.env`.
- **`Konfigurasi model Gemini tidak valid`**: `GEMINI_MODEL` harus berformat `gemini-...` (huruf, angka, titik, tanda hubung). Default `gemini-3.8-flash`.
- **`Akses Gemini ditolak`**: key salah atau belum diizinkan untuk Gemini API.
- **`Model Gemini tidak tersedia`**: model tidak tersedia untuk akun/key tersebut; ganti `GEMINI_MODEL`.
- **`Batas permintaan Gemini tercapai`**: kuota atau rate limit habis.
- **`Waktu permintaan Gemini habis`**: batas tunggu 90 detik. Cek koneksi lalu jalankan ulang manual; CLI tidak melakukan retry otomatis.
- **`Tidak dapat menghubungi Gemini`**: jaringan/firewall bermasalah. Klien sengaja mengabaikan proxy sistem dan menolak redirect.
- **`docker compose` mengeluh `POSTGRES_PASSWORD`**: `.env` belum diisi atau masih kosong.
- **`/health` mengembalikan 503**: PostgreSQL mati atau password di `DATABASE_URL` tidak sama dengan `POSTGRES_PASSWORD`.
- **`Operasi gagal. Periksa file, aturan, atau indeks...`**: cek path file, format JSON aturan, atau jalankan `index` ulang. Setelah `index`, semua potongan harus di-review lagi. Jangan jalankan `index` bersamaan dengan `review`/`ask`.
