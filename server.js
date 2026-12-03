const express = require('express');
const pool = require('./db');

const kasirRoutes = require('./routes/kasir');
const produkRoutes = require('./routes/produk');
const riwayatRoutes = require('./routes/riwayat');

const app = express();
const port = Number(process.env.PORT || 3000);

app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));

app.use('/', kasirRoutes);
app.use('/produk', produkRoutes);
app.use('/', riwayatRoutes);

async function start() {
  try {
    await pool.query('SELECT 1');

    app.listen(port, () => {
      console.log(`Aplikasi kasir berjalan di http://localhost:${port}`);
    });
  } catch (error) {
    console.error('Gagal memulai aplikasi atau menghubungkan ke PostgreSQL:', error);

    await pool.end();
    process.exitCode = 1;
  }
}

start();
