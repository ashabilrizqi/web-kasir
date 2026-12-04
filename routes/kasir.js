const express = require('express');
const pool = require('../db');

const router = express.Router();

function parseProductId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;

  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

// Membuat jenis error khusus untuk proses checkout
class CheckoutError extends Error { }

// Menentukan batas maksimal nominal transaksi dalam rupiah
const MAX_AMOUNT_RUPIAH = 9999999999;

// Memvalidasi dan mengubah nominal menjadi angka
function parseAmount(value) {
  // Memastikan nilai yang diterima berupa string
  if (typeof value !== 'string') {
    return null;
  }

  // Menghapus spasi di awal dan akhir nominal
  const nominal = value.trim();

  // Memastikan nominal hanya berisi 1 sampai 10 angka
  if (!/^\d{1,10}$/.test(nominal)) {
    return null;
  }

  // Mengubah nominal dari string menjadi angka
  return Number(nominal);
}

// Mengubah nominal menjadi format Rupiah
function formatRupiah(rupiah) {
  return 'Rp ' + rupiah.toLocaleString('id-ID');
}

// Memeriksa produk dan jumlah yang dibeli
function parseCart(body) {
  // Mengambil data jumlah produk dari form
  const quantities = body.jumlah;
  const items = [];

  // Memastikan data jumlah produk tersedia dan berbentuk object
  if (!quantities || typeof quantities !== 'object' || Array.isArray(quantities)) {
    return {
      items: items,
      error: 'Pilih setidaknya satu produk.'
    };
  }

  // Mengambil semua ID produk dari data form
  const daftarId = Object.keys(quantities);

  // Memeriksa setiap produk yang dikirim dari form
  for (let i = 0; i < daftarId.length; i++) {
    const rawId = daftarId[i];
    const rawQuantity = quantities[rawId];

    // Memeriksa ID produk
    const id = rawId.startsWith('produk_')
      ? parseProductId(rawId.slice('produk_'.length))
      : null;

    // Memastikan ID dan jumlah produk memiliki format yang benar
    if (id === null || typeof rawQuantity !== 'string' || !/^\d+$/.test(rawQuantity)) {
      return {
        items: [],
        error: 'Data produk atau jumlah tidak valid.'
      };
    }

    // Mengubah jumlah produk dari string menjadi angka
    const quantity = Number(rawQuantity);

    // Memastikan jumlah berupa bilangan bulat yang aman dan tidak melebihi batas database
    if (!Number.isSafeInteger(quantity) || quantity > 2147483647) {
      return {
        items: [],
        error: 'Jumlah beli harus berupa bilangan bulat yang valid.'
      };
    }

    // Menambahkan produk ke keranjang jika jumlahnya lebih dari nol
    if (quantity > 0) {
      items.push({
        id: id,
        quantity: quantity
      });
    }
  }

  // Memastikan ada minimal satu produk dengan jumlah lebih dari nol
  if (items.length === 0) {
    return {
      items: items,
      error: 'Pilih setidaknya satu produk dengan jumlah lebih dari nol.'
    };
  }

  // Mengembalikan daftar produk tanpa pesan error
  return {
    items: items,
    error: null
  };
}

// Menampilkan halaman kasir
async function renderCashier(res, options) {
  // Mengatur nilai awal jika pilihan tidak diberikan
  if (!options) {
    options = {};
  }

  const status = options.status || 200;
  const errors = options.errors || [];
  const quantities = options.quantities || {};
  const bayar = options.bayar || '';
  const success = options.success || false;

  // Mengambil daftar produk dari database
  const hasil = await pool.query(
    'SELECT * FROM produk ORDER BY nama, id'
  );

  // Menampilkan halaman kasir beserta datanya
  return res.status(status).render('kasir', {
    title: 'Kasir',
    produk: hasil.rows,
    errors: errors,
    quantities: quantities,
    bayar: bayar,
    success: success
  });
}

// Menampilkan halaman kasir
router.get('/', async function (req, res) {
  try {
    // Mengambil daftar produk dari database
    const hasil = await pool.query(
      'SELECT * FROM produk ORDER BY nama, id'
    );

    // Memeriksa apakah transaksi berhasil
    let success = false;

    if (req.query.transaksi === 'berhasil') {
      success = true;
    }

    // Menampilkan halaman kasir
    res.render('kasir', {
      title: 'Kasir',
      produk: hasil.rows,
      errors: [],
      quantities: {},
      bayar: '',
      success: success
    });

  } catch (error) {
    console.error('Gagal mengambil produk untuk halaman kasir:', error);
    res.status(500).send('Terjadi kesalahan saat membuka halaman kasir.');
  }
});

// Memproses transaksi
router.post('/transaksi', async function (req, res) {
  const cart = parseCart(req.body);
  let bayar = '';

  if (typeof req.body.bayar === 'string') {
    bayar = req.body.bayar.trim();
  }

  const bayarRupiah = parseAmount(bayar);
  const errors = [];

  if (cart.error) {
    errors.push(cart.error);
  }

  if (bayarRupiah === null) {
    errors.push('Uang bayar harus berupa bilangan bulat rupiah tanpa angka desimal.');
  }

  if (errors.length > 0) {
    try {
      return await renderCashier(res, {
        status: 400,
        errors: errors,
        quantities: req.body.jumlah || {},
        bayar: bayar
      });

    } catch (error) {
      console.error('Gagal menampilkan ulang halaman kasir:', error);
      return res.status(500).send('Terjadi kesalahan saat menampilkan halaman kasir.');
    }
  }

  let client;
  let checkoutFailure = null;

  try {
    // Menghubungkan ke database
    client = await pool.connect();

    // Memulai transaksi database
    await client.query('BEGIN');

    let totalRupiah = 0;
    const items = [];

    // Mengurutkan produk berdasarkan ID
    cart.items.sort(function (a, b) {
      return a.id - b.id;
    });

    // Memeriksa setiap produk dalam keranjang
    for (const item of cart.items) {
      // Mengambil data produk sekaligus mengunci barisnya
      const hasil = await client.query(
        'SELECT id, nama, harga, stok FROM produk WHERE id = $1 FOR UPDATE',
        [item.id]
      );

      if (hasil.rows.length === 0) {
        throw new CheckoutError('Salah satu produk sudah tidak tersedia. Periksa kembali keranjang.');
      }

      // Mengambil data produk dari hasil query
      const product = hasil.rows[0];

      if (item.quantity > product.stok) {
        throw new CheckoutError(
          'Stok ' + product.nama + ' tidak mencukupi. Stok tersedia: ' + product.stok + '.'
        );
      }

      const hargaRupiah = parseAmount(product.harga);
      const subtotalRupiah = hargaRupiah * item.quantity;

      if (
        hargaRupiah === null ||
        !Number.isSafeInteger(subtotalRupiah) ||
        subtotalRupiah > MAX_AMOUNT_RUPIAH ||
        totalRupiah + subtotalRupiah > MAX_AMOUNT_RUPIAH
      ) {
        throw new Error('Total transaksi berada di luar batas nominal yang didukung.');
      }

      // Menambahkan subtotal ke total belanja
      totalRupiah = totalRupiah + subtotalRupiah;

      // Menyimpan data produk ke daftar barang yang dibeli
      items.push({
        id: item.id,
        quantity: item.quantity,
        product: product,
        hargaRupiah: hargaRupiah,
        subtotalRupiah: subtotalRupiah
      });
    }

    if (bayarRupiah < totalRupiah) {
      throw new CheckoutError(
        'Uang bayar kurang. Total belanja ' + formatRupiah(totalRupiah)
      );
    }

    // Menghitung uang kembalian
    const kembalianRupiah = bayarRupiah - totalRupiah;

    // Menyimpan data transaksi utama ke database
    const hasilTransaksi = await client.query(
      'INSERT INTO transaksi (total, bayar, kembalian) VALUES ($1, $2, $3) RETURNING id',
      [
        totalRupiah,
        bayarRupiah,
        kembalianRupiah
      ]
    );

    // Mengambil ID transaksi yang baru dibuat
    const transactionId = hasilTransaksi.rows[0].id;

    // Menyimpan detail pembelian dan mengurangi stok setiap produk
    for (const item of items) {
      // Menyimpan detail produk yang dibeli
      await client.query(
        `INSERT INTO detail_transaksi (transaksi_id, produk_id, nama_produk, jumlah, harga_satuan, subtotal) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          transactionId,
          item.product.id,
          item.product.nama,
          item.quantity,
          item.hargaRupiah,
          item.subtotalRupiah
        ]
      );

      // Mengurangi stok produk sesuai jumlah pembelian
      const hasilUpdate = await client.query(
        'UPDATE produk SET stok = stok - $1 WHERE id = $2 AND stok >= $1 RETURNING stok',
        [item.quantity, item.product.id]
      );

      // Memastikan stok berhasil dikurangi
      if (hasilUpdate.rowCount !== 1) {
        throw new CheckoutError(
          'Stok ' + item.product.nama + ' berubah. Silakan coba lagi.'
        );
      }

      // Mencatat perubahan stok ke riwayat stok
      await client.query(
        `INSERT INTO riwayat_stok (produk_id, nama_produk, jenis, stok_awal, jumlah, stok_akhir) VALUES ($1, $2, 'PENJUALAN', $3, $4, $5)`,
        [
          item.product.id,
          item.product.nama,
          item.product.stok,
          item.quantity,
          hasilUpdate.rows[0].stok
        ]
      );
    }

    // Menyimpan seluruh perubahan transaksi ke database
    await client.query('COMMIT');

  } catch (error) {
    // Menyimpan kesalahan yang terjadi selama proses checkout
    checkoutFailure = error;

    // Membatalkan seluruh perubahan
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Gagal membatalkan transaksi database:', rollbackError);
        checkoutFailure = rollbackError;
      }
    }

  } finally {
    // Mengembalikan koneksi database setelah proses selesai
    if (client) {
      client.release();
    }
  }

  // Memeriksa apakah terjadi kesalahan checkout
  if (checkoutFailure instanceof CheckoutError) {
    try {
      // Menampilkan kembali halaman kasir dengan pesan kesalahan
      await renderCashier(res, {
        status: 409,
        errors: [checkoutFailure.message],
        quantities: req.body.jumlah || {},
        bayar: bayar
      });
      return;

    } catch (error) {
      console.error('Gagal menampilkan halaman kasir:', error);

      return res.status(500).send('Gagal menampilkan halaman kasir.');
    }
  }

  // Memeriksa apakah terjadi kesalahan lain
  if (checkoutFailure) {
    // Menampilkan informasi kesalahan di terminal
    console.error('Gagal memproses transaksi:', checkoutFailure);

    // Mengirim pesan kesalahan kepada pengguna
    return res.status(500).send(
      'Terjadi kesalahan saat memproses transaksi.'
    );
  }

  // Mengarahkan pengguna kembali ke halaman kasir setelah transaksi berhasil
  res.redirect('/?transaksi=berhasil');
});

module.exports = router;