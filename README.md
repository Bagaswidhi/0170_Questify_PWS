# Questify — REST API & Web Testbench

Questify adalah backend **REST API** untuk platform pembelajaran berbasis modul PDF dan kuis (*challenge*) yang dibangun untuk proyek mata kuliah **Pengembangan Web Service (PWS)**. Repo ini juga menyertakan **Web Testbench UI** bawaan sehingga seluruh fitur—autentikasi JWT, manajemen pengguna, upload/download PDF privat, pengerjaan kuis dengan penalti percobaan ulang, hingga analitik nilai—dapat diuji langsung melalui satu URL Vercel bersama dokumentasi **Swagger UI**.

* **Live Demo (Web Testbench):** `https://<URL-VERCEL-KAMU>`
* **Swagger UI:** `https://<URL-VERCEL-KAMU>/api-docs`
* **OpenAPI Spec (JSON):** `https://<URL-VERCEL-KAMU>/api-docs.json`
* **Health Check:** `https://<URL-VERCEL-KAMU>/api/health`

---

## Cara Kerja Sistem Secara Umum

```text
Browser (Web Testbench UI) / Klien API (Postman / Swagger UI)
                         │
                         ▼
        Express REST API (Vercel Serverless)
        ├── Auth Middleware (JWT Bearer + RBAC)
        ├── Multer (memoryStorage) untuk validasi PDF
        ├── Swagger UI (/api-docs) & OpenAPI (/api-docs.json)
        │
        ├──► Sequelize ORM (SSL) ──► Supabase PostgreSQL
        │                            (Akun, TU, Dosen, Mahasiswa,
        │                             Modul, Challenge, Soal, Hasil,
        │                             Refresh Token, Trigger Penilaian)
        │
        └──► @supabase/supabase-js ─► Supabase Storage (Private Bucket: moduls)
```

1. **Autentikasi & Otorisasi (JWT + RBAC):**
   Pengguna login melalui `POST /api/auth/login` untuk memperoleh `accessToken` (masa berlaku singkat) dan `refreshToken` (disimpan dalam bentuk hash di database). Setiap endpoint terlindungi memeriksa token serta role (`ADMIN`, `DOSEN`, atau `MAHASISWA`). Saat `accessToken` kedaluwarsa, `POST /api/auth/refresh` merotasi `refreshToken` secara atomik.
2. **Manajemen Pengguna Satu Pintu:**
   Tidak ada registrasi mandiri. Seluruh pembuatan, pengubahan, pencarian, dan penghapusan akun lintas role dikelola terpusat oleh **Admin/TU** melalui `/api/users`.
3. **Penyimpanan Modul PDF Privat:**
   File PDF yang diunggah dosen divalidasi (ekstensi `.pdf`, MIME type, dan *magic bytes* `%PDF-`) di memori (`multer.memoryStorage`) lalu disimpan ke bucket **privat** `moduls` di **Supabase Storage** (bukan disk lokal, agar kompatibel dengan Vercel Serverless). Pengunduhan wajib melewati `GET /api/moduls/:id/download` yang dilindungi JWT.
4. **Challenge, Kerahasiaan Kunci, & Penilaian Otomatis:**
   * Role **Dosen** menerima `kunci_jawaban` saat melihat detail soal, sedangkan role **Mahasiswa** tidak.
   * Saat mahasiswa mengirim jawaban ke `POST /api/challenges/:id/submit`, backend menghitung skor mentah lalu **trigger PostgreSQL** otomatis menghitung `jumlah_percobaan`, penalti `skor_akhir` untuk percobaan ulang (misalnya percobaan ke-1 pengali `1.00`, ke-2 pengali `0.79`), `predikat`, dan `bobot_nilai`.
5. **Analitik Progres:**
   Dosen dapat melihat ringkasan kelas, distribusi predikat, statistik per challenge, serta detail pengumpulan mahasiswa; sementara mahasiswa hanya dapat melihat riwayat nilai pribadinya.

---

## Peran Pengguna & Hak Akses

| Role | Hak Akses Utama |
| :--- | :--- |
| **ADMIN** (TU) | Mengelola seluruh akun pengguna (`ADMIN`, `DOSEN`, `MAHASISWA`) lewat `/api/users` |
| **DOSEN** | Mengelola modul PDF & challenge/soal miliknya sendiri, mengunduh PDF, serta memantau analitik kelas |
| **MAHASISWA** | Melihat & mengunduh modul PDF, mengerjakan/mengulang challenge, dan memantau riwayat nilai pribadi |

---

## Tech Stack

| Lapisan | Teknologi |
| :--- | :--- |
| Runtime & Framework | Node.js, Express 5 |
| ORM & Database | Sequelize 6, PostgreSQL (Supabase via Session/Transaction Pooler + SSL) |
| Object Storage | Supabase Storage (`@supabase/supabase-js`, bucket privat `moduls`) |
| Autentikasi & Keamanan | `jsonwebtoken`, `bcryptjs`, `helmet`, `cors` |
| Upload Berkas | `multer` (`memoryStorage`) |
| Dokumentasi API | OpenAPI 3.0.3, `swagger-ui-express` (lokal) & CDN Swagger UI (Vercel) |
| Web Testbench | HTML, CSS (*glassmorphism*), Vanilla JavaScript (tanpa *inline script*) |
| Deployment | Vercel (`@vercel/node`) |

---

## Struktur Proyek

```text
├── database/
│   ├── 001_init_schema.sql   # Skema tabel, relasi, view, & trigger penilaian PostgreSQL
│   └── seed.js               # Script pengisian akun awal (Admin, Dosen, Mahasiswa)
├── public/
│   ├── index.html            # Halaman Web Testbench UI
│   ├── styles.css            # Styling UI
│   └── app.js                # Logika klien UI, auto-refresh JWT, modal, & grafik bar
├── src/
│   ├── config/               # Konfigurasi Sequelize (config.js, db.js) & Supabase client
│   ├── controllers/          # Logika Auth, Users, Moduls, Challenges, Analytics
│   ├── docs/openapi.js       # Spesifikasi OpenAPI 3.0.3 terpusat
│   ├── middlewares/          # Verifikasi JWT/RBAC & Multer upload PDF
│   ├── models/               # Definisi model & asosiasi Sequelize
│   ├── routes/               # Routing Express per resource
│   ├── utils/                # Helper hash token & pemetaan error PostgreSQL
│   └── app.js                # Entry point Express & Vercel
├── .env.example              # Template variabel environment
├── package.json
└── vercel.json               # Konfigurasi build & routing Vercel (includeFiles: public/**)
```

---

## Ringkasan Endpoint API

| Grup | Method & Endpoint | Akses | Deskripsi |
| :--- | :--- | :--- | :--- |
| **Health** | `GET /api/health` | Publik | Cek status server |
| **Auth** | `POST /api/auth/login` | Publik | Login dan dapatkan `accessToken` & `refreshToken` |
| | `POST /api/auth/refresh` | Publik | Rotasi `refreshToken` dan terbitkan token baru |
| | `POST /api/auth/logout` | Semua Role | Logout dan cabut `refreshToken` |
| | `GET /api/auth/me` | Semua Role | Ambil profil pengguna yang sedang login |
| **Users** | `GET /api/users` | `ADMIN` | Daftar & pencarian pengguna (`?search=&role=`) |
| | `GET /api/users/:id` | `ADMIN` | Detail pengguna |
| | `POST /api/users` | `ADMIN` | Tambah pengguna (field spesifik per role) |
| | `PUT /api/users/:id` | `ADMIN` | Perbarui pengguna / pindah role |
| | `DELETE /api/users/:id` | `ADMIN` | Hapus pengguna (selain akun sendiri) |
| **Moduls** | `GET /api/moduls` | `DOSEN`, `MAHASISWA` | Daftar & pencarian modul (`?search=&nidn=`) |
| | `GET /api/moduls/:id` | `DOSEN`, `MAHASISWA` | Detail modul |
| | `GET /api/moduls/:id/download` | `DOSEN`, `MAHASISWA` | Unduh PDF modul dari bucket privat Supabase |
| | `POST /api/moduls` | `DOSEN` | Tambah modul + unggah PDF (`multipart/form-data`) |
| | `PUT /api/moduls/:id` | `DOSEN` (pemilik) | Perbarui modul / ganti PDF |
| | `DELETE /api/moduls/:id` | `DOSEN` (pemilik) | Hapus modul beserta objek PDF di Supabase |
| **Challenges** | `GET /api/challenges` | `DOSEN`, `MAHASISWA` | Daftar & pencarian challenge (`?search=&id_modul=&nidn=`) |
| | `GET /api/challenges/:id` | `DOSEN`, `MAHASISWA` | Detail challenge & soal (tanpa kunci untuk Mahasiswa) |
| | `POST /api/challenges` | `DOSEN` | Buat challenge beserta daftar soal |
| | `PUT /api/challenges/:id` | `DOSEN` (pemilik) | Perbarui metadata dan/atau ganti seluruh soal |
| | `DELETE /api/challenges/:id` | `DOSEN` (pemilik) | Hapus challenge |
| | `POST /api/challenges/:id/submit` | `MAHASISWA` | Kirim jawaban & hitung nilai otomatis |
| **Analytics** | `GET /api/analytics/progress` | `DOSEN` | Statistik kelas & detail nilai mahasiswa |
| | `GET /api/analytics/my-progress` | `MAHASISWA` | Ringkasan & riwayat nilai pribadi |

Detail schema *request/response*, contoh body, dan uji coba interaktif tersedia di `/api-docs`.

---

## Menjalankan Secara Lokal

### 1. Clone & Install Dependencies
```bash
git clone [https://github.com/Bagaswidhi/0170_Questify_PWS.git](https://github.com/Bagaswidhi/0170_Questify_PWS.git)
cd 0170_Questify_PWS
npm install
```

### 2. Siapkan Supabase
1. Buat project baru di Supabase, lalu jalankan isi `database/001_init_schema.sql` pada **SQL Editor** (hapus/komentari perintah `CREATE DATABASE` atau `\c` jika ada).
2. Di menu **Storage**, buat bucket baru bernama **`moduls`** dengan status **Private**.
3. Ambil parameter koneksi **Session Pooler** (port `5432`) melalui tombol **Connect**, serta **Project URL** (tanpa `/rest/v1`) dan **Secret / `service_role` Key** dari pengaturan API project.

### 3. Atur Environment Variables
Salin `.env.example` menjadi `.env`, lalu isi nilainya:
```bash
cp .env.example .env
```
*(Di Windows PowerShell, gunakan `Copy-Item .env.example .env`.)*

### 4. Seed Akun Awal & Jalankan Server
```bash
node database/seed.js
npm run dev
```
Setelah berjalan, buka:
* Web Testbench: `http://localhost:3000`
* Swagger UI: `http://localhost:3000/api-docs`
* Health Check: `http://localhost:3000/api/health`

---

## Akun Demo (Hasil `seed.js`)

| Role | Email | Password |
| :--- | :--- | :--- |
| `ADMIN` | `admin@questify.ac.id` | `admin123` |
| `DOSEN` | `dosen@questify.ac.id` | `dosen123` |
| `MAHASISWA` | `mahasiswa@questify.ac.id` | `mhs123` |

---

## Catatan Deployment Vercel

* Set `NODE_ENV=production` beserta seluruh variabel `DB_*`, `SUPABASE_*`, dan `JWT_*` pada menu **Environment Variables** di dashboard Vercel (variabel `PORT` tidak perlu diisi).
* Pastikan `SUPABASE_URL` hanya berupa alamat dasar `https://<project-ref>.supabase.co` tanpa akhiran `/rest/v1` atau tanda `/` di akhir.
* **Batas Ukuran PDF:** meskipun `multer` membatasi ukuran maksimal 10 MB di lokal, fungsi serverless Vercel membatasi payload *request/response* maksimal **4,5 MB**. Untuk pengujian di Vercel, gunakan file PDF berukuran **di bawah 4 MB**.
* Setiap kali mengubah *Environment Variables* di dashboard Vercel, lakukan **Redeploy** agar perubahan aktif.


## Progress Mingguan (Weekly Progress)

Berikut adalah linimasa perancangan dan pengembangan proyek **Questify** yang direkonstruksi berdasarkan tahapan penyusunan dokumen SRS serta riwayat *git commit* repositori:

📅 **Minggu 9 (13 November 2026 - 19 November 2026)**
* **Analisis Kebutuhan & Perancangan Awal SRS** ( `dokumen-srs` ): Studi kasus pembelajaran mata kuliah Implementasi Basis Data (IBD), identifikasi tiga peran pengguna (`ADMIN` / Tata Usaha, `DOSEN`, `MAHASISWA`), serta perumusan awal 33 spesifikasi kebutuhan fungsional (`REQ-01` s.d. `REQ-33`).

📅 **Minggu 10 (20 November 2026 - 26 November 2026)**
* **Pemodelan Alur Sistem & Basis Data** ( `dokumen-srs` ): Perancangan 14 *Activity Diagram* 3-*swimlane*, penyusunan ERD Konseptual 6 entitas (`AKUN`, `TU`, `DOSEN`, `MAHASISWA`, `MODUL`, `CHALLENGE`), serta pemetaan relasi dan aturan integritas referensial.

📅 **Minggu 11 (27 November 2026 - 3 Desember 2026)**
* **Penyusunan Spesifikasi Teknis & Kamus Data** ( `dokumen-srs` ): Penulisan detail Kamus Data untuk keenam tabel basis data, perancangan mekanisme penyimpanan modul luring berbasis *Local File Storage* (`context.filesDir`) tanpa Room, serta penyusunan kebutuhan non-fungsional dan keamanan RBAC.

📅 **Minggu 12 (4 Desember 2026 - 5 Desember 2026)**
* **Finalisasi Dokumen SRS Questify** ( `dokumen-srs` ): Sinkronisasi entitas `MODUL` dan `CHALLENGE` pada ERD Konseptual dengan Kamus Data, koreksi kardinalitas relasi `1:N` Dosen–Mahasiswa, penyusunan daftar singkatan dan akronim (Subbab 1.6), serta pembersihan akhir dokumen SRS.

📅 **Minggu 13 (6 Desember 2026 - 12 Desember 2026)**
* **Inisialisasi Repositori & Struktur Proyek Backend** ( `e367e2a` , `8d04b48` , `adaeb74` , `1985389` , `e294f92` , `b51c724` , `b9caabe` , `6727a97` , `65eda4b` ): *Initial commit*, pembuatan kerangka direktori `database`, `config`, `controllers`, `middlewares`, `routes`, dan `app.js`, serta konfigurasi `package.json` beserta skrip `start` dan `dev`.
* **Skema Basis Data PostgreSQL & Seeding Awal** ( `ba3605e` , `3a06a58` , `6518376` ): Implementasi migrasi DDL 6 tabel (`akun`, `tu`, `dosen`, `mahasiswa`, `modul`, `challenge`) lengkap dengan *trigger* `updated_at`, konfigurasi koneksi *pool* `pg` dan `dotenv`, serta skrip *seeding* awal (`seed.js`) untuk akun Admin (`tu`), Dosen Pengampu Utama (`id_dosen = 1`), dan Mahasiswa contoh.
* **Autentikasi JWT, RBAC & Entry Point Server** ( `e576ba1` , `77921c2` , `3f25fd7` , `64f3d6a` ): Pengaturan awal server Express (`app.js`) dan *middleware* keamanan, implementasi verifikasi JWT serta otorisasi peran (`authMiddleware.js`), dan pembuatan *endpoint* `login`, `refresh`, `logout`, serta pengambilan profil (`authController.js`, `authRoutes.js`).
* **Manajemen Pengguna Terpusat (Admin)** ( `0a810cd` , `b981365` ): Implementasi operasi CRUDS pengguna (`userController.js`, `userRoutes.js`) dengan transaksi ACID PostgreSQL, pencarian waktu nyata, filter peran, validasi otorisasi Admin, serta pencegahan penghapusan akun yang sedang aktif.

📅 **Minggu 14 (13 Desember 2026 - 16 Desember 2026)**
* **Manajemen Modul Pembelajaran IBD & Unduhan PDF** ( `c757684` , `0632e8f` , `0d841ea` ): Konfigurasi *middleware* unggah Multer (`uploadMiddleware.js`) dengan validasi MIME `application/pdf` dan batas ukuran 10 MB, implementasi CRUDS modul oleh Dosen pemilik (`modulController.js`), pembersihan berkas fisik lama, serta *endpoint* unduhan berkas PDF untuk Mahasiswa (`modulRoutes.js`).
* **Manajemen Challenge & Attempt-Based Range Grading** ( `fe09441` , `e68ea8d` , `0dbc2fa` , `f92aa04` , `efe0d3d` , `3fbf7a4` , `2c00983` , `0052b75` , `10b6002` ): Implementasi lengkap CRUDS *master challenge* (`getAllChallenges`, `getChallengeById`, `createChallenge`, `updateChallenge`, `deleteChallenge`) beserta rute terproteksi (`challengeRoutes.js`), *endpoint* pengiriman jawaban berulang (`submitChallenge`), dan pembaruan mesin kalkulasi penilaian otomatis berdasarkan faktor pengali `jumlah_percobaan` yang selaras dengan tabel *Score Convention*.
* **Analitik & Grafik Perkembangan Mahasiswa** ( `e43d647` , `d3a2eba` , `1f3ca43` ): Implementasi *endpoint* agregasi kemajuan kelas dan rincian percobaan mahasiswa untuk grafik Dosen (`getClassProgressAnalytics`), *endpoint* riwayat nilai pribadi Mahasiswa (`getMyProgress`), serta rute analitik (`analyticsRoutes.js`).
