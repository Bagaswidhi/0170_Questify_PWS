const express = require('express');
const router = express.Router();
const {
  getAllModuls,
  getModulById,
  downloadModul,
  createModul,
  updateModul,
  deleteModul,
} = require('../controllers/modulController');
const { verifyToken, authorizeRoles } = require('../middlewares/authMiddleware');
const { upload } = require('../middlewares/uploadMiddleware');

// Seluruh endpoint modul wajib terautentikasi
router.use(verifyToken);

// Akses Baca, Cari, dan Unduh (Dosen & Mahasiswa)
router.get('/', authorizeRoles('DOSEN', 'MAHASISWA'), getAllModuls);
router.get('/:id', authorizeRoles('DOSEN', 'MAHASISWA'), getModulById);
router.get('/:id/download', authorizeRoles('DOSEN', 'MAHASISWA'), downloadModul);

// Akses Kelola CRUDS (Khusus Dosen)
router.post('/', authorizeRoles('DOSEN'), upload, createModul);
router.put('/:id', authorizeRoles('DOSEN'), upload, updateModul);
router.delete('/:id', authorizeRoles('DOSEN'), deleteModul);

module.exports = router;