# AbsensiKu — Deploy Checklist

## Identitas

- Aplikasi: AbsensiKu untuk Inpack Solution
- Repo GitHub: `sobataai99-cell/absensiku-inpack` (branch `main`)
- Vercel: proyek `absensiku-inpack`
- Live: https://absensiku-inpack.vercel.app
- Database: Neon bersama SuperTimKu. Jangan membuat data uji absensi di database live.

## Aturan deploy

- Push kode memakai snapshot push file teks UTF-8 mengikuti
  `/opt/hatch/connectors/github/references/snapshot-push.md`.
- Cek head remote dan sync record sebelum push; rekonsiliasi bila berbeda.
- Kartu persetujuan push hanya menawarkan **Allow** sekali. Bila kedaluwarsa,
  jangan ulangi sendiri; tunggu pemilik mengetuk ulang.
- AbsensiKu **tidak auto-deploy** dari push GitHub. Setelah push berhasil,
  picu redeploy manual Vercel dengan commit terbaru, tunggu status READY,
  lalu verifikasi route live tanpa membuat data uji.

## Simbol menu/tab

Sejak 2026-12-14 ikon navigasi bawah dan tab memakai SVG inline gaya Lucide
(viewBox 24, stroke 2, tanpa dependensi baru), sama seperti aplikasi
Rancang Alur lain:

- Absen = Camera
- Kerja = Factory
- Perizinan = FileText
- Slip Gaji = Wallet
- Panel Admin / Panel HRD = ShieldCheck
- Master / Master & Aturan / Pengaturan = Settings
- Tab Admin: Karyawan = Users, Tarif = Banknote,
  Hari Libur = CalendarDays, Pengaturan = Settings
- Layar absen: placeholder kamera dan tombol absen = Camera,
  selesai = Check, perbarui GPS = RefreshCw

Pola navigasi bawah per peran tidak berubah. Keadaan aktif tetap memakai
gradien biru + teks/ikon putih; keadaan nonaktif biru muda di atas navy.

## Verifikasi sebelum push

- `npx tsc --noEmit` bersih.
- `npm run build` bersih.
- Uji HTTP lokal: navigasi bawah tampil dengan `data-menu-icon` SVG,
  emoji ikon lama tidak ada, route utama tidak rusak.
- Uji tidak boleh menulis data absensi atau data karyawan ke database live.
