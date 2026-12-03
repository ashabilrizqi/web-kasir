const express = require('express');
const pool = require('../db');

const router = express.Router();

// Halaman riwayat transaksi beserta rincian barangnya
router.get('/riwayat', async (req, res) => {
  try {
    // 1. Ambil daftar transaksi utama (terbaru di atas)
    const transaksiResult = await pool.query(
      'SELECT id, tanggal, total, bayar, kembalian FROM transaksi ORDER BY tanggal DESC, id DESC'
    );

    // 2. Ambil semua rincian item transaksi
    const detailResult = await pool.query(
      `SELECT dt.transaksi_id, dt.jumlah, dt.harga_satuan, dt.subtotal, dt.nama_produk AS nama
       FROM detail_transaksi dt
       ORDER BY dt.transaksi_id DESC, dt.id`
    );

    // 3. Kelompokkan rincian item berdasarkan transaksi_id
    const detailPerTransaksi = {};
    for (const item of detailResult.rows) {
      if (!detailPerTransaksi[item.transaksi_id]) {
        detailPerTransaksi[item.transaksi_id] = [];
      }
      detailPerTransaksi[item.transaksi_id].push(item);
    }

    // 4. Gabungkan setiap transaksi dengan daftar rincian item-nya
    const daftarTransaksi = transaksiResult.rows.map((trx) => {
      return {
        id: trx.id,
        tanggal: trx.tanggal,
        total: trx.total,
        bayar: trx.bayar,
        kembalian: trx.kembalian,
        detail: detailPerTransaksi[trx.id] || [],
      };
    });

    res.render('riwayat', {
      title: 'Riwayat Transaksi',
      transaksi: daftarTransaksi,
    });
  } catch (error) {
    console.error('Gagal mengambil riwayat transaksi:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil riwayat transaksi.');
  }
});

// Halaman riwayat perubahan stok barang
router.get('/riwayat-stok', async (req, res) => {
  try {
    const hasil = await pool.query(
      `SELECT nama_produk, jenis, stok_awal, jumlah, stok_akhir, tanggal
       FROM riwayat_stok
       ORDER BY tanggal DESC, id DESC`
    );

    res.render('riwayat-stok', {
      title: 'Riwayat Stok',
      riwayat: hasil.rows,
    });
  } catch (error) {
    console.error('Gagal mengambil riwayat stok:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil riwayat stok.');
  }
});

module.exports = router;