# Rancangan Sistem Web Kasir (Point of Sale) Sederhana

Dokumen rancangan gabungan untuk tugas Basis Data dan Pemrograman Web. Aplikasi dibangun dengan **PostgreSQL**, **Node.js (Express)**, **EJS (view engine)**, dan **Tailwind CSS (CDN)**, dijalankan secara lokal di `localhost`. Semua halaman dirender di sisi server (SSR) dengan form HTML biasa, tanpa perlu API fetch atau framework frontend.

## 1. Fitur Utama

1. **Manajemen Produk (CRUD):** lihat daftar, tambah, ubah, dan hapus produk.
2. **Halaman Kasir:** pilih produk, isi jumlah beli, input uang bayar, hitung total dan kembalian, lalu checkout.
3. **Riwayat Transaksi:** lihat daftar seluruh transaksi beserta detail itemnya.
4. **Riwayat Stok:** lihat jenis perubahan, stok sebelum, jumlah yang berubah, dan stok sesudah.

> **Catatan status:** Bagian riwayat stok ini masih berupa rancangan dan belum diterapkan di kode.

## 2. Stack Teknologi

| Komponen | Teknologi | Keterangan |
|----------|-----------|------------|
| Bahasa / Runtime | Node.js | Backend server |
| Framework Web | Express.js | Routing, middleware, view engine |
| View Engine | EJS | Server-Side Rendering (SSR) |
| Styling | Tailwind CSS (CDN) | Tampilan responsif |
| Database | PostgreSQL | Tabel relasional, port 5432 |
| Driver DB | pg (node-postgres) | Koneksi dan query SQL |
| Env | dotenv | Konfigurasi `DATABASE_URL` dan `PORT` |
| Dev server | Nodemon | Restart otomatis server saat file JavaScript berubah |
| Browser reload | LiveReload | Memuat ulang browser otomatis saat template EJS berubah |

Nodemon dan LiveReload aktif selama pengembangan (`npm run dev`), bukan di produksi. Nodemon me-restart server saat file JavaScript berubah. LiveReload memantau template EJS di folder `views` dan meminta browser memuat ulang halaman saat template disimpan.

## 3. Arsitektur MVC / SSR

Aplikasi menggunakan arsitektur **Monolithic MVC / Server-Side Rendering (SSR)**. Backend dan tampilan berada dalam satu proyek Node.js terpadu.

```text
Browser (Client)
   | HTTP GET/POST + HTML Response
   v
Express.js (Server)
   |- Routing dan validasi input
   |- Logika bisnis transaksi kasir
   |- Akses database PostgreSQL
   `- Render template EJS ke HTML
   |
   v
PostgreSQL (Data Tier)
   |- produk
   |- transaksi
   |- detail_transaksi
   `- riwayat_stok
```

- **Model:** query SQL (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) untuk mengakses data di PostgreSQL.
- **View:** template EJS di folder `views` yang dirender oleh server menjadi HTML.
- **Controller:** route dan fungsi logika di `server.js` yang menerima request, memanggil database, lalu memilih view yang akan dirender.

Dengan SSR, EJS menerima data dari Express lalu menghasilkan halaman HTML sebelum dikirim ke browser. Interaksi keranjang sederhana dapat ditangani form HTML atau JavaScript terbatas di browser.

## 4. Entity Relationship Diagram & Skema Database

Rancangan menggunakan 4 tabel utama setelah tabel riwayat stok ditambahkan.

```mermaid
erDiagram
    PRODUK o|--o{ DETAIL_TRANSAKSI : terjual_dalam
    TRANSAKSI ||--|{ DETAIL_TRANSAKSI : berisi
    PRODUK o|--o{ RIWAYAT_STOK : memiliki_perubahan

    PRODUK {
        int id PK
        varchar nama
        numeric harga
        int stok
    }
    TRANSAKSI {
        int id PK
        timestamp tanggal
        numeric total
        numeric bayar
        numeric kembalian
    }
    DETAIL_TRANSAKSI {
        int id PK
        int transaksi_id FK
        int produk_id FK
        varchar nama_produk
        int jumlah
        numeric harga_satuan
        numeric subtotal
    }
    RIWAYAT_STOK {
        int id PK
        int produk_id FK
        varchar nama_produk
        varchar jenis
        int stok_awal
        int jumlah
        int stok_akhir
        timestamp tanggal
    }
```

Data master produk tersimpan di `produk`, sedangkan item belanja disimpan di `detail_transaksi`. Kolom `nama_produk` dan `harga_satuan` menyimpan snapshot saat transaksi terjadi. Karena itu, riwayat tetap utuh meskipun nama atau harga produk berubah atau produk dihapus.

### Schema PostgreSQL (`schema.sql`)

File `schema.sql` saat ini membuat tiga tabel beserta constraint dan relasinya. Rancangan tabel `riwayat_stok` berikut belum ditambahkan ke file tersebut. File schema **tidak mengisi data contoh**; produk ditambahkan melalui halaman CRUD produk setelah aplikasi dijalankan. Menghapus produk secara permanen tidak menghapus detail transaksi karena nama produk dan harga disimpan sebagai snapshot.

```sql
-- 1. Tabel Produk
CREATE TABLE IF NOT EXISTS produk (
    id     SERIAL PRIMARY KEY,
    nama   VARCHAR(100) NOT NULL,
    harga  NUMERIC(12, 0) NOT NULL CHECK (harga >= 0),
    stok   INT NOT NULL DEFAULT 0 CHECK (stok >= 0)
);

-- 2. Tabel Transaksi
CREATE TABLE IF NOT EXISTS transaksi (
    id        SERIAL PRIMARY KEY,
    tanggal   TIMESTAMP NOT NULL DEFAULT NOW(),
    total     NUMERIC(12, 0) NOT NULL CHECK (total >= 0),
    bayar     NUMERIC(12, 0) NOT NULL CHECK (bayar >= 0),
    kembalian NUMERIC(12, 0) NOT NULL CHECK (kembalian >= 0)
);

-- 3. Tabel Detail Transaksi
CREATE TABLE IF NOT EXISTS detail_transaksi (
    id            SERIAL PRIMARY KEY,
    transaksi_id  INT NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    produk_id     INT REFERENCES produk(id) ON DELETE SET NULL,
    nama_produk   VARCHAR(100) NOT NULL,
    jumlah        INT NOT NULL CHECK (jumlah > 0),
    harga_satuan  NUMERIC(12, 0) NOT NULL CHECK (harga_satuan >= 0),
    subtotal      NUMERIC(12, 0) NOT NULL CHECK (subtotal >= 0)
);
```

### Rancangan Tabel Riwayat Stok

Setiap perubahan stok menambahkan satu baris ke `riwayat_stok`. `jenis` menjelaskan penyebab perubahan: `STOK_AWAL`, `PENJUALAN`, `STOK_MASUK`, atau `PENYESUAIAN`. `stok_awal` adalah stok sebelum perubahan, `jumlah` adalah banyak stok yang berubah, dan `stok_akhir` adalah stok sesudah perubahan. Tidak perlu kolom keterangan karena jenis sudah menjelaskan perubahan.

```sql
-- Rancangan berikut belum diterapkan ke schema.sql.
CREATE TABLE IF NOT EXISTS riwayat_stok (
    id          SERIAL PRIMARY KEY,
    produk_id   INT REFERENCES produk(id) ON DELETE SET NULL,
    nama_produk VARCHAR(100) NOT NULL,
    jenis       VARCHAR(20) NOT NULL
                CHECK (jenis IN ('STOK_AWAL', 'PENJUALAN', 'STOK_MASUK', 'PENYESUAIAN')),
    stok_awal   INT NOT NULL CHECK (stok_awal >= 0),
    jumlah      INT NOT NULL CHECK (jumlah > 0),
    stok_akhir  INT NOT NULL CHECK (stok_akhir >= 0),
    tanggal     TIMESTAMP NOT NULL DEFAULT NOW()
);
```

Jika produk dihapus, `produk_id` menjadi `NULL`, tetapi `nama_produk` tetap tersedia agar catatan lama masih bisa dibaca.

Contoh jika produk dibuat dengan 20 barang lalu terjual 3:

| Produk | Jenis | Stok awal | Jumlah | Stok akhir |
|--------|-------|----------:|-------:|-----------:|
| Barang A | `STOK_AWAL` | 0 | 20 | 20 |
| Barang A | `PENJUALAN` | 20 | 3 | 17 |

Gunakan `STOK_AWAL` saat produk pertama kali diberi stok, `PENJUALAN` saat checkout mengurangi stok, `STOK_MASUK` saat barang baru datang, dan `PENYESUAIAN` untuk koreksi stok. `jumlah` selalu diisi sebagai angka positif; jenis perubahan menjelaskan apakah stok bertambah atau berkurang. Perubahan stok dan catatan riwayat disimpan bersama agar nilainya tetap cocok. Halaman `/riwayat-stok` menampilkan kolom-kolom tersebut.

### Keterangan Constraint

- `ON DELETE SET NULL` pada `detail_transaksi.produk_id` mempertahankan detail transaksi saat produk dihapus.
- `ON DELETE SET NULL` pada `riwayat_stok.produk_id` mempertahankan riwayat stok saat produk dihapus; `nama_produk` tetap menyimpan nama produk.
- Harga produk, uang bayar, total, dan kembalian menggunakan rupiah bulat (`NUMERIC(12, 0)`). Input harga dan uang bayar tidak menerima angka desimal.
- Stok tidak boleh negatif dan jumlah perubahan harus lebih dari nol.

## 5. Prinsip ACID dalam Transaksi Kasir

Semua langkah checkout dijalankan dalam satu transaksi database menggunakan `BEGIN`, `COMMIT`, dan `ROLLBACK`.

```js
const client = await pool.connect();

try {
  await client.query('BEGIN');

  // 1. Kunci produk dengan SELECT ... FOR UPDATE dan cek stok
  // 2. Periksa uang bayar terhadap total belanja, hitung kembalian
  // 3. INSERT ke tabel transaksi, ambil id_transaksi
  // 4. INSERT ke detail_transaksi, kurangi stok, dan catat PENJUALAN di riwayat_stok

  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
}
```

Jika salah satu query atau validasi gagal, blok `catch` menjalankan `ROLLBACK` dan seluruh perubahan dibatalkan.

| Prinsip | Penerapan |
|---------|-----------|
| Atomicity | Simpan transaksi, detail, pengurangan stok, dan catatan riwayat berhasil semua atau batal semua (`ROLLBACK`). |
| Consistency | `CHECK`, foreign key, dan validasi server mencegah data tidak valid. |
| Isolation | `FOR UPDATE` mencegah dua kasir menjual stok terakhir secara bersamaan (race condition). |
| Durability | Setelah `COMMIT`, data tersimpan permanen di PostgreSQL. |

### Diagram Alur Transaksi Kasir

```text
[Mulai]
   |
   v
[Buka halaman kasir]
   |
   v
[Express mengambil daftar produk]
   |
   v
[Kasir pilih jumlah tiap produk dan input uang bayar]
   |
   v
[POST /transaksi]
   |
   v
[Server buat koneksi dari pool]
   |
   v
[BEGIN]
   |
   v
[Untuk setiap produk]
   |
   +--> [SELECT produk WHERE id = ? FOR UPDATE]
   |       |
   |       +--> [Stok cukup?] -- Tidak --> [ROLLBACK] --> [Tampilkan pesan stok kurang]
   |                   |
   |                  Ya
   |                   |
   |                   v
   |             [Hitung subtotal]
   |
   v
[Hitung total belanja]
   |
   +--> [Uang bayar cukup?] -- Tidak --> [ROLLBACK] --> [Tampilkan pesan uang bayar kurang]
   |                         |
   |                        Ya
   |                         |
   |                         v
   |                   [Hitung kembalian]
   |
   v
[INSERT transaksi dan dapatkan id transaksi]
   |
   v
[Untuk setiap produk]
   |
   +--> [INSERT detail_transaksi]
   |
   +--> [UPDATE stok produk]
   |
   `--> [INSERT riwayat_stok: PENJUALAN, stok_awal, jumlah, stok_akhir]
   |
   v
[COMMIT]
   |
   v
[COMMIT berhasil]
   |
   v
[Redirect ke GET /?transaksi=berhasil]
   |
   v
[Tampilkan pesan transaksi berhasil di halaman kasir]
```

Urutan validasi dan penulisan transaksi:
1. Server membuka koneksi khusus dari `pg.Pool`.
2. Server menjalankan `BEGIN`.
3. Setiap produk dikunci dengan `SELECT ... FOR UPDATE`.
4. Server memeriksa jumlah beli terhadap stok.
5. Server memeriksa uang bayar terhadap total belanja.
6. Server menyimpan header transaksi dan detail barang.
7. Server mengurangi stok dan mencatat perubahan `PENJUALAN` di `riwayat_stok`.
8. Jika semua berhasil, server menjalankan `COMMIT`.
9. Jika terjadi kesalahan atau validasi gagal, server menjalankan `ROLLBACK`.

## 6. Route dan Halaman (EJS)

| Method | URL | View EJS | Fungsi |
|--------|-----|----------|--------|
| GET | `/` | `kasir.ejs` | Form kasir; menampilkan konfirmasi jika `?transaksi=berhasil` |
| POST | `/transaksi` | redirect ke `/?transaksi=berhasil` | Proses transaksi (ACID) |
| GET | `/riwayat` | `riwayat.ejs` | Daftar seluruh transaksi |
| GET | `/riwayat-stok` | `riwayat-stok.ejs` | Riwayat perubahan stok |
| GET | `/produk` | `produk/index.ejs` | Daftar produk |
| GET | `/produk/tambah` | `produk/form.ejs` | Form tambah produk |
| POST | `/produk` | redirect | Simpan produk baru |
| GET | `/produk/:id/edit` | `produk/form.ejs` | Form ubah produk |
| POST | `/produk/:id` | redirect | Simpan perubahan produk |
| POST | `/produk/:id/hapus` | redirect | Hapus produk secara permanen; detail transaksi tetap dipertahankan |

Menghapus produk, termasuk produk yang pernah terjual, tidak menghapus transaksi atau detail itemnya. Form HTML hanya mendukung GET dan POST, jadi ubah dan hapus memakai POST dengan URL berbeda (tidak perlu `method-override`).

Route `/riwayat-stok` dan view `riwayat-stok.ejs` adalah rancangan fitur dan belum tersedia di aplikasi. Setelah diterapkan, stok awal produk dan setiap perubahan stok melalui produk atau checkout dicatat dalam `riwayat_stok`.

Untuk database lama, `schema.sql` saja tidak mengubah tabel yang sudah ada. Tabel `riwayat_stok` perlu dibuat sebelum fitur ini digunakan. Riwayat perubahan sebelum tabel dibuat tidak dapat diketahui kembali.

## 7. Struktur Folder Proyek

```text
web-kasir/
├── server.js              # Express, route, dan logika MVC
├── db.js                  # Konfigurasi pool PostgreSQL
├── schema.sql             # Membuat tabel dan constraint; tidak mengisi data
├── .env                   # Konfigurasi lokal DATABASE_URL dan PORT (jangan dibagikan)
├── .env.example           # Contoh konfigurasi yang aman untuk disalin
├── .gitignore             # Mengabaikan .env dan node_modules dari Git
├── package.json
├── package-lock.json
└── views/
    ├── partials/
    │   ├── header.ejs     # <head>, Tailwind CDN, navbar
    │   └── footer.ejs
    ├── kasir.ejs
    ├── riwayat.ejs
    ├── riwayat-stok.ejs   # Rancangan: halaman riwayat stok
    └── produk/
        ├── index.ejs
        └── form.ejs
```

### Setup EJS di `server.js`

```js
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
res.render('produk/index', { produk: rows });
```

### Contoh pemakaian di view

```ejs
<%- include('../partials/header') %>
<% produk.forEach(p => { %>
  <tr><td><%= p.nama %></td><td><%= p.harga %></td><td><%= p.stok %></td></tr>
<% }) %>
<%- include('../partials/footer') %>
```

## 8. Menjalankan Aplikasi

```bash
# 1. Buat database dengan nama yang sama seperti di DATABASE_URL
createdb db_kasir

# 2. Buat tabel
psql -d db_kasir -f schema.sql

# 3. Siapkan konfigurasi lokal (edit .env untuk username/password PostgreSQL)
cp .env.example .env

# 4. Install semua dependensi proyek, termasuk Nodemon dan LiveReload
npm install

# 5. Jalankan dengan restart server dan refresh browser saat development
npm run dev

# Atau jalankan server biasa tanpa fitur development
npm start
```

Aplikasi dapat diakses di `http://localhost:3000`.

`npm run dev` menjalankan server dengan Nodemon dan LiveReload. Nodemon otomatis me-restart server saat file JavaScript berubah; LiveReload memantau file EJS di `views` dan me-refresh browser ketika template berubah. Gunakan `npm start` untuk menjalankan server tanpa fitur development tersebut.

Salin `.env.example` menjadi `.env`, lalu sesuaikan kredensial PostgreSQL lokal. Gunakan nama database `db_kasir` agar sesuai dengan perintah setup. File `.env` bersifat lokal, diabaikan oleh Git, dan jangan dibagikan karena dapat berisi password.

Contoh format `DATABASE_URL` (ganti `USER` dan `PASSWORD` dengan kredensial lokal):
```
DATABASE_URL=postgresql://postgres:password@localhost:5432/db_kasir
PORT=3000
```

## 9. Tahapan Pengerjaan

1. Buat database dan tabel PostgreSQL.
2. Setup Express, EJS, koneksi PostgreSQL (`db.js`, `.env` lokal dari `.env.example`), Nodemon, dan LiveReload untuk development.
3. Buat partial `header.ejs` dan `footer.ejs`.
4. Implementasikan CRUD produk (route + view).
5. Buat halaman kasir dan proses transaksi dengan ACID.
6. Buat halaman riwayat transaksi.
7. Tambahkan tabel sederhana `riwayat_stok`.
8. Buat halaman riwayat stok.
9. Uji pencatatan stok awal, penambahan, pengurangan, dan checkout.

## 10. Tambahan Opsional

View laporan harian, trigger pengurang stok, stored procedure batal transaksi, login pengguna, dan deploy online.
