const pool = require('../config/db');
const { mapPgError } = require('../utils/pgErrorHelper');

const PG_INT_MAX = 2147483647;
const PG_SMALLINT_MAX = 32767;
const VALID_KUNCI = ['A', 'B', 'C', 'D'];
const JUDUL_CHALLENGE_REGEX = /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/;

const LABEL_PREDIKAT = {
  A: 'Excellent',
  AB: 'Very good',
  B: 'Good',
  BC: 'Fair',
  C: 'Satisfactory',
  D: 'Passing',
  E: 'Poor',
};

const parsePositiveInt = (raw, max = PG_INT_MAX) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 && num <= max ? num : null;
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

const formatHasilRow = (row) => {
  if (!row) return null;
  return {
    id_hasil: row.id_hasil,
    skor_mentah: Number(row.skor_mentah),
    skor_akhir: Number(row.skor_akhir),
    jumlah_percobaan: Number(row.jumlah_percobaan),
    predikat: row.predikat,
    label_predikat: LABEL_PREDIKAT[row.predikat] || null,
    bobot_nilai: Number(row.bobot_nilai),
    submitted_at: row.submitted_at,
    updated_at: row.updated_at,
  };
};

const validateJudulChallenge = (raw) => {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { error: 'Judul challenge wajib diisi.' };
  }
  const clean = raw.trim();
  if (clean.length > 100) {
    return { error: 'Judul challenge maksimal 100 karakter.' };
  }
  if (!JUDUL_CHALLENGE_REGEX.test(clean)) {
    return {
      error: 'Judul challenge hanya boleh berisi huruf, angka, dan spasi tunggal (tanpa simbol).',
    };
  }
  return { value: clean };
};

const validateSoalList = (rawSoal) => {
  if (!Array.isArray(rawSoal) || rawSoal.length === 0) {
    return { error: 'Daftar soal wajib berupa array dan minimal berisi 1 soal.' };
  }

  const usedNomor = new Set();
  const cleanedList = [];

  for (let i = 0; i < rawSoal.length; i++) {
    const item = rawSoal[i];
    const label = `Soal ke-${i + 1}`;

    if (!item || typeof item !== 'object') {
      return { error: `${label} tidak valid.` };
    }

    let nomorSoal = i + 1;
    if (item.nomor_soal !== undefined && item.nomor_soal !== null && item.nomor_soal !== '') {
      const parsedNomor = parsePositiveInt(item.nomor_soal, PG_SMALLINT_MAX);
      if (!parsedNomor) {
        return { error: `${label}: nomor_soal harus berupa angka bulat 1-${PG_SMALLINT_MAX}.` };
      }
      nomorSoal = parsedNomor;
    }

    if (usedNomor.has(nomorSoal)) {
      return { error: `Nomor soal ${nomorSoal} terduplikasi di dalam daftar soal.` };
    }
    usedNomor.add(nomorSoal);

    const pertanyaan = typeof item.pertanyaan === 'string' ? item.pertanyaan.trim() : '';
    if (!pertanyaan) {
      return { error: `${label}: pertanyaan wajib diisi.` };
    }

    const opsiKeys = ['opsi_a', 'opsi_b', 'opsi_c', 'opsi_d'];
    const opsiClean = {};
    const opsiLowerSet = new Set();

    for (const key of opsiKeys) {
      const val = typeof item[key] === 'string' ? item[key].trim() : '';
      if (!val) {
        return { error: `${label}: ${key} wajib diisi.` };
      }
      if (val.length > 255) {
        return { error: `${label}: ${key} maksimal 255 karakter.` };
      }
      const lower = val.toLowerCase();
      if (opsiLowerSet.has(lower)) {
        return { error: `${label}: setiap pilihan jawaban (opsi A-D) harus berbeda.` };
      }
      opsiLowerSet.add(lower);
      opsiClean[key] = val;
    }

    const kunci = typeof item.kunci_jawaban === 'string'
      ? item.kunci_jawaban.trim().toUpperCase()
      : '';
    if (!VALID_KUNCI.includes(kunci)) {
      return { error: `${label}: kunci_jawaban wajib salah satu dari A, B, C, atau D.` };
    }

    cleanedList.push({
      nomor_soal: nomorSoal,
      pertanyaan,
      ...opsiClean,
      kunci_jawaban: kunci,
    });
  }

  return { value: cleanedList };
};

// GET /api/challenges?search=...&id_modul=...&nidn=...
const getAllChallenges = async (req, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const nidn = typeof req.query.nidn === 'string' ? req.query.nidn.trim() : '';
    const rawIdModul = req.query.id_modul;

    const conditions = [];
    const params = [];

    if (rawIdModul !== undefined && String(rawIdModul).trim() !== '') {
      const idModul = parsePositiveInt(rawIdModul);
      if (!idModul) {
        return res.status(400).json({
          status: 'error',
          message: 'Filter id_modul tidak valid.',
        });
      }
      params.push(idModul);
      conditions.push(`id_modul = $${params.length}`);
    }

    if (nidn) {
      params.push(nidn);
      conditions.push(`nidn = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(judul_challenge ILIKE $${idx} OR judul_modul ILIKE $${idx} OR nama_dosen ILIKE $${idx})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT id_challenge, id_modul, judul_modul, nidn, nama_dosen, judul_challenge,
              jumlah_soal, created_at, updated_at
       FROM v_daftar_challenge
       ${whereClause}
       ORDER BY id_challenge DESC`,
      params
    );

    let data = result.rows;

    // Untuk mahasiswa, sisipkan status & hasil pengerjaan pribadinya jika sudah pernah submit
    if (req.user.role === 'MAHASISWA' && data.length > 0) {
      const mhsNim = await getUserNomorInduk(req.user.id_akun, 'MAHASISWA');
      if (mhsNim) {
        const hasilRes = await pool.query(
          `SELECT id_hasil, id_challenge, skor_mentah, skor_akhir, jumlah_percobaan,
                  predikat, bobot_nilai, submitted_at, updated_at
           FROM v_progres_challenge
           WHERE nim = $1`,
          [mhsNim]
        );
        const hasilMap = new Map(hasilRes.rows.map((r) => [r.id_challenge, formatHasilRow(r)]));
        data = data.map((item) => ({
          ...item,
          hasil_saya: hasilMap.get(item.id_challenge) || null,
        }));
      }
    }

    return res.status(200).json({
      status: 'success',
      data,
    });
  } catch (err) {
    console.error('getAllChallenges error:', err);
    const mapped = mapPgError(err, 'Gagal memuat daftar challenge.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// GET /api/challenges/:id
const getChallengeById = async (req, res) => {
  const challengeId = parsePositiveInt(req.params.id);
  if (!challengeId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID challenge tidak valid.',
    });
  }

  try {
    const metaRes = await pool.query(
      `SELECT id_challenge, id_modul, judul_modul, nidn, nama_dosen, judul_challenge,
              jumlah_soal, created_at, updated_at
       FROM v_daftar_challenge
       WHERE id_challenge = $1`,
      [challengeId]
    );

    if (metaRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Challenge tidak ditemukan.',
      });
    }

    const challenge = metaRes.rows[0];
    let soalRows;
    let hasilSaya = null;

    if (req.user.role === 'DOSEN') {
      const soalRes = await pool.query(
        `SELECT id_soal, id_challenge, nomor_soal, pertanyaan,
                opsi_a, opsi_b, opsi_c, opsi_d, kunci_jawaban, created_at, updated_at
         FROM v_soal_challenge_dosen
         WHERE id_challenge = $1
         ORDER BY nomor_soal ASC`,
        [challengeId]
      );
      soalRows = soalRes.rows;
    } else {
      const soalRes = await pool.query(
        `SELECT id_soal, id_challenge, nomor_soal, pertanyaan,
                opsi_a, opsi_b, opsi_c, opsi_d
         FROM v_soal_challenge_mahasiswa
         WHERE id_challenge = $1
         ORDER BY nomor_soal ASC`,
        [challengeId]
      );
      soalRows = soalRes.rows;

      const mhsNim = await getUserNomorInduk(req.user.id_akun, 'MAHASISWA');
      if (mhsNim) {
        const hasilRes = await pool.query(
          `SELECT id_hasil, skor_mentah, skor_akhir, jumlah_percobaan,
                  predikat, bobot_nilai, submitted_at, updated_at
           FROM v_progres_challenge
           WHERE id_challenge = $1 AND nim = $2`,
          [challengeId, mhsNim]
        );
        hasilSaya = formatHasilRow(hasilRes.rows[0] || null);
      }
    }

    return res.status(200).json({
      status: 'success',
      data: {
        ...challenge,
        ...(req.user.role === 'MAHASISWA' ? { hasil_saya: hasilSaya } : {}),
        soal: soalRows,
      },
    });
  } catch (err) {
    console.error('getChallengeById error:', err);
    const mapped = mapPgError(err, 'Gagal memuat detail challenge.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// POST /api/challenges
const createChallenge = async (req, res) => {
  const body = req.body || {};
  const idModul = parsePositiveInt(body.id_modul);
  if (!idModul) {
    return res.status(400).json({
      status: 'error',
      message: 'id_modul wajib diisi dengan angka bulat positif yang valid.',
    });
  }

  const judulRes = validateJudulChallenge(body.judul_challenge);
  if (judulRes.error) {
    return res.status(400).json({ status: 'error', message: judulRes.error });
  }

  const soalRes = validateSoalList(body.soal);
  if (soalRes.error) {
    return res.status(400).json({ status: 'error', message: soalRes.error });
  }

  let client;
  try {
    const modulCheck = await pool.query(
      'SELECT id_modul FROM v_daftar_modul WHERE id_modul = $1',
      [idModul]
    );
    if (modulCheck.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Modul yang dipilih tidak ditemukan.',
      });
    }

    const dosenNidn = await getUserNomorInduk(req.user.id_akun, 'DOSEN');
    if (!dosenNidn) {
      return res.status(403).json({
        status: 'error',
        message: 'Data dosen pembuat challenge tidak ditemukan.',
      });
    }

    client = await pool.connect();
    await client.query('BEGIN');

    const spChallengeRes = await client.query(
      'CALL sp_tambah_challenge($1::int, $2::varchar, $3::varchar, NULL)',
      [idModul, dosenNidn, judulRes.value]
    );
    const newChallengeId = spChallengeRes.rows[0]?.p_id_challenge;

    for (const s of soalRes.value) {
      await client.query(
        `CALL sp_tambah_soal(
           $1::int, $2::smallint, $3::text,
           $4::varchar, $5::varchar, $6::varchar, $7::varchar,
           $8::char(1), NULL
         )`,
        [
          newChallengeId,
          s.nomor_soal,
          s.pertanyaan,
          s.opsi_a,
          s.opsi_b,
          s.opsi_c,
          s.opsi_d,
          s.kunci_jawaban,
        ]
      );
    }

    await client.query('COMMIT');

    const [createdMeta, createdSoal] = await Promise.all([
      pool.query(
        `SELECT id_challenge, id_modul, judul_modul, nidn, nama_dosen, judul_challenge,
                jumlah_soal, created_at, updated_at
         FROM v_daftar_challenge
         WHERE id_challenge = $1`,
        [newChallengeId]
      ),
      pool.query(
        `SELECT id_soal, id_challenge, nomor_soal, pertanyaan,
                opsi_a, opsi_b, opsi_c, opsi_d, kunci_jawaban, created_at, updated_at
         FROM v_soal_challenge_dosen
         WHERE id_challenge = $1
         ORDER BY nomor_soal ASC`,
        [newChallengeId]
      ),
    ]);

    return res.status(201).json({
      status: 'success',
      message: 'Challenge beserta daftar soal berhasil dibuat.',
      data: {
        ...createdMeta.rows[0],
        soal: createdSoal.rows,
      },
    });
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Rollback createChallenge error:', rollbackErr.message);
      }
    }
    console.error('createChallenge error:', err);
    const mapped = mapPgError(err, 'Gagal menambahkan challenge.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  } finally {
    if (client) client.release();
  }
};

// PUT /api/challenges/:id
const updateChallenge = async (req, res) => {
  const challengeId = parsePositiveInt(req.params.id);
  if (!challengeId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID challenge tidak valid.',
    });
  }

  const body = req.body || {};
  const hasIdModul = body.id_modul !== undefined && body.id_modul !== null;
  const hasJudul = body.judul_challenge !== undefined && body.judul_challenge !== null;
  const hasSoal = body.soal !== undefined;

  if (!hasIdModul && !hasJudul && !hasSoal) {
    return res.status(400).json({
      status: 'error',
      message: 'Minimal satu field (id_modul, judul_challenge, atau soal) harus dikirim.',
    });
  }

  let idModulBaru = null;
  if (hasIdModul) {
    idModulBaru = parsePositiveInt(body.id_modul);
    if (!idModulBaru) {
      return res.status(400).json({
        status: 'error',
        message: 'id_modul tidak valid.',
      });
    }
  }

  let judulBaru = null;
  if (hasJudul) {
    const judulRes = validateJudulChallenge(body.judul_challenge);
    if (judulRes.error) {
      return res.status(400).json({ status: 'error', message: judulRes.error });
    }
    judulBaru = judulRes.value;
  }

  let soalBaru = null;
  if (hasSoal) {
    const soalRes = validateSoalList(body.soal);
    if (soalRes.error) {
      return res.status(400).json({ status: 'error', message: soalRes.error });
    }
    soalBaru = soalRes.value;
  }

  let client;
  try {
    const existingRes = await pool.query(
      'SELECT id_challenge, nidn FROM v_daftar_challenge WHERE id_challenge = $1',
      [challengeId]
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Challenge tidak ditemukan.',
      });
    }

    const dosenNidn = await getUserNomorInduk(req.user.id_akun, 'DOSEN');
    if (!dosenNidn || dosenNidn !== existingRes.rows[0].nidn) {
      return res.status(403).json({
        status: 'error',
        message: 'Anda hanya dapat mengubah challenge milik Anda sendiri.',
      });
    }

    if (idModulBaru !== null) {
      const modulCheck = await pool.query(
        'SELECT id_modul FROM v_daftar_modul WHERE id_modul = $1',
        [idModulBaru]
      );
      if (modulCheck.rows.length === 0) {
        return res.status(404).json({
          status: 'error',
          message: 'Modul tujuan tidak ditemukan.',
        });
      }
    }

    client = await pool.connect();
    await client.query('BEGIN');

    if (idModulBaru !== null || judulBaru !== null) {
      await client.query(
        'CALL sp_ubah_challenge($1::int, $2::int, $3::varchar)',
        [challengeId, idModulBaru, judulBaru]
      );
    }

    if (soalBaru !== null) {
      const oldSoalRes = await client.query(
        'SELECT id_soal FROM v_soal_challenge_dosen WHERE id_challenge = $1',
        [challengeId]
      );
      for (const oldSoal of oldSoalRes.rows) {
        await client.query('CALL sp_hapus_soal($1::int)', [oldSoal.id_soal]);
      }

      for (const s of soalBaru) {
        await client.query(
          `CALL sp_tambah_soal(
             $1::int, $2::smallint, $3::text,
             $4::varchar, $5::varchar, $6::varchar, $7::varchar,
             $8::char(1), NULL
           )`,
          [
            challengeId,
            s.nomor_soal,
            s.pertanyaan,
            s.opsi_a,
            s.opsi_b,
            s.opsi_c,
            s.opsi_d,
            s.kunci_jawaban,
          ]
        );
      }
    }

    await client.query('COMMIT');

    const [updatedMeta, updatedSoal] = await Promise.all([
      pool.query(
        `SELECT id_challenge, id_modul, judul_modul, nidn, nama_dosen, judul_challenge,
                jumlah_soal, created_at, updated_at
         FROM v_daftar_challenge
         WHERE id_challenge = $1`,
        [challengeId]
      ),
      pool.query(
        `SELECT id_soal, id_challenge, nomor_soal, pertanyaan,
                opsi_a, opsi_b, opsi_c, opsi_d, kunci_jawaban, created_at, updated_at
         FROM v_soal_challenge_dosen
         WHERE id_challenge = $1
         ORDER BY nomor_soal ASC`,
        [challengeId]
      ),
    ]);

    return res.status(200).json({
      status: 'success',
      message: 'Challenge berhasil diperbarui.',
      data: {
        ...updatedMeta.rows[0],
        soal: updatedSoal.rows,
      },
    });
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Rollback updateChallenge error:', rollbackErr.message);
      }
    }
    console.error('updateChallenge error:', err);
    const mapped = mapPgError(err, 'Gagal memperbarui challenge.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  } finally {
    if (client) client.release();
  }
};

// DELETE /api/challenges/:id
const deleteChallenge = async (req, res) => {
  const challengeId = parsePositiveInt(req.params.id);
  if (!challengeId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID challenge tidak valid.',
    });
  }

  try {
    const existingRes = await pool.query(
      'SELECT id_challenge, nidn FROM v_daftar_challenge WHERE id_challenge = $1',
      [challengeId]
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Challenge tidak ditemukan.',
      });
    }

    const dosenNidn = await getUserNomorInduk(req.user.id_akun, 'DOSEN');
    if (!dosenNidn || dosenNidn !== existingRes.rows[0].nidn) {
      return res.status(403).json({
        status: 'error',
        message: 'Anda hanya dapat menghapus challenge milik Anda sendiri.',
      });
    }

    await pool.query('CALL sp_hapus_challenge($1::int)', [challengeId]);

    return res.status(200).json({
      status: 'success',
      message: 'Challenge berhasil dihapus.',
    });
  } catch (err) {
    console.error('deleteChallenge error:', err);
    const mapped = mapPgError(err, 'Gagal menghapus challenge.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

// POST /api/challenges/:id/submit
const submitChallenge = async (req, res) => {
  const challengeId = parsePositiveInt(req.params.id);
  if (!challengeId) {
    return res.status(400).json({
      status: 'error',
      message: 'ID challenge tidak valid.',
    });
  }

  const body = req.body || {};
  const daftarJawaban = body.jawaban;

  if (!Array.isArray(daftarJawaban) || daftarJawaban.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Format body wajib berisi array "jawaban" yang tidak kosong.',
    });
  }

  try {
    const mhsNim = await getUserNomorInduk(req.user.id_akun, 'MAHASISWA');
    if (!mhsNim) {
      return res.status(403).json({
        status: 'error',
        message: 'Data mahasiswa tidak ditemukan.',
      });
    }

    const challengeRes = await pool.query(
      'SELECT id_challenge, judul_challenge FROM v_daftar_challenge WHERE id_challenge = $1',
      [challengeId]
    );
    if (challengeRes.rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'Challenge tidak ditemukan.',
      });
    }

    const soalRes = await pool.query(
      `SELECT id_soal, kunci_jawaban
       FROM v_soal_challenge_dosen
       WHERE id_challenge = $1
       ORDER BY nomor_soal ASC`,
      [challengeId]
    );

    if (soalRes.rows.length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Challenge ini belum memiliki soal.',
      });
    }

    const kunciMap = new Map(soalRes.rows.map((r) => [r.id_soal, r.kunci_jawaban]));
    const answeredIds = new Set();
    let jumlahBenar = 0;

    for (let i = 0; i < daftarJawaban.length; i++) {
      const item = daftarJawaban[i];
      if (!item || typeof item !== 'object') {
        return res.status(400).json({
          status: 'error',
          message: `Item jawaban ke-${i + 1} tidak valid.`,
        });
      }

      const idSoal = parsePositiveInt(item.id_soal);
      if (!idSoal || !kunciMap.has(idSoal)) {
        return res.status(400).json({
          status: 'error',
          message: `Item jawaban ke-${i + 1}: id_soal tidak ditemukan pada challenge ini.`,
        });
      }

      if (answeredIds.has(idSoal)) {
        return res.status(400).json({
          status: 'error',
          message: `Jawaban untuk id_soal ${idSoal} dikirim lebih dari satu kali.`,
        });
      }
      answeredIds.add(idSoal);

      const pilihan = typeof item.jawaban === 'string'
        ? item.jawaban.trim().toUpperCase()
        : '';
      if (!VALID_KUNCI.includes(pilihan)) {
        return res.status(400).json({
          status: 'error',
          message: `Item jawaban ke-${i + 1}: pilihan jawaban wajib A, B, C, atau D.`,
        });
      }

      if (pilihan === kunciMap.get(idSoal)) {
        jumlahBenar += 1;
      }
    }

    const totalSoal = soalRes.rows.length;
    const skorMentah = Number(((jumlahBenar / totalSoal) * 100).toFixed(2));

    // Trigger DB otomatis menghitung jumlah_percobaan, skor_akhir (penalti), dan predikat
    const spRes = await pool.query(
      'CALL sp_submit_hasil_challenge($1::int, $2::varchar, $3::decimal(5,2), NULL, NULL, NULL)',
      [challengeId, mhsNim, skorMentah]
    );

    const hasilViewRes = await pool.query(
      `SELECT id_hasil, skor_mentah, skor_akhir, jumlah_percobaan,
              predikat, bobot_nilai, submitted_at, updated_at
       FROM v_progres_challenge
       WHERE id_challenge = $1 AND nim = $2`,
      [challengeId, mhsNim]
    );

    const outRow = spRes.rows[0] || {};
    const hasilFinal = formatHasilRow(hasilViewRes.rows[0]) || {
      skor_mentah: skorMentah,
      skor_akhir: Number(outRow.p_skor_akhir),
      jumlah_percobaan: Number(outRow.p_jumlah_percobaan),
      predikat: outRow.p_predikat,
      label_predikat: LABEL_PREDIKAT[outRow.p_predikat] || null,
    };

    return res.status(200).json({
      status: 'success',
      message: 'Jawaban challenge berhasil dikirim dan dinilai.',
      data: {
        id_challenge: challengeId,
        judul_challenge: challengeRes.rows[0].judul_challenge,
        nim: mhsNim,
        total_soal: totalSoal,
        jumlah_benar: jumlahBenar,
        ...hasilFinal,
      },
    });
  } catch (err) {
    console.error('submitChallenge error:', err);
    const mapped = mapPgError(err, 'Gagal mengirim jawaban challenge.');
    return res.status(mapped.status).json({
      status: 'error',
      message: mapped.message,
    });
  }
};

module.exports = {
  getAllChallenges,
  getChallengeById,
  createChallenge,
  updateChallenge,
  deleteChallenge,
  submitChallenge,
};