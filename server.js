const express = require('express');
const path = require('node:path');
const pool = require('./db');

// Siapkan aplikasi Express dan baca konfigurasi dari environment.
const app = express();
const port = Number(process.env.PORT || 3000);
const isDevelopment = process.env.NODE_ENV === 'development';

// EJS merender halaman, sedangkan urlencoded membaca data dari form HTML.
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
if (isDevelopment) {
  // Sisipkan client LiveReload hanya saat pengembangan.
  app.use(require('connect-livereload')({ hostname: 'localhost' }));
}

// Error khusus untuk kondisi checkout yang memang bisa dijelaskan ke kasir,
// misalnya stok kurang atau produk sudah tidak tersedia.
class CheckoutError extends Error { }

// Batas nominal dalam satuan sen yang sesuai dengan batas kolom database.
const MAX_AMOUNT_CENTS = 999999999999;

// Ubah ID produk dari form menjadi angka aman; null berarti formatnya tidak valid.
function parseProductId(value) {
  if (!/^[1-9]\d*$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

// Validasi input rupiah bulat lalu ubah ke sen agar hitungan tidak memakai pecahan float.
function parseAmountToCents(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const amount = value.trim();
  if (!/^\d{1,10}$/.test(amount)) {
    return null;
  }

  return Number(amount) * 100;
}

// Ubah nilai sen menjadi string nominal desimal untuk disimpan ke NUMERIC di PostgreSQL.
function centsToAmount(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

// Buat nominal sen mudah dibaca pada pesan yang ditampilkan kepada pengguna.
function formatRupiah(cents) {
  return `Rp ${(cents / 100).toLocaleString('id-ID', { maximumFractionDigits: 0 })}`;
}

// Periksa isi keranjang dari form dan normalisasi menjadi daftar ID serta jumlah.
function parseCart(body) {
  const quantities = body.jumlah;
  const items = [];

  if (!quantities || typeof quantities !== 'object' || Array.isArray(quantities)) {
    return { items, error: 'Pilih setidaknya satu produk.' };
  }

  for (const [rawId, rawQuantity] of Object.entries(quantities)) {
    const id = rawId.startsWith('p') ? parseProductId(rawId.slice(1)) : null;
    if (id === null || typeof rawQuantity !== 'string' || !/^\d+$/.test(rawQuantity)) {
      return { items: [], error: 'Data produk atau jumlah tidak valid.' };
    }

    const quantity = Number(rawQuantity);
    if (!Number.isSafeInteger(quantity) || quantity > 2147483647) {
      return { items: [], error: 'Jumlah beli harus berupa bilangan bulat yang valid.' };
    }
    if (quantity > 0) {
      items.push({ id, quantity });
    }
  }

  if (items.length === 0) {
    return { items, error: 'Pilih setidaknya satu produk dengan jumlah lebih dari nol.' };
  }

  return { items, error: null };
}

// Ambil produk terbaru lalu render halaman kasir, termasuk error atau notifikasi sukses.
async function renderCashier(res, {
  status = 200,
  errors = [],
  quantities = {},
  bayar = '',
  success = false,
} = {}) {
  const { rows } = await pool.query(
    'SELECT id, nama, harga, stok FROM produk ORDER BY nama, id'
  );
  return res.status(status).render('kasir', {
    title: 'Kasir',
    produk: rows,
    errors,
    quantities,
    bayar,
    success,
  });
}

// Validasi nama, harga, dan stok sebelum produk disimpan atau diperbarui.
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

// Tampilkan halaman kasir; query transaksi=berhasil dipakai setelah checkout sukses.
app.get('/', async (req, res) => {
  try {
    await renderCashier(res, { success: req.query.transaksi === 'berhasil' });
  } catch (error) {
    console.error('Gagal mengambil produk untuk halaman kasir:', error);
    res.status(500).send('Terjadi kesalahan saat membuka halaman kasir.');
  }
});

// Proses checkout sebagai satu transaksi database agar stok dan catatan penjualan konsisten.
app.post('/transaksi', async (req, res) => {
  // Validasi bentuk keranjang dan uang bayar sebelum membuka transaksi database.
  const cart = parseCart(req.body);
  const bayar = typeof req.body.bayar === 'string' ? req.body.bayar.trim() : '';
  const bayarCents = parseAmountToCents(bayar);
  const errors = [];

  if (cart.error) {
    errors.push(cart.error);
  }
  if (bayarCents === null) {
    errors.push('Uang bayar harus berupa bilangan bulat rupiah tanpa angka desimal.');
  }

  // Jika input form tidak valid, tampilkan ulang form beserta data yang sudah dimasukkan.
  if (errors.length > 0) {
    try {
      return await renderCashier(res, {
        status: 400,
        errors,
        quantities: req.body.jumlah || {},
        bayar,
      });
    } catch (error) {
      console.error('Gagal menampilkan ulang halaman kasir:', error);
      return res.status(500).send('Terjadi kesalahan saat menampilkan halaman kasir.');
    }
  }

  let client;
  let transactionStarted = false;
  let transactionId;
  let checkoutFailure;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    let totalCents = 0;
    const items = [];
    // Kunci baris produk menurut urutan ID agar stok tidak berubah di tengah checkout
    // dan beberapa checkout bersamaan lebih kecil kemungkinannya saling mengunci.
    for (const item of cart.items.sort((a, b) => a.id - b.id)) {
      const { rows } = await client.query(
        'SELECT id, nama, harga, stok FROM produk WHERE id = $1 FOR UPDATE',
        [item.id]
      );
      if (rows.length === 0) {
        throw new CheckoutError('Salah satu produk sudah tidak tersedia. Periksa kembali keranjang.');
      }

      const product = rows[0];
      if (item.quantity > product.stok) {
        throw new CheckoutError(`Stok ${product.nama} tidak mencukupi. Stok tersedia: ${product.stok}.`);
      }

      const priceCents = parseAmountToCents(product.harga);
      const subtotalCents = priceCents * item.quantity;
      // Tolak nilai di luar batas nominal sebelum dihitung atau disimpan ke database.
      if (priceCents === null || !Number.isSafeInteger(subtotalCents) ||
        subtotalCents > MAX_AMOUNT_CENTS || totalCents + subtotalCents > MAX_AMOUNT_CENTS) {
        throw new Error('Total transaksi berada di luar batas nominal yang didukung.');
      }

      totalCents += subtotalCents;
      items.push({ ...item, product, priceCents, subtotalCents });
    }

    // Setelah semua harga terbaru dan stok diverifikasi, pastikan uang cukup.
    if (bayarCents < totalCents) {
      throw new CheckoutError(
        `Uang bayar kurang. Total belanja ${formatRupiah(totalCents)}`
      );
    }

    const kembalianCents = bayarCents - totalCents;
    const transaction = await client.query(
      'INSERT INTO transaksi (total, bayar, kembalian) VALUES ($1, $2, $3) RETURNING id',
      [centsToAmount(totalCents), centsToAmount(bayarCents), centsToAmount(kembalianCents)]
    );
    transactionId = transaction.rows[0].id;

    // Simpan detail penjualan, kurangi stok, dan catat riwayat dalam transaksi yang sama.
    for (const item of items) {
      await client.query(
        `INSERT INTO detail_transaksi
          (transaksi_id, produk_id, nama_produk, jumlah, harga_satuan, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          transactionId,
          item.product.id,
          item.product.nama,
          item.quantity,
          centsToAmount(item.priceCents),
          centsToAmount(item.subtotalCents),
        ]
      );
      const update = await client.query(
        'UPDATE produk SET stok = stok - $1 WHERE id = $2 AND stok >= $1 RETURNING stok',
        [item.quantity, item.product.id]
      );
      if (update.rowCount !== 1) {
        throw new CheckoutError(`Stok ${item.product.nama} berubah. Silakan coba lagi.`);
      }

      await client.query(
        `INSERT INTO riwayat_stok
          (produk_id, nama_produk, jenis, stok_awal, jumlah, stok_akhir)
         VALUES ($1, $2, 'PENJUALAN', $3, $4, $5)`,
        [
          item.product.id,
          item.product.nama,
          item.product.stok,
          item.quantity,
          update.rows[0].stok,
        ]
      );
    }

    // Perubahan baru berhasil setelah transaksi, detail, stok, dan riwayat tersimpan.
    await client.query('COMMIT');
    transactionStarted = false;
  } catch (error) {
    checkoutFailure = error;
    if (transactionStarted) {
      try {
        // Batalkan seluruh perubahan jika salah satu langkah checkout gagal.
        await client.query('ROLLBACK');
        transactionStarted = false;
      } catch (rollbackError) {
        console.error('Gagal membatalkan transaksi database:', rollbackError);
        checkoutFailure = rollbackError;
      }
    }
  } finally {
    // Koneksi selalu dikembalikan ke pool, baik checkout berhasil maupun gagal.
    client?.release();
  }

  // Kesalahan bisnis ditampilkan di kasir; kesalahan tak terduga dicatat sebagai server error.
  if (checkoutFailure instanceof CheckoutError) {
    try {
      return await renderCashier(res, {
        status: 409,
        errors: [checkoutFailure.message],
        quantities: req.body.jumlah || {},
        bayar,
      });
    } catch (error) {
      console.error('Gagal menampilkan pesan checkout:', error);
      return res.status(500).send('Transaksi dibatalkan, tetapi halaman kasir gagal ditampilkan.');
    }
  }

  if (checkoutFailure) {
    console.error('Gagal memproses transaksi:', checkoutFailure);
    return res.status(500).send('Terjadi kesalahan saat memproses transaksi.');
  }

  res.redirect('/?transaksi=berhasil');
});

// Ambil transaksi dan detailnya, lalu kelompokkan setiap item ke transaksi yang benar.
app.get('/riwayat', async (req, res) => {
  try {
    const transactions = await pool.query(
      'SELECT id, tanggal, total, bayar, kembalian FROM transaksi ORDER BY tanggal DESC, id DESC'
    );
    const details = await pool.query(
      `SELECT dt.transaksi_id, dt.jumlah, dt.harga_satuan, dt.subtotal, dt.nama_produk AS nama
       FROM detail_transaksi dt
       ORDER BY dt.transaksi_id DESC, dt.id`
    );
    const detailsByTransaction = new Map();
    for (const item of details.rows) {
      // Map menghindari pencarian berulang saat merakit daftar detail per transaksi.
      const items = detailsByTransaction.get(item.transaksi_id) || [];
      items.push(item);
      detailsByTransaction.set(item.transaksi_id, items);
    }

    res.render('riwayat', {
      title: 'Riwayat Transaksi',
      transaksi: transactions.rows.map((transaction) => ({
        ...transaction,
        detail: detailsByTransaction.get(transaction.id) || [],
      })),
    });
  } catch (error) {
    console.error('Gagal mengambil riwayat transaksi:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil riwayat transaksi.');
  }
});

// Tampilkan daftar perubahan stok terbaru.
app.get('/riwayat-stok', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT nama_produk, jenis, stok_awal, jumlah, stok_akhir, tanggal
       FROM riwayat_stok
       ORDER BY tanggal DESC, id DESC`
    );

    res.render('riwayat-stok', {
      title: 'Riwayat Stok',
      riwayat: rows,
    });
  } catch (error) {
    console.error('Gagal mengambil riwayat stok:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil riwayat stok.');
  }
});

// Helper untuk menampilkan daftar produk dengan status HTTP atau notifikasi tertentu.
async function renderProductList(res, { status = 200, notice = null } = {}) {
  const { rows } = await pool.query(
    'SELECT id, nama, harga, stok FROM produk ORDER BY id'
  );
  return res.status(status).render('produk/index', { produk: rows, notice });
}

// Tampilkan semua produk dan pesan jika pengguna baru saja menghapus produk.
app.get('/produk', async (req, res) => {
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

// Tampilkan form produk kosong untuk proses tambah.
app.get('/produk/tambah', (req, res) => {
  res.render('produk/form', {
    title: 'Tambah Produk',
    action: '/produk',
    submitLabel: 'Simpan Produk',
    produk: { nama: '', harga: '', stok: '' },
    errors: [],
  });
});

// Validasi form lalu simpan produk baru.
app.post('/produk', async (req, res) => {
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

// Cari produk berdasarkan ID dan isi form untuk proses ubah.
app.get('/produk/:id/edit', async (req, res) => {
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

// Validasi perubahan lalu perbarui produk yang sesuai.
app.post('/produk/:id', async (req, res) => {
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

// Hapus produk; detail transaksi tetap tersimpan melalui aturan foreign key database.
app.post('/produk/:id/hapus', async (req, res) => {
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

// Pastikan database bisa diakses, siapkan LiveReload saat development, lalu jalankan HTTP server.
async function start() {
  await pool.query('SELECT 1');
  if (isDevelopment) {
    const liveReloadServer = require('livereload').createServer({ exts: ['ejs'] });
    liveReloadServer.watch(path.join(__dirname, 'views'));
  }

  app.listen(port, () => {
    console.log(`Aplikasi kasir berjalan di http://localhost:${port}`);
  });
}

// Gagal saat startup harus terlihat di log dan menandai proses sebagai gagal.
start().catch(async (error) => {
  console.error('Gagal memulai aplikasi atau menghubungkan ke PostgreSQL:', error);
  await pool.end();
  process.exitCode = 1;
});
