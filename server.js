const express = require('express');
const pool = require('./db');

const kasirRoutes = require('./routes/kasir');
const produkRoutes = require('./routes/produk');
const riwayatRoutes = require('./routes/riwayat');

const app = express();
const port = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  next();
});

app.use('/', kasirRoutes);
app.use('/produk', produkRoutes);
app.use('/', riwayatRoutes);

async function start() {
  try {
    // Memeriksa koneksi PostgreSQL
    await pool.query('SELECT 1');

    // Menjalankan server
    app.listen(port, function () {
      console.log('Aplikasi kasir berjalan di http://localhost:' + port);
    });

  } catch (error) {
    console.error('Gagal menghubungkan ke PostgreSQL:', error);

    await pool.end();
    process.exitCode = 1;
  }
}

start();
