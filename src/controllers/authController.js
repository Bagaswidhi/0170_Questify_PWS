const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { hashRefreshToken } = require('../utils/tokenHelper');
const { mapPgError } = require('../utils/pgErrorHelper');

const mapProfileFromView = (row) => {
  if (!row) return null;
  if (row.role === 'ADMIN') {
    return {
      nip: row.nomor_induk,
      nama_tu: row.nama_lengkap,
    };
  }
  if (row.role === 'DOSEN') {
    return {
      nidn: row.nomor_induk,
      nama_dosen: row.nama_lengkap,
    };
  }
  if (row.role === 'MAHASISWA') {
    return {
      nim: row.nomor_induk,
      nama_mhs: row.nama_lengkap,
      kelas: row.kelas,
    };
  }
  return null;
};

const generateTokens = (payload) => {
  const accessToken = jwt.sign(payload, process.env.JWT_ACCESS_SECRET, {
    expiresIn: process.env.JWT_ACCESS_EXPIRES || '15m',
  });
  // jti menjamin hash SHA-256 refresh token selalu unik walau dibuat di detik yang sama
  const refreshToken = jwt.sign(
    { ...payload, jti: crypto.randomUUID() },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: process.env.JWT_REFRESH_EXPIRES || '7d' }
  );
  return { accessToken, refreshToken };
};

const getTokenTtlSeconds = (token) => {
  const decoded = jwt.decode(token);
  if (!decoded || !decoded.exp) return 60;
  return Math.max(1, decoded.exp - Math.floor(Date.now() / 1000));
};

// POST /api/auth/login
const login = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({
        status: 'error',
        message: 'Email dan password wajib diisi.',
      });
    }

    const akunResult = await pool.query(
      `SELECT id_akun, email, password_hash, role, nama_lengkap, nomor_induk, kelas
       FROM v_auth_login
       WHERE LOWER(email) = LOWER($1)`,
      [String(email).trim()]
    );

    if (akunResult.rows.length === 0) {
      return res.status(401).json({
        status: 'error',
        message: 'Email atau password salah.',
      });
    }

    const akun = akunResult.rows[0];
    const isPasswordValid = await bcrypt.compare(String(password), akun.password_hash);

    if (!isPasswordValid) {
      return res.status(401).json({
        status: 'error',
        message: 'Email atau password salah.',
      });
    }

    const tokenPayload = {
      id_akun: akun.id_akun,
      email: akun.email,
      role: akun.role,
      nomor_induk: akun.nomor_induk,
    };

    const { accessToken, refreshToken } = generateTokens(tokenPayload);
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const refreshTtlSeconds = getTokenTtlSeconds(refreshToken);

    await pool.query(
      `CALL sp_simpan_refresh_token(
         $1,
         $2,
         (CURRENT_TIMESTAMP + make_interval(secs => $3))::timestamp,
         NULL
       )`,
      [akun.id_akun, refreshTokenHash, refreshTtlSeconds]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Login berhasil.',
      data: {
        accessToken,
        refreshToken,
        user: {
          id_akun: akun.id_akun,
          email: akun.email,
          role: akun.role,
          profile: mapProfileFromView(akun),
        },
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    const mapped = mapPgError(err, 'Terjadi kesalahan pada server saat proses login.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// POST /api/auth/refresh
const refresh = async (req, res) => {
  const { refreshToken } = req.body || {};

  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(400).json({
      status: 'error',
      message: 'Refresh Token wajib disertakan.',
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
  } catch (err) {
    return res.status(401).json({
      status: 'error',
      message: 'Refresh Token kedaluwarsa atau tidak valid. Silakan login kembali.',
    });
  }

  try {
    const oldTokenHash = hashRefreshToken(refreshToken);

    const activeTokenRes = await pool.query(
      `SELECT id_akun
       FROM v_refresh_token_aktif
       WHERE token_hash = $1`,
      [oldTokenHash]
    );

    if (
      activeTokenRes.rows.length === 0 ||
      activeTokenRes.rows[0].id_akun !== decoded.id_akun
    ) {
      return res.status(401).json({
        status: 'error',
        message: 'Refresh Token sudah tidak berlaku. Silakan login kembali.',
      });
    }

    // Ambil ulang profil terbaru agar perubahan email/role/nomor_induk langsung terbawa
    const profilRes = await pool.query(
      `SELECT id_akun, email, role, nama_lengkap, nomor_induk, kelas
       FROM v_profil_pengguna
       WHERE id_akun = $1`,
      [decoded.id_akun]
    );

    if (profilRes.rows.length === 0) {
      return res.status(401).json({
        status: 'error',
        message: 'Akun pengguna tidak ditemukan. Silakan login kembali.',
      });
    }

    const akun = profilRes.rows[0];
    const newPayload = {
      id_akun: akun.id_akun,
      email: akun.email,
      role: akun.role,
      nomor_induk: akun.nomor_induk,
    };

    const { accessToken, refreshToken: newRefreshToken } = generateTokens(newPayload);
    const newTokenHash = hashRefreshToken(newRefreshToken);
    const refreshTtlSeconds = getTokenTtlSeconds(newRefreshToken);

    await pool.query(
      `CALL sp_rotasi_refresh_token(
         $1,
         $2,
         (CURRENT_TIMESTAMP + make_interval(secs => $3))::timestamp,
         NULL,
         NULL
       )`,
      [oldTokenHash, newTokenHash, refreshTtlSeconds]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Access Token berhasil diperbarui.',
      data: {
        accessToken,
        refreshToken: newRefreshToken,
      },
    });
  } catch (err) {
    if (err.code === 'P0001') {
      return res.status(401).json({
        status: 'error',
        message: 'Refresh Token sudah tidak berlaku atau dicabut. Silakan login kembali.',
      });
    }
    console.error('Refresh error:', err);
    const mapped = mapPgError(err, 'Gagal memperbarui Access Token.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// POST /api/auth/logout
const logout = async (req, res) => {
  try {
    const { refreshToken } = req.body || {};
    if (refreshToken && typeof refreshToken === 'string') {
      const tokenHash = hashRefreshToken(refreshToken);
      await pool.query('CALL sp_cabut_refresh_token($1, NULL)', [tokenHash]);
    }

    return res.status(200).json({
      status: 'success',
      message: 'Berhasil Logout.',
    });
  } catch (err) {
    console.error('Logout error:', err);
    const mapped = mapPgError(err, 'Gagal memproses logout.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// GET /api/auth/me
const getMe = async (req, res) => {
  try {
    const profilRes = await pool.query(
      `SELECT id_akun, email, role, nama_lengkap, nomor_induk, kelas
       FROM v_profil_pengguna
       WHERE id_akun = $1`,
      [req.user.id_akun]
    );

    if (profilRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Pengguna tidak ditemukan.',
      });
    }

    const akun = profilRes.rows[0];
    return res.status(200).json({
      status: 'success',
      data: {
        id_akun: akun.id_akun,
        email: akun.email,
        role: akun.role,
        profile: mapProfileFromView(akun),
      },
    });
  } catch (err) {
    console.error('GetMe error:', err);
    const mapped = mapPgError(err, 'Gagal mengambil profil pengguna.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

module.exports = { login, refresh, logout, getMe };