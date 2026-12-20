# Status meja

Status meja diisi manual: `available`, `booked`, `maintenance`, atau `billed`.
Status meja tidak berubah otomatis saat checkout.

Sumber: README POS, aturan endpoint `PATCH /tables/:id/status`.

## Pembayaran

Checkout mendukung pembayaran tunai. Pajak, diskon, dan metode pembayaran
selain tunai tidak tersedia dalam batas MVP.

Sumber: README POS, bagian transaksi dan batas MVP.

## Penyimpanan checkout

Checkout tunai menyimpan header, item, pembayaran, dan audit log dalam satu
transaksi database. Harga, nama produk, dan SKU diambil dari database,
bukan dari client.

Sumber: README POS, daftar fitur dan aturan checkout.
