const fs = require('fs');
const path = require('path');
const pool = require('../config/db');
const { mapPgError } = require('../utils/pgErrorHelper');

const PG_INT_MAX = 2147483647;
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const UPLOAD_DIR = path.resolve(PROJECT_ROOT, 'uploads');

const parsePositiveInt = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 && num <= PG_INT_MAX ? num : null;
};

const getDosenNidn = async (idAkunDosen) => {
  const res = await pool.query(
    `SELECT nomor_induk
     FROM v_profil_pengguna
     WHERE id_akun = $1 AND role = 'DOSEN'`,
    [idAkunDosen]
  );
  return res.rows[0]?.nomor_induk || null;
};

const sanitizePdfDisplayName = (originalName) => {
  const base = path.basename(String(originalName || 'modul.pdf')).trim();
  const withoutExt = base.replace(/\.pdf$/i, '').trim() || 'modul';
  const truncatedBase = withoutExt.slice(0, 96).trim() || 'modul'; // total maks 100 char
  return `${truncatedBase}.pdf`;
};

const buildRelativeFilePath = (filename) => {
  // Selalu pakai slash '/' agar portabel antara Windows & Linux
  return path.posix.join('uploads', path.basename(filename));
};

const resolveSafeUploadPath = (relativePath) => {
  if (!relativePath || typeof relativePath !== 'string') return null;
  const normalized = path.resolve(PROJECT_ROOT, relativePath);
  if (!normalized.startsWith(UPLOAD_DIR + path.sep)) {
    return null;
  }
  return normalized;
};

const isValidPdfFile = (absPath) => {
  let fd;
  try {
    fd = fs.openSync(absPath, 'r');
    const buffer = Buffer.alloc(5);
    const bytesRead = fs.readSync(fd, buffer, 0, 5, 0);
    return bytesRead === 5 && buffer.toString('ascii') === '%PDF-';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
};

const safeUnlink = (absPath) => {
  if (!absPath) return;
  try {
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
  } catch (err) {
    console.error('Gagal menghapus file fisik:', absPath, err.message);
  }
};

// GET /api/moduls?search=...&nidn=...
const getAllModuls = async (req, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const nidn = typeof req.query.nidn === 'string' ? req.query.nidn.trim() : '';

    const conditions = [];
    const params = [];

    if (nidn) {
      params.push(nidn);
      conditions.push(`nidn = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(judul_modul ILIKE $${idx} OR deskripsi ILIKE $${idx} OR nama_dosen ILIKE $${idx} OR nama_file ILIKE $${idx})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT id_modul, nidn, nama_dosen, judul_modul, deskripsi, nama_file, file_path,
              jumlah_challenge, created_at, updated_at
       FROM v_daftar_modul
       ${whereClause}
       ORDER BY id_modul DESC`,
      params
    );

    return res.status(200).json({
      status: 'success',
      data: result.rows,
    });
  } catch (err) {
    console.error('getAllModuls error:', err);
    const mapped = mapPgError(err, 'Gagal memuat daftar modul.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// GET /api/moduls/:id
const getModulById = async (req, res) => {
  const modulId = parsePositiveInt(req.params.id);
  if (!modulId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID modul tidak valid.',
    });
  }

  try {
    const result = await pool.query(
      `SELECT id_modul, nidn, nama_dosen, judul_modul, deskripsi, nama_file, file_path,
              jumlah_challenge, created_at, updated_at
       FROM v_daftar_modul
       WHERE id_modul = $1`,
      [modulId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Modul tidak ditemukan.',
      });
    }

    return res.status(200).json({
      status: 'success',
      data: result.rows[0],
    });
  } catch (err) {
    console.error('getModulById error:', err);
    const mapped = mapPgError(err, 'Gagal memuat detail modul.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// GET /api/moduls/:id/download
const downloadModul = async (req, res) => {
  const modulId = parsePositiveInt(req.params.id);
  if (!modulId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID modul tidak valid.',
    });
  }

  try {
    const result = await pool.query(
      `SELECT id_modul, nama_file, file_path
       FROM v_daftar_modul
       WHERE id_modul = $1`,
      [modulId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Modul tidak ditemukan.',
      });
    }

    const modul = result.rows[0];
    const absPath = resolveSafeUploadPath(modul.file_path);

    if (!absPath || !fs.existsSync(absPath)) {
      return res.status(404).json({
        status: 'error',
        message: 'File PDF modul tidak ditemukan di server.',
      });
    }

    return res.download(absPath, modul.nama_file, (err) => {
      if (err && !res.headersSent) {
        console.error('downloadModul stream error:', err);
        return res.status(500).json({
          status: 'error',
          message: 'Gagal mengunduh file modul.',
        });
      }
    });
  } catch (err) {
    console.error('downloadModul error:', err);
    const mapped = mapPgError(err, 'Gagal mengunduh modul.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// POST /api/moduls (multipart/form-data)
const createModul = async (req, res) => {
  const uploadedFile = req.file;

  try {
    const body = req.body || {};
    const judulClean = typeof body.judul_modul === 'string' ? body.judul_modul.trim() : '';
    const deskripsiClean = typeof body.deskripsi === 'string' ? body.deskripsi.trim() : '';

    if (!judulClean || judulClean.length > 100) {
      safeUnlink(uploadedFile?.path);
      return res.status(400).json({
        status: 'error',
        message: 'Judul modul wajib diisi (maksimal 100 karakter).',
      });
    }

    if (!deskripsiClean) {
      safeUnlink(uploadedFile?.path);
      return res.status(400).json({
        status: 'error',
        message: 'Deskripsi modul wajib diisi.',
      });
    }

    if (!uploadedFile) {
      return res.status(400).json({
        status: 'error',
        message: 'File PDF modul wajib diunggah.',
      });
    }

    if (!isValidPdfFile(uploadedFile.path)) {
      safeUnlink(uploadedFile.path);
      return res.status(400).json({
        status: 'error',
        message: 'Isi file bukan dokumen PDF yang valid.',
      });
    }

    // Ambil NIDN terbaru dari VIEW (aman jika NIDN dosen pernah diedit Admin)
    const dosenNidn = await getDosenNidn(req.user.id_akun);
    if (!dosenNidn) {
      safeUnlink(uploadedFile.path);
      return res.status(403).json({
        status: 'error',
        message: 'Data dosen pembuat modul tidak ditemukan.',
      });
    }

    const namaFileClean = sanitizePdfDisplayName(uploadedFile.originalname);
    const relativeFilePath = buildRelativeFilePath(uploadedFile.filename);

    const spResult = await pool.query(
      'CALL sp_tambah_modul($1, $2, $3, $4, $5, NULL)',
      [dosenNidn, judulClean, deskripsiClean, namaFileClean, relativeFilePath]
    );

    const newModulId = spResult.rows[0]?.p_id_modul;
    const createdRes = await pool.query(
      `SELECT id_modul, nidn, nama_dosen, judul_modul, deskripsi, nama_file, file_path,
              jumlah_challenge, created_at, updated_at
       FROM v_daftar_modul
       WHERE id_modul = $1`,
      [newModulId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Modul berhasil ditambahkan.',
      data: createdRes.rows[0] || { id_modul: newModulId },
    });
  } catch (err) {
    safeUnlink(uploadedFile?.path);
    console.error('createModul error:', err);
    const mapped = mapPgError(err, 'Gagal menambahkan modul.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// PUT /api/moduls/:id (multipart/form-data atau JSON jika tanpa ganti file)
const updateModul = async (req, res) => {
  const uploadedFile = req.file;
  const modulId = parsePositiveInt(req.params.id);

  if (!modulId) {
    safeUnlink(uploadedFile?.path);
    return res.status(400).json({
      status: 'error',
      message: 'ID modul tidak valid.',
    });
  }

  try {
    const existingRes = await pool.query(
      `SELECT id_modul, nidn, file_path
       FROM v_daftar_modul
       WHERE id_modul = $1`,
      [modulId]
    );

    if (existingRes.rows.length === 0) {
      safeUnlink(uploadedFile?.path);
      return res.status(404).json({
        status: 'error',
        message: 'Modul tidak ditemukan.',
      });
    }

    const existing = existingRes.rows[0];

    if (req.user.role === 'DOSEN') {
      const dosenNidn = await getDosenNidn(req.user.id_akun);
      if (!dosenNidn || dosenNidn !== existing.nidn) {
        safeUnlink(uploadedFile?.path);
        return res.status(403).json({
          status: 'error',
          message: 'Anda hanya dapat mengubah modul milik Anda sendiri.',
        });
      }
    }

    const body = req.body || {};

    let judulClean = null;
    if (body.judul_modul !== undefined && body.judul_modul !== null) {
      if (typeof body.judul_modul !== 'string' || body.judul_modul.trim() === '') {
        safeUnlink(uploadedFile?.path);
        return res.status(400).json({
          status: 'error',
          message: 'Judul modul tidak boleh kosong.',
        });
      }
      const trimmed = body.judul_modul.trim();
      if (trimmed.length > 100) {
        safeUnlink(uploadedFile?.path);
        return res.status(400).json({
          status: 'error',
          message: 'Judul modul maksimal 100 karakter.',
        });
      }
      judulClean = trimmed;
    }

    let deskripsiClean = null;
    if (body.deskripsi !== undefined && body.deskripsi !== null) {
      if (typeof body.deskripsi !== 'string' || body.deskripsi.trim() === '') {
        safeUnlink(uploadedFile?.path);
        return res.status(400).json({
          status: 'error',
          message: 'Deskripsi modul tidak boleh kosong.',
        });
      }
      deskripsiClean = body.deskripsi.trim();
    }

    let namaFileBaru = null;
    let relativeFilePathBaru = null;

    if (uploadedFile) {
      if (!isValidPdfFile(uploadedFile.path)) {
        safeUnlink(uploadedFile.path);
        return res.status(400).json({
          status: 'error',
          message: 'Isi file bukan dokumen PDF yang valid.',
        });
      }
      namaFileBaru = sanitizePdfDisplayName(uploadedFile.originalname);
      relativeFilePathBaru = buildRelativeFilePath(uploadedFile.filename);
    }

    await pool.query('CALL sp_ubah_modul($1, $2, $3, $4, $5)', [
      modulId,
      judulClean,
      deskripsiClean,
      namaFileBaru,
      relativeFilePathBaru,
    ]);

    // Hapus file fisik lama hanya setelah SP sukses memperbarui database
    if (relativeFilePathBaru && relativeFilePathBaru !== existing.file_path) {
      safeUnlink(resolveSafeUploadPath(existing.file_path));
    }

    const updatedRes = await pool.query(
      `SELECT id_modul, nidn, nama_dosen, judul_modul, deskripsi, nama_file, file_path,
              jumlah_challenge, created_at, updated_at
       FROM v_daftar_modul
       WHERE id_modul = $1`,
      [modulId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Modul berhasil diperbarui.',
      data: updatedRes.rows[0],
    });
  } catch (err) {
    safeUnlink(uploadedFile?.path);
    console.error('updateModul error:', err);
    const mapped = mapPgError(err, 'Gagal memperbarui modul.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// DELETE /api/moduls/:id
const deleteModul = async (req, res) => {
  const modulId = parsePositiveInt(req.params.id);
  if (!modulId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID modul tidak valid.',
    });
  }

  try {
    const existingRes = await pool.query(
      `SELECT id_modul, nidn, file_path
       FROM v_daftar_modul
       WHERE id_modul = $1`,
      [modulId]
    );

    if (existingRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Modul tidak ditemukan.',
      });
    }

    const existing = existingRes.rows[0];

    if (req.user.role === 'DOSEN') {
      const dosenNidn = await getDosenNidn(req.user.id_akun);
      if (!dosenNidn || dosenNidn !== existing.nidn) {
        return res.status(403).json({
          status: 'error',
          message: 'Anda hanya dapat menghapus modul milik Anda sendiri.',
        });
      }
    }

    const spResult = await pool.query('CALL sp_hapus_modul($1, NULL)', [modulId]);
    const filePathLama = spResult.rows[0]?.p_file_path_lama || existing.file_path;

    safeUnlink(resolveSafeUploadPath(filePathLama));

    return res.status(200).json({
      status: 'success',
      message: 'Modul berhasil dihapus.',
    });
  } catch (err) {
    console.error('deleteModul error:', err);
    const mapped = mapPgError(err, 'Gagal menghapus modul.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

module.exports = {
  getAllModuls,
  getModulById,
  downloadModul,
  createModul,
  updateModul,
  deleteModul,
};