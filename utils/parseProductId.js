function parseProductId(value) {
  // Memastikan ID hanya berisi angka positif dan tidak diawali angka 0
  if (!/^[1-9]\d*$/.test(value)) return null;

  // Mengubah ID dari string menjadi number
  const id = Number(value);

  // Memastikan hasilnya berupa bilangan bulat yang aman
  return Number.isSafeInteger(id) ? id : null;
}

module.exports = parseProductId;