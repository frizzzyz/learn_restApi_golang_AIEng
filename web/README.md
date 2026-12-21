# Frontend POS Kopi Senja

React 19 + Vite + TypeScript. Frontend ini memakai API Go di `/api/v1` (proxy dev ke `http://127.0.0.1:8080`).

## Layar

- **Masuk, Beranda, Pesanan, Struk:** alur kasir yang sudah ada. Token dan data pengguna hanya disimpan di memori React, dikirim sebagai Bearer, dan hilang saat halaman dimuat ulang sehingga pengguna perlu login lagi. Sesi lama di `localStorage` dibersihkan dan tidak dibaca. Logout memanggil `POST /api/v1/auth/logout`; bila pencabutan server gagal, sesi lokal tetap ditutup dan pengguna melihat peringatan di halaman masuk.
- **Meja (`/table`):** panduan sesuai peran, filter status, dan perubahan status manual oleh owner/admin dengan konfirmasi. Kasir hanya membaca status. Checkout tidak mengubah status meja.
- **Pembayaran (`/payment`):** panduan sesuai peran, gate shift terbuka milik akun login, tampilan kekurangan atau kembalian, dan konfirmasi manual sebelum `POST /sales`. Tombol bayar nonaktif tanpa shift terbuka; tidak ada buka shift otomatis.
- **Shift (`/shift`):** buka shift eksplisit, ringkasan tunai dari server, input uang fisik dengan maksimal dua desimal, pratinjau, koreksi yang membatalkan pratinjau, konfirmasi tutup, laporan final read-only, serta penanganan 409 revision stale dan respons hilang tanpa retry otomatis.
- **SOP (`/sop`, khusus owner/admin):** sumber SOP dengan redact dan consent, tinjau hasil masking, pratinjau lokal, tampilan sumber dan payload asli, persetujuan kirim ke Gemini, lalu edit/tolak/terbit manual. Tidak ada antarmuka chat. Navigasi SOP tidak muncul untuk kasir dan halaman menolak akses kasir tanpa memanggil endpoint SOP.

## Perintah

```powershell
cd web
npm install
npm run dev      # server dev Vite
npm test         # Vitest + jsdom, fetch di-mock
npm run build    # tsc --noEmit lalu build aman tanpa memuat berkas .env
```

`npm run build` menjalankan `scripts/build-safe.mjs`, yang memanggil `vite.build` secara programatik dengan `configFile: false`, `envDir: false`, dan `envFile: false`. Hasil build ada di `web/dist`.

## Batas verifikasi

- Tes frontend saat ini memakai `fetch` tiruan dan data sintetis; tidak menjalankan backend, PostgreSQL, Docker, atau request Gemini nyata.
- Build dan tes tidak memuat berkas `.env` dan tidak memakai kredensial.
- Perilaku end-to-end terhadap backend/DB nyata, locking PostgreSQL, dan kualitas keluaran Gemini belum diverifikasi dari sesi pengembangan frontend ini.
