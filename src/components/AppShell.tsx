"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logoutAction } from "@/app/actions";
import AdminTabs from "@/components/AdminTabs";
import { MenuIcon, type IconName } from "@/components/icons";

export type ShellUser = { name: string; role: string; type?: string } | null;

type NavItem = { href: string; label: string; icon: IconName; activePrefixes?: string[] };

/** Navigasi bawah ala aplikasi lama — dibedakan per peran, bersimbol SVG. */
const NAV_KARYAWAN: NavItem[] = [
  { href: "/absen", label: "Absen", icon: "Camera" },
  // Tab khusus absen lewat HP teman untuk yang lupa bawa HP (31 Des 2026).
  // Admin ikut dapat tab ini lewat NAV_ADMIN; HRD tidak (antreannya di Panel HRD).
  { href: "/pinjam-hp", label: "Pinjam HP", icon: "Smartphone" },
  { href: "/kerja", label: "Kerja", icon: "Factory" },
  { href: "/izin", label: "Perizinan", icon: "FileText" },
  { href: "/slip-gaji", label: "Slip Gaji", icon: "Wallet" },
];

const NAV_ADMIN: NavItem[] = [
  ...NAV_KARYAWAN,
  { href: "/admin", label: "Panel Admin", icon: "ShieldCheck" },
  {
    href: "/admin/tarif",
    label: "Master",
    icon: "Settings",
    activePrefixes: ["/admin/tarif", "/admin/libur", "/admin/perizinan", "/admin/pengaturan"],
  },
];

const NAV_HRD: NavItem[] = [
  { href: "/hrd", label: "Panel HRD", icon: "ShieldCheck" },
  { href: "/master", label: "Master & Aturan", icon: "Settings" },
];

const ROLE_LABEL: Record<string, string> = { karyawan: "Karyawan", hrd: "HRD", admin: "Admin" };

function isActive(pathname: string, item: NavItem): boolean {
  if (pathname === item.href) return true;
  return (item.activePrefixes ?? []).some((p) => pathname.startsWith(p));
}

function ShellInner({ children, user }: { children: React.ReactNode; user: ShellUser }) {
  const pathname = usePathname();
  const [me, setMe] = useState<ShellUser>(user);

  // Info pengguna diambil dari /api/me SETIAP pindah halaman — bukan sekali
  // saat layout dimuat. Alasannya: setelah login (redirect Server Action),
  // navigasi /login → /absen TIDAK memuat ulang layout, jadi efek sekali-jalan
  // tidak pernah mengambil sesi yang baru dibuat; bar atas selamanya
  // menampilkan "AbsensiKu" dan nav karyawan (4 tab) walau yang masuk admin.
  // Diulang sampai 2x bila gagal (mis. cold start server).
  useEffect(() => {
    let aktif = true;
    let percobaan = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ambil = () => {
      fetch("/api/me")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!aktif) return;
          if (d && d.user) setMe(d.user);
          else if (percobaan < 2) {
            percobaan += 1;
            timer = setTimeout(ambil, 1000);
          }
        })
        .catch(() => {
          if (!aktif) return;
          if (percobaan < 2) {
            percobaan += 1;
            timer = setTimeout(ambil, 1000);
          }
        });
    };
    ambil();
    return () => {
      aktif = false;
      if (timer) clearTimeout(timer);
    };
  }, [pathname]);

  const role = me?.role ?? "karyawan";

  // Halaman login: tanpa topbar, tanpa navigasi.
  if (pathname === "/login") {
    return <>{children}</>;
  }

  const nav = role === "admin" ? NAV_ADMIN : role === "hrd" ? NAV_HRD : NAV_KARYAWAN;
  const wide = pathname === "/hrd" || pathname === "/master" || pathname.startsWith("/admin");
  const typeLabel = me?.type === "kantor" ? "Kantor" : "Manufaktur";

  return (
    <div className="min-h-full">
      {/* Topbar: gradien navy→biru; kiri logo Inpack + nama + jenis; kanan pil peran + Keluar */}
      <header className="sticky top-0 z-40 bg-gradient-to-r from-[#0a0f38] via-[#12206b] to-[#1d4ed8] shadow-md">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className="shrink-0 rounded-lg bg-white p-1 shadow">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/inpack-logo.jpg" alt="Inpack Solution" className="h-8 w-auto" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold leading-tight text-white">{me ? me.name : "AbsensiKu"}</p>
            <p className="truncate text-[11px] leading-tight text-blue-200">{me ? typeLabel : "Inpack Solution"}</p>
          </div>
          {me && (
            <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold tracking-wide text-white uppercase">
              {ROLE_LABEL[role] ?? role}
            </span>
          )}
          <form action={logoutAction}>
            <button type="submit" className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">
              Keluar
            </button>
          </form>
        </div>
      </header>

      {/* Konten — maks ~540px untuk layar karyawan; HRD/Admin lebih lebar (tabel).
          pb-40: ruang bawah setara tinggi navigasi melayang (~70px) + jarak aman,
          supaya tidak ada teks yang tertutup navigasi di posisi gulir apa pun. */}
      <main className={`mx-auto w-full px-3 pt-4 pb-40 ${wide ? "max-w-6xl" : "max-w-[540px]"}`}>
        {pathname.startsWith("/admin") && <AdminTabs />}
        {children}

        {/* Brand Rancang Alur — kecil di bawah konten (di dalam aplikasi) */}
        <div className="mt-10 text-center">
          <p className="text-[11px] leading-tight text-slate-500">by</p>
          <div className="mx-auto mt-1 w-[110px] rounded-lg bg-white p-1 shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/rancang-alur.png" alt="Rancang Alur" className="h-auto w-full" />
          </div>
          <p className="mt-1 text-[10px] font-medium text-slate-400">Rancang Sistem Sesuai Alurmu</p>
        </div>
      </main>

      {/* Navigasi bawah melayang */}
      <nav className="fixed inset-x-3 bottom-3 z-40" aria-label="Navigasi utama">
        <div className="mx-auto flex max-w-[520px] rounded-full bg-[#0a0f38]/95 p-1.5 shadow-2xl ring-1 ring-white/10 backdrop-blur">
          {nav.map((n) => {
            const active = isActive(pathname, n);
            return (
              <Link
                key={n.href}
                href={n.href}
                prefetch={true}
                aria-current={active ? "page" : undefined}
                className={`flex-1 rounded-full px-0.5 py-2 text-center transition ${
                  active
                    ? "bg-gradient-to-r from-blue-600 to-blue-800 text-white shadow"
                    : "text-blue-200/80 hover:text-white"
                }`}
              >
                <MenuIcon name={n.icon} className="mx-auto block h-5 w-5 shrink-0" />
                {/* leading-tight: label dua kata (Pinjam HP, Panel Admin) membungkus rapi di HP sempit */}
                <span className="mt-1 block text-[10px] font-bold leading-tight">{n.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/**
 * usePathname() tidak bisa dipakai langsung di layout saat prerender
 * (Next.js 16 + cacheComponents): dibungkus Suspense supaya shell statis
 * tetap bisa diprerender. Info pengguna diambil ShellInner sendiri lewat
 * /api/me setiap pindah halaman (lihat di atas) — layout root harus tetap
 * statis (tidak boleh membaca sesi), jadi prop `user` dari server selalu null.
 */
export default function AppShell({ children, user }: { children: React.ReactNode; user: ShellUser }) {
  return (
    <Suspense fallback={<main className="mx-auto w-full max-w-[540px] px-3 pt-4 pb-40">{children}</main>}>
      <ShellInner user={user}>{children}</ShellInner>
    </Suspense>
  );
}
