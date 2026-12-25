const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

// Pastikan folder uploads/ selalu ada saat server dijalankan
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    // Format contoh: modul-1766700000000-a1b2c3d4.pdf (~39 char, aman di VARCHAR(150))
    const uniqueSuffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    cb(null, `modul-${uniqueSuffix}.pdf`);
  },
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const allowedMimes = ['application/pdf', 'application/octet-stream'];

  if (ext !== '.pdf' || !allowedMimes.includes(file.mimetype)) {
    const err = new Error('Hanya file PDF (.pdf) yang diperbolehkan.');
    err.status = 400;
    return cb(err, false);
  }

  return cb(null, true);
};

const multerUpload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
});

// Wrapper middleware agar sesuai dengan { upload } di modulRoutes.js
// dan otomatis mengembalikan error JSON 400 jika upload gagal
const upload = (req, res, next) => {
  multerUpload.single('file')(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          status: 'error',
          message: 'Ukuran file PDF maksimal 10 MB.',
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({
          status: 'error',
          message: 'Field upload tidak sesuai. Gunakan key "file" untuk mengunggah PDF.',
        });
      }
      return res.status(400).json({
        status: 'error',
        message: err.message || 'Terjadi kesalahan saat mengunggah file.',
      });
    }

    return res.status(err.status || 400).json({
      status: 'error',
      message: err.message || 'File yang diunggah tidak valid.',
    });
  });
};

module.exports = { upload };