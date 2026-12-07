import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import AppShell from "@/components/AppShell";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AbsensiKu — Absensi & Payroll Hybrid | Inpack Solution",
  description: "AbsensiKu: absen masuk/pulang dengan foto selfie dan GPS, izin & cuti, laporan kerja harian, panel HRD dan admin untuk Inpack Solution.",
};

/** Tampilan HP (mobile-first, seperti aplikasi lama). Tanpa maximum-scale: zoom tetap bisa dipakai. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

// Layout root SENGAJA statis: TIDAK membaca sesi login (cookies).
// Kalau layout membaca sesi, build produksi gagal di halaman /_not-found
// (Next.js 16 + cacheComponents). Info pengguna diambil AppShell sendiri
// lewat /api/me (lihat src/app/api/me/route.ts).
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-ivory text-slate-900">
        <AppShell user={null}>{children}</AppShell>
      </body>
    </html>
  );
}
