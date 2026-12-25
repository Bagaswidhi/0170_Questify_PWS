const mapPgError = (err, fallbackMessage = 'Terjadi kesalahan pada server.') => {
  if (!err || !err.code) {
    return { status: 500, message: fallbackMessage };
  }

  switch (err.code) {
    case '23505': // unique_violation
      return {
        status: 409,
        message: 'Data duplikat: email, nomor induk, file path, atau nomor soal sudah terdaftar.',
      };
    case '23503': // foreign_key_violation
      return {
        status: 409,
        message: 'Operasi ditolak karena data masih terhubung dengan data lain atau referensi tidak ditemukan.',
      };
    case '23514': // check_violation
      return {
        status: 400,
        message: `Data tidak memenuhi aturan validasi (${err.constraint || 'CHECK'}).`,
      };
    case '22001': // string_data_right_truncation
      return {
        status: 400,
        message: 'Panjang karakter melebihi batas maksimal kolom.',
      };
    case '22P02': // invalid_text_representation
      return {
        status: 400,
        message: 'Format nilai parameter tidak valid.',
      };
    case '23502': // not_null_violation
      return {
        status: 400,
        message: `Kolom wajib tidak boleh kosong (${err.column || 'field wajib'}).`,
      };
    case 'P0001': { // RAISE EXCEPTION dari Stored Procedure
      const msg = err.message || fallbackMessage;
      const status = msg.toLowerCase().includes('tidak ditemukan') ? 404 : 400;
      return { status, message: msg };
    }
    default:
      return { status: 500, message: fallbackMessage };
  }
};

module.exports = { mapPgError };