const express = require('express');
const pool = require('../db');
const parseProductId = require('../utils/parseProductId');

const router = express.Router();

function validateProduct(body) {
  const nama = typeof body.nama === 'string' ? body.nama.trim() : '';
  const hargaInput = typeof body.harga === 'string' ? body.harga.trim() : '';
  const stokInput = typeof body.stok === 'string' ? body.stok.trim() : '';
  const errors = [];

  if (!nama || nama.length > 100) {
    errors.push('Nama produk wajib diisi dan maksimal 100 karakter.');
  }

  if (!/^\d{1,10}$/.test(hargaInput)) {
    errors.push('Harga harus berupa bilangan bulat rupiah tanpa angka desimal.');
  }

  if (!/^\d+$/.test(stokInput) || Number(stokInput) > 2147483647) {
    errors.push('Stok harus berupa bilangan bulat non-negatif.');
  }

  return {
    errors,
    product: { nama, harga: hargaInput, stok: stokInput },
  };
}

async function renderProductList(res, { status = 200, notice = null } = {}) {
  const { rows } = await pool.query(
    'SELECT id, nama, harga, stok FROM produk ORDER BY id'
  );
  return res.status(status).render('produk/index', { produk: rows, notice });
}

router.get('/', async (req, res) => {
  try {
    const notice = req.query.hapus === '1'
      ? 'Produk berhasil dihapus. Detail transaksi lama tetap tersimpan.'
      : null;
    await renderProductList(res, { notice });
  } catch (error) {
    console.error('Gagal mengambil daftar produk:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil daftar produk.');
  }
});

router.get('/tambah', (req, res) => {
  res.render('produk/form', {
    title: 'Tambah Produk',
    action: '/produk',
    submitLabel: 'Simpan Produk',
    produk: { nama: '', harga: '', stok: '' },
    errors: [],
  });
});

router.post('/', async (req, res) => {
  const { errors, product } = validateProduct(req.body);
  if (errors.length > 0) {
    return res.status(400).render('produk/form', {
      title: 'Tambah Produk',
      action: '/produk',
      submitLabel: 'Simpan Produk',
      produk: product,
      errors,
    });
  }

  let client;
  let transactionStarted = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const result = await client.query(
      'INSERT INTO produk (nama, harga, stok) VALUES ($1, $2, $3) RETURNING id',
      [product.nama, product.harga, product.stok]
    );

    const stokAwal = Number(product.stok);
    if (stokAwal > 0) {
      await client.query(
        `INSERT INTO riwayat_stok
          (produk_id, nama_produk, jenis, stok_awal, jumlah, stok_akhir)
         VALUES ($1, $2, 'STOK_AWAL', 0, $3, $3)`,
        [result.rows[0].id, product.nama, stokAwal]
      );
    }

    await client.query('COMMIT');
    transactionStarted = false;
    res.redirect('/produk');
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Gagal membatalkan penyimpanan produk:', rollbackError);
      }
    }
    console.error('Gagal menyimpan produk:', error);
    res.status(500).send('Terjadi kesalahan saat menyimpan produk.');
  } finally {
    client?.release();
  }
});

router.get('/:id/edit', async (req, res) => {
  const id = parseProductId(req.params.id);
  if (id === null) {
    return res.status(400).send('ID produk tidak valid.');
  }

  try {
    const { rows } = await pool.query(
      'SELECT id, nama, harga, stok FROM produk WHERE id = $1',
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).send('Produk tidak ditemukan.');
    }

    res.render('produk/form', {
      title: 'Ubah Produk',
      action: `/produk/${id}`,
      submitLabel: 'Simpan Perubahan',
      produk: rows[0],
      errors: [],
    });
  } catch (error) {
    console.error('Gagal mengambil produk untuk diubah:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil data produk.');
  }
});

router.post('/:id', async (req, res) => {
  const id = parseProductId(req.params.id);
  if (id === null) {
    return res.status(400).send('ID produk tidak valid.');
  }

  const { errors, product } = validateProduct(req.body);
  if (errors.length > 0) {
    return res.status(400).render('produk/form', {
      title: 'Ubah Produk',
      action: `/produk/${id}`,
      submitLabel: 'Simpan Perubahan',
      produk: { ...product, id },
      errors,
    });
  }

  let client;
  let transactionStarted = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const currentResult = await client.query(
      'SELECT stok FROM produk WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (currentResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).send('Produk tidak ditemukan.');
    }

    const stokAwal = currentResult.rows[0].stok;
    const stokBaru = Number(product.stok);
    await client.query(
      'UPDATE produk SET nama = $1, harga = $2, stok = $3 WHERE id = $4',
      [product.nama, product.harga, stokBaru, id]
    );

    if (stokAwal !== stokBaru) {
      const stokBertambah = stokBaru > stokAwal;
      await client.query(
        `INSERT INTO riwayat_stok
          (produk_id, nama_produk, jenis, stok_awal, jumlah, stok_akhir)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          product.nama,
          stokBertambah ? 'STOK_MASUK' : 'PENYESUAIAN',
          stokAwal,
          Math.abs(stokBaru - stokAwal),
          stokBaru,
        ]
      );
    }

    await client.query('COMMIT');
    transactionStarted = false;
    res.redirect('/produk');
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Gagal membatalkan perubahan produk:', rollbackError);
      }
    }
    console.error('Gagal mengubah produk:', error);
    res.status(500).send('Terjadi kesalahan saat mengubah produk.');
  } finally {
    client?.release();
  }
});

router.post('/:id/hapus', async (req, res) => {
  const id = parseProductId(req.params.id);
  if (id === null) {
    return res.status(400).send('ID produk tidak valid.');
  }

  try {
    const result = await pool.query('DELETE FROM produk WHERE id = $1', [id]);
    if (result.rowCount === 0) {
      return res.status(404).send('Produk tidak ditemukan.');
    }

    res.redirect('/produk?hapus=1');
  } catch (error) {
    console.error('Gagal menghapus produk:', error);
    res.status(500).send('Terjadi kesalahan saat menghapus produk.');
  }
});

module.exports = router;
