const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');

const ADMIN_NIP_DEFAULT = '198501012010011001';

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let adminNip = ADMIN_NIP_DEFAULT;

    const daftarSeed = [
      {
        email: 'admin@questify.ac.id',
        password: 'admin123',
        role: 'ADMIN',
        nomor_induk: ADMIN_NIP_DEFAULT,
        nama_lengkap: 'Staf Tata Usaha IBD', // huruf & spasi tunggal saja
        kelas: null,
      },
      {
        email: 'dosen@questify.ac.id',
        password: 'dosen123',
        role: 'DOSEN',
        nomor_induk: '0512088901',
        nama_lengkap: 'Dosen Pengampu IBD', // tanpa gelar/tanda baca sesuai CHECK
        kelas: null,
      },
      {
        email: 'mahasiswa@questify.ac.id',
        password: 'mhs123',
        role: 'MAHASISWA',
        nomor_induk: '20240140001',
        nama_lengkap: 'Bagas Satya Widhi',
        kelas: 'A', // tepat 1 huruf kapital sesuai CHECK & CHAR(1)
      },
    ];

    for (const user of daftarSeed) {
      const existing = await client.query(
        'SELECT id_akun, nomor_induk FROM v_profil_pengguna WHERE LOWER(email) = LOWER($1)',
        [user.email]
      );

      if (existing.rows.length > 0) {
        if (user.role === 'ADMIN') {
          adminNip = existing.rows[0].nomor_induk;
        }
        console.log(`Lewati ${user.email} (sudah terdaftar).`);
        continue;
      }

      const hashedPassword = await bcrypt.hash(user.password, 10);
      await client.query(
        'CALL sp_tambah_pengguna($1, $2, $3, $4, $5, $6, $7, NULL)',
        [
          adminNip,
          user.email,
          hashedPassword,
          user.role,
          user.nomor_induk,
          user.nama_lengkap,
          user.kelas,
        ]
      );

      if (user.role === 'ADMIN') {
        adminNip = user.nomor_induk;
      }
      console.log(`Berhasil seed ${user.role}: ${user.email}`);
    }

    await client.query('COMMIT');
    console.log('Seeding awal selesai.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Gagal melakukan seeding:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();