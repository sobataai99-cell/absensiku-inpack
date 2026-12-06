# AbsensiKu — DEPLOY NOTES (untuk koordinator)

Aplikasi absensi lapangan untuk Inpack Solution. Dibangun DARI NOL (Next.js 16 + TypeScript +
Tailwind 4 + Drizzle + Neon Postgres) — bukan rekonstruksi aplikasi absen lama, tidak ada data
yang dimigrasi dari aplikasi lama, aplikasi Absenin yang sudah ada tidak disentuh.

## Identitas

- Repo GitHub (dibuat koordinator): `absensiku-inpack`
- Domain Vercel (dibuat koordinator): `absensiku-inpack.vercel.app`
- Perusahaan pertama: Inpack Solution — Admin: Ifa (HRD)
- Logo aplikasi: `public/logo.png` (lockup Absensi-Ku), favicon: `src/app/icon.png` (crop persegi ikon cek biru)
- Brand Rancang Alur: `public/rancang-alur.png` (lockup lengkap 601x327, hanya di sidebar — tidak ada logo di bawah tiap halaman)

## Database bersama SuperTimKu

- Satu database Neon dipakai bersama SuperTimKu. AbsensiKu menulis, SuperTimKu membaca
  (rekap absensi, izin/cuti, laporan kerja) untuk payroll Tahap 3.
- Tabel SuperTimKu: campaigns, applicants, screening_steps, activity_log, users, sessions.
- Tabel AbsensiKu (9 tabel — TIDAK ada yang bertabrakan; sesi dinamai `absensi_sessions`):

| Tabel | Isi |
|---|---|
| `employees` | Nama, jenis kantor/manufaktur, peran karyawan/hrd/admin, mode gaji, gaji pokok, tunjangan jabatan & masa kerja, target pcs bulanan, jam masuk, radius absensi per karyawan, izin luar area, pin_hash (scrypt), aktif, kuota cuti |
| `absensi_sessions` | Token sesi masuk (httpOnly cookie, 30 hari) |
| `attendance_logs` | Karyawan, tanggal, jenis (masuk/istirahat/pulang/lembur), jam, GPS (lat/lng, jarak, status), foto (media_uploads), status hari, catatan, pencatat manual |
| `leave_requests` | Izin/sakit/cuti, tanggal, alasan, status menunggu/disetujui/ditolak, pemutus |
| `work_reports` | Laporan kerja harian: tarif, jumlah, status persetujuan HRD |
| `work_tariffs` | Tarif borongan — SATU kolom `fee` (bukan fee_1/2/3) |
| `holidays` | Hari libur perusahaan |
| `settings` | Lokasi kantor, radius default, jam masuk default, nama perusahaan |
| `media_uploads` | Foto selfie & bukti (base64, tersimpan di Neon agar awet di Vercel serverless) |

## Cara migrasi + seed (setelah proyek Neon dibuat)

```bash
cd ~/workspace/projects/absensiku-inpack
cp .env.local.example .env.local   # isi DATABASE_URL (+ PIN awal bila mau, lihat bawah)
npm install
npm run db:generate   # (sudah dijalankan — file migrasi ada di drizzle/)
npm run db:apply      # terapkan migrasi lewat HTTP driver + VERIFIKASI tabel benar-benar ada
npm run db:seed       # pengaturan default + 20 tarif provisional + akun awal Ifa & HRD
npm run build
```

Catatan: `drizzle-kit migrate` bisa exit 0 tanpa membuat tabel dengan driver HTTP — karena itu
dipakai `scripts/apply-migrations.ts` (menjalankan tiap pernyataan SQL lalu memeriksa
`information_schema`). Jangan pakai `drizzle-kit push --force`.

## Akun seed & PIN awal

- Ifa — peran **admin**. PIN dari `INITIAL_IFA_PIN` di `.env.local`.
- HRD Inpack — peran **hrd**. PIN dari `INITIAL_HRD_PIN` di `.env.local`.
- Bila env PIN tidak diisi, seed membuat PIN acak 6 digit dan mencetaknya SEKALI ke stdout.
  PIN tidak pernah ditulis ke file mana pun — yang disimpan di database hanya hash scrypt.
- Karyawan lain ditambahkan Admin lewat Panel Admin (bukan seed).
- TIDAK ADA PIN default/hardcode (tidak ada 9999). TIDAK ADA fungsi simulasi GPS.

## Tarif borongan provisional (seed)

20 tarif memakai nilai **FEE 1** dari sistem lama sebagai tarif tunggal sementara — masih menunggu
keputusan Amir tentang tarif fee tunggal. Panel Admin → Tarif Borongan menandainya sebagai nilai
sementara dan HRD/Admin boleh mengubahnya kapan saja. Daftar: CUP 32, CUP ≥2.000 30, CUP ≥5.000 28,
CUP Warna Ke-2 50, Paper Cup 35, Paper Cup ≥2.000 33, Paper Cup ≥5.000 31, Lid Sealer 28,
Lid Sealer Warna Ke-2 40, Botol 125, Datar Otomatis 40, Datar Manual 65; Cuci Screen 3000,
Pasang Screen 3000, Film 2500, Kirim 5000, Rute 3800, Setting 5000, Fee <500 pcs 10000,
Hapusan Bersama 85.

## Yang masih dibutuhkan sebelum live

1. **DATABASE_URL** — proyek Neon baru (dipakai bersama SuperTimKu). Tanpa ini aplikasi hanya
   menampilkan pesan jujur "database belum terhubung" dan build tetap lolos.
2. **Repo GitHub `absensiku-inpack`** + push kode ini.
3. **Proyek Vercel `absensiku-inpack`** + env `DATABASE_URL` (production + preview) + domain
   `absensiku-inpack.vercel.app`.
4. **Lokasi kantor Inpack** (latitude/longitude) — diisi Admin di Panel Admin → Pengaturan setelah
   live, supaya pemeriksaan GPS radius 150 m berjalan. Sampai diisi, absen tercatat "tanpa GPS".
5. **PIN awal** — isi `INITIAL_IFA_PIN` / `INITIAL_HRD_PIN` sebelum seed, atau pakai PIN acak
   yang dicetak seed sekali (disampaikan koordinator ke Ifa lewat jalur aman, bukan di file).

## Yang BELUM dibangun (tahap berikutnya, sesuai blueprint)

- Modul Payroll & slip gaji — Tahap 3, di SuperTimKu (menu Slip Gaji di sini menampilkan pesan jujur).
- Bonus KPI Minimum/Ideal/Super, uang lembur per sesi, BPJS/PPh 21 — menunggu keputusan Amir.
- Aliran otomatis karyawan baru dari rekrutmen SuperTimKu (Tahap 2).
