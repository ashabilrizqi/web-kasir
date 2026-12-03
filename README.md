# Web Kasir

Aplikasi Point of Sale (POS) sederhana berbasis **Express + EJS + PostgreSQL**. Server-side rendering, tanpa framework frontend.

## Fitur
- **Manajemen Produk** — Tambah, ubah, hapus, lihat daftar (CRUD)
- **Transaksi Kasir** — Pilih produk, input jumlah & uang bayar, hitung total & kembalian otomatis
- **Riwayat Transaksi** — Lihat seluruh transaksi beserta detail item
- **Riwayat Stok** — Lihat perubahan stok awal, penjualan, stok masuk, dan penyesuaian
- **Validasi ACID** — Transaksi database dengan `BEGIN/COMMIT/ROLLBACK`, lock `FOR UPDATE` mencegah race condition stok

## Stack
| Layer | Teknologi |
|-------|-----------|
| Runtime | Node.js |
| Web Framework | Express.js |
| View Engine | EJS (SSR) |
| Database | PostgreSQL (driver `pg`) |
| Styling | Tailwind CSS (CDN) |
| Env Config | dotenv |
| Dev Tools | Nodemon |

## Struktur Proyek
```
web-kasir/
├── server.js          # Entry point: konfigurasi Express dan pemasangan router
├── db.js              # PostgreSQL connection pool
├── schema.sql         # DDL: produk, transaksi, detail_transaksi, riwayat_stok
├── routes/
│   ├── kasir.js       # Halaman kasir dan checkout
│   ├── produk.js      # CRUD produk dan pencatatan stok
│   └── riwayat.js     # Riwayat transaksi dan riwayat stok
├── utils/
│   └── parseProductId.js
├── .env               # Local config (DATABASE_URL, PORT) — **jangan commit**
├── .env.example       # Template config
├── .gitignore         # node_modules, .env
├── package.json
└── views/
    ├── kasir.ejs
    ├── riwayat.ejs
    ├── riwayat-stok.ejs
    ├── produk/index.ejs
    ├── produk/form.ejs
    └── partials/{header,footer}.ejs
```

## Menjalankan Secara Lokal

### 1. Prasyarat
- Node.js ≥ 18
- PostgreSQL sudah jalan di `localhost:5432`

### 2. Setup Database
```bash
createdb -U postgres db_kasir
psql -U postgres -d db_kasir -f schema.sql
```

### 3. Konfigurasi Environment
```bash
cp .env.example .env
# Edit .env, sesuaikan kredensial PostgreSQL kamu
```

### 4. Install & Jalankan
```bash
npm install
npm run dev      # development: auto-restart server saat file JavaScript berubah
npm start        # production
```

Buka: **http://localhost:3000**

## Route Utama
| Method | URL | Fungsi |
|--------|-----|--------|
| GET | `/` | Halaman kasir |
| POST | `/transaksi` | Proses checkout (ACID) |
| GET | `/riwayat` | Riwayat transaksi |
| GET | `/riwayat-stok` | Riwayat perubahan stok |
| GET | `/produk` | Daftar produk |
| GET | `/produk/tambah` | Form tambah produk |
| POST | `/produk` | Simpan produk baru |
| GET | `/produk/:id/edit` | Form edit produk |
| POST | `/produk/:id` | Update produk |
| POST | `/produk/:id/hapus` | Hapus produk |

## Catatan Penting
- **Harga & uang** disimpan sebagai **rupiah bulat** (integer) — input tidak menerima desimal
- Menghapus produk **tidak menghapus riwayat transaksi** (snapshot `nama_produk` & `harga_satuan` tersimpan di `detail_transaksi`)
- File `.env` berisi password DB — **jangan pernah commit/push**

## Lisensi
MIT — bebas dipakai, dimodifikasi, didistribusikan.
