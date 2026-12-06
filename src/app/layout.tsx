import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import AppShell from "@/components/AppShell";
import { getCurrentUser } from "@/lib/session";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AbsensiKu — Absensi & Payroll Hybrid | Inpack Solution",
  description: "AbsensiKu: absen masuk/pulang dengan foto selfie dan GPS, izin & cuti, laporan kerja harian, panel HRD dan admin untuk Inpack Solution.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  return (
    <html lang="id" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-ivory text-slate-900">
        <AppShell user={user ? { name: user.name, role: user.role } : null}>{children}</AppShell>
      </body>
    </html>
  );
}
