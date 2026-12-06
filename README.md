# AbsensiKu — Inpack Solution

Aplikasi absensi lapangan: absen masuk/pulang dengan foto selfie dan pemeriksaan GPS di server,
izin & cuti, laporan kerja harian (SPK), panel HRD, dan panel Admin. Dibangun dari nol
(Next.js 16 + TypeScript + Tailwind 4 + Drizzle + Neon Postgres), berbagi satu database Neon
dengan SuperTimKu.

## Menjalankan lokal

```bash
npm install
cp .env.local.example .env.local   # isi DATABASE_URL
npm run db:apply   # migrasi + verifikasi tabel
npm run db:seed    # pengaturan, tarif provisional, akun awal Ifa & HRD
npm run dev        # http://localhost:3000
```

Tanpa `DATABASE_URL`, aplikasi tetap jalan dan menampilkan pesan "database belum terhubung".

## Peran

- **Karyawan** — absen, ajukan izin/cuti, lapor kerja, lihat rekap & slip gaji sendiri.
- **HRD** — rekap harian, setujui/tolak izin & laporan kerja, pencatatan manual.
- **Admin** — data master karyawan, tarif borongan, hari libur, pengaturan aplikasi.

Login: pilih nama + PIN. PIN disimpan sebagai hash scrypt — tidak ada PIN bawaan.

Detail deploy, daftar tabel, dan yang masih dibutuhkan: lihat `DEPLOY_NOTES.md`.
