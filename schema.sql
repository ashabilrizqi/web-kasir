CREATE TABLE IF NOT EXISTS produk (
    id     SERIAL PRIMARY KEY,
    nama   VARCHAR(100) NOT NULL,
    harga  NUMERIC(12, 0) NOT NULL CHECK (harga >= 0),
    stok   INT NOT NULL DEFAULT 0 CHECK (stok >= 0)
);

CREATE TABLE IF NOT EXISTS transaksi (
    id        SERIAL PRIMARY KEY,
    tanggal   TIMESTAMP NOT NULL DEFAULT NOW(),
    total     NUMERIC(12, 0) NOT NULL CHECK (total >= 0),
    bayar     NUMERIC(12, 0) NOT NULL CHECK (bayar >= 0),
    kembalian NUMERIC(12, 0) NOT NULL CHECK (kembalian >= 0)
);

CREATE TABLE IF NOT EXISTS detail_transaksi (
    id            SERIAL PRIMARY KEY,
    transaksi_id  INT NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    produk_id     INT REFERENCES produk(id) ON DELETE SET NULL,
    nama_produk   VARCHAR(100) NOT NULL,
    jumlah        INT NOT NULL CHECK (jumlah > 0),
    harga_satuan  NUMERIC(12, 0) NOT NULL CHECK (harga_satuan >= 0),
    subtotal      NUMERIC(12, 0) NOT NULL CHECK (subtotal >= 0)
);