const express = require('express');
const pool = require('../db');
const parseProductId = require('../utils/parseProductId');

const router = express.Router();

// Memeriksa apakah data produk sudah benar
function validateProduct(body) {
  const nama = typeof body.nama === 'string' ? body.nama.trim() : '';
  const harga = typeof body.harga === 'string' ? body.harga.trim() : '';
  const stok = typeof body.stok === 'string' ? body.stok.trim() : '';

  const errors = [];

  // Memeriksa nama produk
  if (nama === '' || nama.length > 100) {
    errors.push('Nama produk wajib diisi dan maksimal 100 karakter.');
  }

  // Memeriksa harga harus berupa angka bulat
  if (!/^\d{1,10}$/.test(harga)) {
    errors.push('Harga harus berupa bilangan bulat rupiah tanpa angka desimal.');
  }

  // Memeriksa stok harus berupa angka bulat dan tidak melebihi batas integer
  if (!/^\d+$/.test(stok) || Number(stok) > 2147483647) {
    errors.push('Stok harus berupa bilangan bulat non-negatif.');
  }

  return {
    errors: errors,
    product: {
      nama: nama,
      harga: harga,
      stok: stok
    }
  };
}

// Menampilkan daftar produk
router.get('/', async function (req, res) {
  try {
    const hasil = await pool.query('SELECT * FROM produk ORDER BY id');

    let notice = null;

    if (req.query.hapus === '1') {
      notice = 'Produk berhasil dihapus. Detail transaksi lama tetap tersimpan.';
    }

    res.render('produk', {
      title: 'Daftar Produk',
      mode: 'list',
      produk: hasil.rows,
      notice: notice
    });
  } catch (error) {
    console.error(error);
    res.status(500).send('Terjadi kesalahan.');
  }
});

// Menampilkan form tambah produk
router.get('/tambah', function (req, res) {
  res.render('produk', {
    mode: 'form',
    title: 'Tambah Produk',
    action: '/produk',
    submitLabel: 'Simpan Produk',
    produk: {
      nama: '',
      harga: '',
      stok: ''
    },
    errors: []
  });
});

// Menambahkan produk baru
router.post('/', async function (req, res) {
  // Memeriksa dan memvalidasi data produk
  const validateResult = validateProduct(req.body);
  const errors = validateResult.errors;
  const product = validateResult.product;

  // Jika ada kesalahan, tampilkan kembali form
  if (errors.length > 0) {
    return res.status(400).render('produk', {
      mode: 'form',
      title: 'Tambah Produk',
      action: '/produk',
      submitLabel: 'Simpan Produk',
      produk: product,
      errors: errors
    });
  }

  let client;
  let transactionStarted = false;

  try {
    // Menghubungkan ke database
    client = await pool.connect();

    // Memulai transaksi database
    await client.query('BEGIN');
    transactionStarted = true;

    // Menyimpan produk ke database
    const hasil = await client.query(
      'INSERT INTO produk (nama, harga, stok) VALUES ($1, $2, $3) RETURNING id',
      [product.nama, product.harga, product.stok]
    );

    // Mengambil ID produk dan jumlah stok awal
    const idProduk = hasil.rows[0].id;
    const stokAwal = Number(product.stok);

    // Mencatat stok awal jika jumlahnya lebih dari nol
    if (stokAwal > 0) {
      await client.query(
        `INSERT INTO riwayat_stok (produk_id, nama_produk, jenis, stok_awal, jumlah, stok_akhir) VALUES ($1, $2, 'STOK_AWAL', 0, $3, $3)`,
        [idProduk, product.nama, stokAwal]
      );
    }

    // Menyimpan semua perubahan
    await client.query('COMMIT');
    transactionStarted = false;

    // Kembali ke halaman produk
    res.redirect('/produk');

  } catch (error) {
    // Membatalkan transaksi jika sudah dimulai
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Gagal membatalkan transaksi:', rollbackError);
      }
    }

    console.error('Gagal menyimpan produk:', error);
    res.status(500).send('Terjadi kesalahan saat menyimpan produk.');

  } finally {
    // Mengembalikan koneksi database
    if (client) {
      client.release();
    }
  }
});

// Menampilkan form ubah produk
router.get('/:id/edit', async function (req, res) {
  const id = parseProductId(req.params.id);

  if (id === null) {
    return res.status(400).send('ID produk tidak valid.');
  }

  try {
    // Mengambil data produk berdasarkan ID
    const hasil = await pool.query(
      'SELECT * FROM produk WHERE id = $1',
      [id]
    );

    if (hasil.rows.length === 0) {
      return res.status(404).send('Produk tidak ditemukan.');
    }

    // Menampilkan form ubah produk dengan data dari database
    res.render('produk', {
      mode: 'form',
      title: 'Ubah Produk',
      action: '/produk/' + id,
      submitLabel: 'Simpan Perubahan',
      produk: hasil.rows[0],
      errors: []
    });

  } catch (error) {
    console.error('Gagal mengambil produk untuk diubah:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil data produk.');
  }
});

// Mengubah produk
router.post('/:id', async function (req, res) {
  const id = parseProductId(req.params.id);

  if (id === null) {
    return res.status(400).send('ID produk tidak valid.');
  }

  // Memeriksa dan memvalidasi data produk
  const validateResult = validateProduct(req.body);
  const errors = validateResult.errors;
  const product = validateResult.product;

  // Jika data tidak valid, tampilkan kembali form
  if (errors.length > 0) {
    return res.status(400).render('produk', {
      mode: 'form',
      title: 'Ubah Produk',
      action: '/produk/' + id,
      submitLabel: 'Simpan Perubahan',
      produk: {
        id: id,
        nama: product.nama,
        harga: product.harga,
        stok: product.stok
      },
      errors: errors
    });
  }

  let client;
  let transactionStarted = false;

  try {
    // Menghubungkan ke database
    client = await pool.connect();

    // Memulai transaksi database
    await client.query('BEGIN');
    transactionStarted = true;

    // Mengambil stok lama dan mengunci data produk
    const hasilStok = await client.query(
      'SELECT stok FROM produk WHERE id = $1 FOR UPDATE',
      [id]
    );

    // Memeriksa apakah produk ditemukan
    if (hasilStok.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).send('Produk tidak ditemukan.');
    }

    // Mengambil stok lama dan stok baru
    const stokAwal = hasilStok.rows[0].stok;
    const stokBaru = Number(product.stok);

    // Memperbarui data produk
    await client.query(
      'UPDATE produk SET nama = $1, harga = $2, stok = $3 WHERE id = $4',
      [product.nama, product.harga, stokBaru, id]
    );

    // Mencatat perubahan stok jika jumlahnya berubah
    if (stokAwal !== stokBaru) {
      let jenis = 'PENYESUAIAN';
      let jumlah = stokAwal - stokBaru;

      // Jika stok bertambah, jenisnya menjadi STOK_MASUK
      if (stokBaru > stokAwal) {
        jenis = 'STOK_MASUK';
        jumlah = stokBaru - stokAwal;
      }

      // Menyimpan perubahan stok ke riwayat
      await client.query(
        `INSERT INTO riwayat_stok
         (produk_id, nama_produk, jenis, stok_awal, jumlah, stok_akhir)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, product.nama, jenis, stokAwal, jumlah, stokBaru]
      );
    }

    // Menyimpan semua perubahan
    await client.query('COMMIT');
    transactionStarted = false;

    // Kembali ke halaman produk
    res.redirect('/produk');

  } catch (error) {
    // Membatalkan transaksi jika sudah dimulai
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
        transactionStarted = false;
      } catch (rollbackError) {
        console.error('Gagal membatalkan perubahan produk:', rollbackError);
      }
    }

    console.error('Gagal mengubah produk:', error);
    res.status(500).send('Terjadi kesalahan saat mengubah produk.');

  } finally {
    // Mengembalikan koneksi database
    if (client) {
      client.release();
    }
  }
});

// Menghapus produk
router.post('/:id/hapus', async function (req, res) {
  const id = parseProductId(req.params.id);

  if (id === null) {
    return res.status(400).send('ID produk tidak valid.');
  }

  try {
    // Menghapus produk berdasarkan ID
    const hasil = await pool.query(
      'DELETE FROM produk WHERE id = $1',
      [id]
    );

    if (hasil.rowCount === 0) {
      return res.status(404).send('Produk tidak ditemukan.');
    }

    // Kembali ke halaman produk dengan tanda berhasil dihapus
    res.redirect('/produk?hapus=1');

  } catch (error) {
    console.error('Gagal menghapus produk:', error);
    res.status(500).send('Terjadi kesalahan saat menghapus produk.');
  }
});

module.exports = router;