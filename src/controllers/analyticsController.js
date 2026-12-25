const pool = require('../config/db');
const { mapPgError } = require('../utils/pgErrorHelper');

const PG_INT_MAX = 2147483647;
const VALID_PREDIKAT = ['A', 'AB', 'B', 'BC', 'C', 'D', 'E'];
const KELAS_REGEX = /^[A-Z]$/;

const LABEL_PREDIKAT = {
  A: 'Excellent',
  AB: 'Very good',
  B: 'Good',
  BC: 'Fair',
  C: 'Satisfactory',
  D: 'Passing',
  E: 'Poor',
};

const parsePositiveInt = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 && num <= PG_INT_MAX ? num : null;
};

const getUserNomorInduk = async (idAkun, expectedRole) => {
  const res = await pool.query(
    `SELECT nomor_induk
     FROM v_profil_pengguna
     WHERE id_akun = $1 AND role = $2`,
    [idAkun, expectedRole]
  );
  return res.rows[0]?.nomor_induk || null;
};

const buildDistribusiPredikat = (rows) => {
  const distribusi = { A: 0, AB: 0, B: 0, BC: 0, C: 0, D: 0, E: 0 };
  for (const row of rows) {
    if (distribusi[row.predikat] !== undefined) {
      distribusi[row.predikat] += 1;
    }
  }
  return distribusi;
};

const formatProgresRow = (row) => ({
  id_hasil: row.id_hasil,
  id_challenge: row.id_challenge,
  judul_challenge: row.judul_challenge,
  id_modul: row.id_modul,
  judul_modul: row.judul_modul,
  nidn: row.nidn,
  nama_dosen: row.nama_dosen,
  nim: row.nim,
  nama_mhs: row.nama_mhs,
  kelas: row.kelas,
  skor_mentah: Number(row.skor_mentah),
  skor_akhir: Number(row.skor_akhir),
  jumlah_percobaan: Number(row.jumlah_percobaan),
  predikat: row.predikat,
  label_predikat: LABEL_PREDIKAT[row.predikat] || null,
  bobot_nilai: Number(row.bobot_nilai),
  submitted_at: row.submitted_at,
  updated_at: row.updated_at,
});

const formatRingkasanChallengeRow = (row) => ({
  id_challenge: row.id_challenge,
  judul_challenge: row.judul_challenge,
  id_modul: row.id_modul,
  judul_modul: row.judul_modul,
  jumlah_peserta: Number(row.jumlah_peserta),
  rata_rata_skor_akhir: Number(row.rata_rata_skor_akhir),
  skor_tertinggi: Number(row.skor_tertinggi),
  skor_terendah: Number(row.skor_terendah),
  rata_rata_percobaan: Number(row.rata_rata_percobaan),
});

// GET /api/analytics/progress?id_challenge=...&id_modul=...&kelas=...&predikat=...&search=...
const getClassProgressAnalytics = async (req, res) => {
  try {
    const dosenNidn = await getUserNomorInduk(req.user.id_akun, 'DOSEN');
    if (!dosenNidn) {
      return res.status(403).json({
        status: 'error',
        message: 'Data dosen tidak ditemukan.',
      });
    }

    const progresConditions = ['nidn = $1'];
    const progresParams = [dosenNidn];

    const summaryConditions = ['c.nidn = $1'];
    const summaryParams = [dosenNidn];

    if (req.query.id_challenge !== undefined && String(req.query.id_challenge).trim() !== '') {
      const idChallenge = parsePositiveInt(req.query.id_challenge);
      if (!idChallenge) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter id_challenge tidak valid.',
        });
      }
      progresParams.push(idChallenge);
      progresConditions.push(`id_challenge = $${progresParams.length}`);

      summaryParams.push(idChallenge);
      summaryConditions.push(`r.id_challenge = $${summaryParams.length}`);
    }

    if (req.query.id_modul !== undefined && String(req.query.id_modul).trim() !== '') {
      const idModul = parsePositiveInt(req.query.id_modul);
      if (!idModul) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter id_modul tidak valid.',
        });
      }
      progresParams.push(idModul);
      progresConditions.push(`id_modul = $${progresParams.length}`);

      summaryParams.push(idModul);
      summaryConditions.push(`r.id_modul = $${summaryParams.length}`);
    }

    if (req.query.kelas !== undefined && String(req.query.kelas).trim() !== '') {
      const kelas = String(req.query.kelas).trim().toUpperCase();
      if (!KELAS_REGEX.test(kelas)) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter kelas harus berupa 1 huruf abjad (A-Z).',
        });
      }
      progresParams.push(kelas);
      progresConditions.push(`kelas = $${progresParams.length}`);
    }

    if (req.query.predikat !== undefined && String(req.query.predikat).trim() !== '') {
      const predikat = String(req.query.predikat).trim().toUpperCase();
      if (!VALID_PREDIKAT.includes(predikat)) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter predikat tidak valid. Gunakan A, AB, B, BC, C, D, atau E.',
        });
      }
      progresParams.push(predikat);
      progresConditions.push(`predikat = $${progresParams.length}`);
    }

    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
      progresParams.push(`%${search}%`);
      const idx = progresParams.length;
      progresConditions.push(
        `(nim ILIKE $${idx} OR nama_mhs ILIKE $${idx} OR judul_challenge ILIKE $${idx} OR judul_modul ILIKE $${idx})`
      );
    }

    const [progresRes, summaryRes] = await Promise.all([
      pool.query(
        `SELECT id_hasil, id_challenge, judul_challenge, id_modul, judul_modul,
                nidn, nama_dosen, nim, nama_mhs, kelas,
                skor_mentah, skor_akhir, jumlah_percobaan, predikat, bobot_nilai,
                submitted_at, updated_at
         FROM v_progres_challenge
         WHERE ${progresConditions.join(' AND ')}
         ORDER BY submitted_at DESC`,
        progresParams
      ),
      pool.query(
        `SELECT r.id_challenge, r.judul_challenge, r.id_modul, r.judul_modul,
                r.jumlah_peserta, r.rata_rata_skor_akhir, r.skor_tertinggi,
                r.skor_terendah, r.rata_rata_percobaan
         FROM v_ringkasan_analitik_challenge r
         INNER JOIN v_daftar_challenge c ON c.id_challenge = r.id_challenge
         WHERE ${summaryConditions.join(' AND ')}
         ORDER BY r.id_challenge DESC`,
        summaryParams
      ),
    ]);

    const detailProgres = progresRes.rows.map(formatProgresRow);
    const totalPengumpulan = detailProgres.length;
    const totalMahasiswaUnik = new Set(detailProgres.map((r) => r.nim)).size;
    const rataRataSkorAkhir = totalPengumpulan > 0
      ? Number(
          (detailProgres.reduce((acc, r) => acc + r.skor_akhir, 0) / totalPengumpulan).toFixed(2)
        )
      : 0;
    const rataRataBobot = totalPengumpulan > 0
      ? Number(
          (detailProgres.reduce((acc, r) => acc + r.bobot_nilai, 0) / totalPengumpulan).toFixed(2)
        )
      : 0;

    return res.status(200).json({
      status: 'success',
      data: {
        ringkasan_keseluruhan: {
          total_pengumpulan: totalPengumpulan,
          total_mahasiswa_unik: totalMahasiswaUnik,
          rata_rata_skor_akhir: rataRataSkorAkhir,
          rata_rata_bobot: rataRataBobot,
          distribusi_predikat: buildDistribusiPredikat(detailProgres),
        },
        ringkasan_per_challenge: summaryRes.rows.map(formatRingkasanChallengeRow),
        detail_progres: detailProgres,
      },
    });
  } catch (err) {
    console.error('getClassProgressAnalytics error:', err);
    const mapped = mapPgError(err, 'Gagal memuat analitik progres kelas.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// GET /api/analytics/my-progress?id_challenge=...&id_modul=...&search=...
const getMyProgress = async (req, res) => {
  try {
    const mhsNim = await getUserNomorInduk(req.user.id_akun, 'MAHASISWA');
    if (!mhsNim) {
      return res.status(403).json({
        status: 'error',
        message: 'Data mahasiswa tidak ditemukan.',
      });
    }

    const conditions = ['nim = $1'];
    const params = [mhsNim];

    if (req.query.id_challenge !== undefined && String(req.query.id_challenge).trim() !== '') {
      const idChallenge = parsePositiveInt(req.query.id_challenge);
      if (!idChallenge) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter id_challenge tidak valid.',
        });
      }
      params.push(idChallenge);
      conditions.push(`id_challenge = $${params.length}`);
    }

    if (req.query.id_modul !== undefined && String(req.query.id_modul).trim() !== '') {
      const idModul = parsePositiveInt(req.query.id_modul);
      if (!idModul) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter id_modul tidak valid.',
        });
      }
      params.push(idModul);
      conditions.push(`id_modul = $${params.length}`);
    }

    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(judul_challenge ILIKE $${idx} OR judul_modul ILIKE $${idx})`);
    }

    const [riwayatRes, totalChallengeRes] = await Promise.all([
      pool.query(
        `SELECT id_hasil, id_challenge, judul_challenge, id_modul, judul_modul,
                nidn, nama_dosen, nim, nama_mhs, kelas,
                skor_mentah, skor_akhir, jumlah_percobaan, predikat, bobot_nilai,
                submitted_at, updated_at
         FROM v_progres_challenge
         WHERE ${conditions.join(' AND ')}
         ORDER BY submitted_at DESC`,
        params
      ),
      pool.query(
        'SELECT COUNT(*)::INTEGER AS total_challenge_tersedia FROM v_daftar_challenge'
      ),
    ]);

    const riwayat = riwayatRes.rows.map(formatProgresRow);
    const totalDikerjakan = riwayat.length;
    const rataRataSkorAkhir = totalDikerjakan > 0
      ? Number((riwayat.reduce((acc, r) => acc + r.skor_akhir, 0) / totalDikerjakan).toFixed(2))
      : 0;
    const rataRataBobot = totalDikerjakan > 0
      ? Number((riwayat.reduce((acc, r) => acc + r.bobot_nilai, 0) / totalDikerjakan).toFixed(2))
      : 0;
    const skorTertinggi = totalDikerjakan > 0
      ? Math.max(...riwayat.map((r) => r.skor_akhir))
      : 0;

    return res.status(200).json({
      status: 'success',
      data: {
        ringkasan: {
          total_challenge_tersedia: totalChallengeRes.rows[0]?.total_challenge_tersedia || 0,
          total_challenge_dikerjakan: totalDikerjakan,
          rata_rata_skor_akhir: rataRataSkorAkhir,
          rata_rata_bobot: rataRataBobot,
          skor_tertinggi: skorTertinggi,
          distribusi_predikat: buildDistribusiPredikat(riwayat),
        },
        riwayat,
      },
    });
  } catch (err) {
    console.error('getMyProgress error:', err);
    const mapped = mapPgError(err, 'Gagal memuat riwayat progres pribadi.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

module.exports = {
  getClassProgressAnalytics,
  getMyProgress,
};