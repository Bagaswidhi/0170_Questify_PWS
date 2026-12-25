const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { mapPgError } = require('../utils/pgErrorHelper');

const VALID_ROLES = ['ADMIN', 'DOSEN', 'MAHASISWA'];
const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const NAMA_REGEX = /^[A-Za-z]+( [A-Za-z]+)*$/;
const ANGKA_REGEX = /^[0-9]+$/;
const KELAS_REGEX = /^[A-Z]$/;

const MAX_LENGTH_BY_ROLE = {
  ADMIN: { field: 'nip', label: 'NIP', max: 18 },
  DOSEN: { field: 'nidn', label: 'NIDN', max: 10 },
  MAHASISWA: { field: 'nim', label: 'NIM', max: 11 },
};

const parsePositiveInt = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const getAdminNip = async (idAkunAdmin) => {
  const res = await pool.query(
    `SELECT nomor_induk
     FROM v_profil_pengguna
     WHERE id_akun = $1 AND role = 'ADMIN'`,
    [idAkunAdmin]
  );
  return res.rows[0]?.nomor_induk || null;
};

const extractRoleFields = (body, role) => {
  if (role === 'ADMIN') {
    return {
      rawNomor: body.nip,
      rawNama: body.nama_tu,
      rawKelas: undefined,
      nomorField: 'nip',
      nomorLabel: 'NIP',
      namaLabel: 'Nama TU',
    };
  }
  if (role === 'DOSEN') {
    return {
      rawNomor: body.nidn,
      rawNama: body.nama_dosen,
      rawKelas: undefined,
      nomorField: 'nidn',
      nomorLabel: 'NIDN',
      namaLabel: 'Nama Dosen',
    };
  }
  return {
    rawNomor: body.nim,
    rawNama: body.nama_mhs,
    rawKelas: body.kelas,
    nomorField: 'nim',
    nomorLabel: 'NIM',
    namaLabel: 'Nama Mahasiswa',
  };
};

const validateNomorInduk = (rawValue, role) => {
  const config = MAX_LENGTH_BY_ROLE[role];
  if (typeof rawValue !== 'string' || rawValue.trim() === '') {
    return { error: `${config.label} wajib diisi.` };
  }
  const clean = rawValue.trim();
  if (!ANGKA_REGEX.test(clean)) {
    return { error: `${config.label} hanya boleh berisi angka.` };
  }
  if (clean.length > config.max) {
    return { error: `${config.label} maksimal ${config.max} digit.` };
  }
  return { value: clean };
};

const validateNama = (rawValue, label) => {
  if (typeof rawValue !== 'string' || rawValue.trim() === '') {
    return { error: `${label} wajib diisi.` };
  }
  const clean = rawValue.trim();
  if (!NAMA_REGEX.test(clean)) {
    return { error: `${label} hanya boleh berisi huruf dan spasi tunggal (tanpa angka/simbol).` };
  }
  if (clean.length > 100) {
    return { error: `${label} maksimal 100 karakter.` };
  }
  return { value: clean };
};

const validateKelas = (rawValue) => {
  if (typeof rawValue !== 'string' || rawValue.trim() === '') {
    return { error: 'Kelas wajib diisi.' };
  }
  const clean = rawValue.trim().toUpperCase();
  if (!KELAS_REGEX.test(clean)) {
    return { error: 'Kelas hanya boleh berupa 1 huruf abjad (A-Z).' };
  }
  return { value: clean };
};

// GET /api/users?search=...&role=...
const getAllUsers = async (req, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const roleRaw = typeof req.query.role === 'string' ? req.query.role.trim().toUpperCase() : '';

    const conditions = [];
    const params = [];

    if (roleRaw) {
      if (!VALID_ROLES.includes(roleRaw)) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter role tidak valid. Gunakan ADMIN, DOSEN, atau MAHASISWA.',
        });
      }
      params.push(roleRaw);
      conditions.push(`role = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(email ILIKE $${idx} OR nama_lengkap ILIKE $${idx} OR nomor_induk ILIKE $${idx})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT id_akun, nip_tu, email, role, nama_lengkap, nomor_induk, kelas, created_at, updated_at
       FROM v_profil_pengguna
       ${whereClause}
       ORDER BY id_akun DESC`,
      params
    );

    return res.status(200).json({
      status: 'success',
      data: result.rows,
    });
  } catch (err) {
    console.error('getAllUsers error:', err);
    const mapped = mapPgError(err, 'Gagal memuat daftar pengguna.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// GET /api/users/:id
const getUserById = async (req, res) => {
  const userId = parsePositiveInt(req.params.id);
  if (!userId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID pengguna tidak valid.',
    });
  }

  try {
    const result = await pool.query(
      `SELECT id_akun, nip_tu, email, role, nama_lengkap, nomor_induk, kelas, created_at, updated_at
       FROM v_profil_pengguna
       WHERE id_akun = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Pengguna tidak ditemukan.',
      });
    }

    return res.status(200).json({
      status: 'success',
      data: result.rows[0],
    });
  } catch (err) {
    console.error('getUserById error:', err);
    const mapped = mapPgError(err, 'Gagal memuat detail pengguna.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// POST /api/users
const createUser = async (req, res) => {
  try {
    const body = req.body || {};
    const emailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const passwordRaw = typeof body.password === 'string' ? body.password : '';
    const roleClean = typeof body.role === 'string' ? body.role.trim().toUpperCase() : '';

    if (!emailRaw || !EMAIL_REGEX.test(emailRaw) || emailRaw.length > 100) {
      return res.status(400).json({
        status: 'error',
        message: 'Email wajib diisi dengan format valid (maksimal 100 karakter).',
      });
    }

    if (!passwordRaw || passwordRaw.trim().length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Password wajib diisi dan tidak boleh hanya spasi.',
      });
    }

    if (passwordRaw.length < 6) {
      return res.status(400).json({
        status: 'error',
        message: 'Password minimal 6 karakter.',
      });
    }

    if (!VALID_ROLES.includes(roleClean)) {
      return res.status(400).json({
        status: 'error',
        message: 'Role tidak valid. Gunakan ADMIN, DOSEN, atau MAHASISWA.',
      });
    }

    const fields = extractRoleFields(body, roleClean);
    const nomorRes = validateNomorInduk(fields.rawNomor, roleClean);
    if (nomorRes.error) {
      return res.status(400).json({ status: 'error', message: nomorRes.error });
    }

    const namaRes = validateNama(fields.rawNama, fields.namaLabel);
    if (namaRes.error) {
      return res.status(400).json({ status: 'error', message: namaRes.error });
    }

    let kelasClean = null;
    if (roleClean === 'MAHASISWA') {
      const kelasRes = validateKelas(fields.rawKelas);
      if (kelasRes.error) {
        return res.status(400).json({ status: 'error', message: kelasRes.error });
      }
      kelasClean = kelasRes.value;
    }

    // Ambil NIP terbaru Admin pembuat dari VIEW (bukan langsung dari claim JWT lama)
    const adminNip = await getAdminNip(req.user.id_akun);
    if (!adminNip) {
      return res.status(403).json({
        status: 'error',
        message: 'Data Admin (TU) pembuat tidak ditemukan.',
      });
    }

    const passwordHash = await bcrypt.hash(passwordRaw, 10);

    const spResult = await pool.query(
      'CALL sp_tambah_pengguna($1, $2, $3, $4, $5, $6, $7, NULL)',
      [adminNip, emailRaw, passwordHash, roleClean, nomorRes.value, namaRes.value, kelasClean]
    );

    const newIdAkun = spResult.rows[0]?.p_id_akun;
    const createdRes = await pool.query(
      `SELECT id_akun, nip_tu, email, role, nama_lengkap, nomor_induk, kelas, created_at, updated_at
       FROM v_profil_pengguna
       WHERE id_akun = $1`,
      [newIdAkun]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Data pengguna berhasil ditambahkan.',
      data: createdRes.rows[0] || { id_akun: newIdAkun },
    });
  } catch (err) {
    console.error('createUser error:', err);
    const mapped = mapPgError(err, 'Gagal menambahkan data pengguna.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// PUT /api/users/:id
const updateUser = async (req, res) => {
  const userId = parsePositiveInt(req.params.id);
  if (!userId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID pengguna tidak valid.',
    });
  }

  try {
    const existingRes = await pool.query(
      `SELECT id_akun, role
       FROM v_profil_pengguna
       WHERE id_akun = $1`,
      [userId]
    );

    if (existingRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Pengguna tidak ditemukan.',
      });
    }

    const body = req.body || {};
    const roleLama = existingRes.rows[0].role;
    const roleInput =
      body.role !== undefined && body.role !== null && String(body.role).trim() !== ''
        ? String(body.role).trim().toUpperCase()
        : roleLama;

    if (!VALID_ROLES.includes(roleInput)) {
      return res.status(400).json({
        status: 'error',
        message: 'Role tidak valid. Gunakan ADMIN, DOSEN, atau MAHASISWA.',
      });
    }

    const isRoleBerubah = roleInput !== roleLama;

    // Email opsional saat edit; jika dikirim tidak boleh kosong/invalid
    let emailClean = null;
    if (body.email !== undefined && body.email !== null) {
      if (typeof body.email !== 'string' || body.email.trim() === '') {
        return res.status(400).json({ status: 'error', message: 'Email tidak boleh kosong.' });
      }
      const trimmedEmail = body.email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(trimmedEmail) || trimmedEmail.length > 100) {
        return res.status(400).json({
          status: 'error',
          message: 'Format email tidak valid (maksimal 100 karakter).',
        });
      }
      emailClean = trimmedEmail;
    }

    // Password opsional saat edit; jika "" atau tidak dikirim, biarkan password lama
    let passwordHash = null;
    if (body.password !== undefined && body.password !== null && body.password !== '') {
      if (typeof body.password !== 'string' || body.password.trim().length === 0) {
        return res.status(400).json({
          status: 'error',
          message: 'Password tidak boleh hanya spasi.',
        });
      }
      if (body.password.length < 6) {
        return res.status(400).json({
          status: 'error',
          message: 'Password minimal 6 karakter.',
        });
      }
      passwordHash = await bcrypt.hash(body.password, 10);
    }

    const fields = extractRoleFields(body, roleInput);

    // Jika role diubah, seluruh field profil role baru wajib diisi
    let nomorIndukClean = null;
    if (isRoleBerubah || (fields.rawNomor !== undefined && fields.rawNomor !== null)) {
      const nomorRes = validateNomorInduk(fields.rawNomor, roleInput);
      if (nomorRes.error) {
        return res.status(400).json({ status: 'error', message: nomorRes.error });
      }
      nomorIndukClean = nomorRes.value;
    }

    let namaLengkapClean = null;
    if (isRoleBerubah || (fields.rawNama !== undefined && fields.rawNama !== null)) {
      const namaRes = validateNama(fields.rawNama, fields.namaLabel);
      if (namaRes.error) {
        return res.status(400).json({ status: 'error', message: namaRes.error });
      }
      namaLengkapClean = namaRes.value;
    }

    let kelasClean = null;
    if (
      roleInput === 'MAHASISWA' &&
      (isRoleBerubah || (fields.rawKelas !== undefined && fields.rawKelas !== null))
    ) {
      const kelasRes = validateKelas(fields.rawKelas);
      if (kelasRes.error) {
        return res.status(400).json({ status: 'error', message: kelasRes.error });
      }
      kelasClean = kelasRes.value;
    }

    await pool.query('CALL sp_ubah_pengguna($1, $2, $3, $4, $5, $6, $7)', [
      userId,
      emailClean,
      passwordHash,
      roleInput,
      nomorIndukClean,
      namaLengkapClean,
      kelasClean,
    ]);

    const updatedRes = await pool.query(
      `SELECT id_akun, nip_tu, email, role, nama_lengkap, nomor_induk, kelas, created_at, updated_at
       FROM v_profil_pengguna
       WHERE id_akun = $1`,
      [userId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Data pengguna berhasil diperbarui.',
      data: updatedRes.rows[0],
    });
  } catch (err) {
    console.error('updateUser error:', err);
    const mapped = mapPgError(err, 'Gagal memperbarui data pengguna.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// DELETE /api/users/:id
const deleteUser = async (req, res) => {
  const userId = parsePositiveInt(req.params.id);
  if (!userId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID pengguna tidak valid.',
    });
  }

  try {
    await pool.query('CALL sp_hapus_pengguna($1, $2)', [userId, req.user.id_akun]);

    return res.status(200).json({
      status: 'success',
      message: 'Data pengguna berhasil dihapus.',
    });
  } catch (err) {
    console.error('deleteUser error:', err);
    const mapped = mapPgError(err, 'Gagal menghapus data pengguna.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

module.exports = {
  getAllUsers,
  getUserById,
  createUser,
  updateUser,
  deleteUser,
};