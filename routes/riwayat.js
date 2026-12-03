const express = require('express');
const pool = require('../db');

const router = express.Router();

// Menampilkan riwayat transaksi
router.get('/riwayat-transaksi', async (req, res) => {
  try {
    /// Mengambil semua data transaksi, dari yang terbaru
    const hasilTransaksi = await pool.query(
      'SELECT * FROM transaksi ORDER BY tanggal DESC, id DESC'
    );

    // Mengambil semua detail barang yang dibeli
    const hasilDetail = await pool.query(
      `SELECT * FROM detail_transaksi ORDER BY transaksi_id DESC, id`
    );

    // Menyiapkan daftar transaksi
    const daftarTransaksi = [];

    // Mengulang setiap transaksi
    for (const trx of hasilTransaksi.rows) {
      // Menyiapkan daftar barang untuk transaksi ini
      const daftarBarang = [];

      // Mencari barang yang termasuk dalam transaksi ini
      for (const item of hasilDetail.rows) {
        if (item.transaksi_id === trx.id) {
          daftarBarang.push(item);
        }
      }

      // Memasukkan transaksi beserta daftar barangnya
      daftarTransaksi.push({
        id: trx.id,
        tanggal: trx.tanggal,
        total: trx.total,
        bayar: trx.bayar,
        kembalian: trx.kembalian,
        detail: daftarBarang
      });
    }

    // Menampilkan halaman riwayat transaksi
    res.render('riwayat-transaksi', {
      title: 'Riwayat Transaksi',
      transaksi: daftarTransaksi
    });

  } catch (error) {
    console.error('Gagal mengambil riwayat transaksi:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil riwayat transaksi.');
  }
});

// Menampilkan riwayat perubahan stok
router.get('/riwayat-stok', async (req, res) => {
  try {
    // Mengambil semua riwayat perubahan stok
    const hasil = await pool.query(
      `SELECT * FROM riwayat_stok ORDER BY tanggal DESC, id DESC`
    );

    // Menampilkan halaman riwayat stok
    res.render('riwayat-stok', {
      title: 'Riwayat Stok',
      riwayat: hasil.rows
    });

  } catch (error) {
    console.error('Gagal mengambil riwayat stok:', error);
    res.status(500).send('Terjadi kesalahan saat mengambil riwayat stok.');
  }
});

module.exports = router;
