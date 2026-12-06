"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export type ShellUser = { name: string; role: string } | null;

type NavItem = { href: string; label: string; icon: string; roles: string[] };

const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "▦", roles: ["karyawan", "hrd", "admin"] },
  { href: "/absen", label: "Absen", icon: "✓", roles: ["karyawan", "hrd", "admin"] },
  { href: "/izin", label: "Izin & Cuti", icon: "✉", roles: ["karyawan", "hrd", "admin"] },
  { href: "/kerja", label: "Laporan Kerja", icon: "▤", roles: ["karyawan", "hrd", "admin"] },
  { href: "/rekap", label: "Rekap Saya", icon: "▦", roles: ["karyawan", "hrd", "admin"] },
  { href: "/slip-gaji", label: "Slip Gaji", icon: "₨", roles: ["karyawan", "hrd", "admin"] },
  { href: "/hrd", label: "Panel HRD", icon: "◉", roles: ["hrd", "admin"] },
  { href: "/admin", label: "Panel Admin", icon: "⚙", roles: ["admin"] },
];

const ADMIN_SUB: NavItem[] = [
  { href: "/admin", label: "Karyawan", icon: "•", roles: ["admin"] },
  { href: "/admin/tarif", label: "Tarif Borongan", icon: "•", roles: ["admin"] },
  { href: "/admin/libur", label: "Hari Libur", icon: "•", roles: ["admin"] },
  { href: "/admin/pengaturan", label: "Pengaturan", icon: "•", roles: ["admin"] },
];

const ROLE_LABEL: Record<string, string> = { karyawan: "Karyawan", hrd: "HRD", admin: "Admin" };

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLinks({ pathname, collapsed, onNavigate, role }: { pathname: string; collapsed?: boolean; onNavigate?: () => void; role: string }) {
  const items = NAV.filter((n) => n.roles.includes(role));
  return (
    <nav className="flex flex-col gap-1 px-3" aria-label="Menu utama">
      {items.map((n) => {
        const active = isActive(pathname, n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={onNavigate}
            title={n.label}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
              active ? "bg-blue-800 text-white shadow-md" : "text-blue-100 hover:bg-white/10 hover:text-white"
            } ${collapsed ? "justify-center px-2" : ""}`}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center text-base">{n.icon}</span>
            {!collapsed && <span>{n.label}</span>}
          </Link>
        );
      })}
      {role === "admin" && !collapsed && (
        <div className="mt-2 ml-4 border-l border-white/15 pl-3">
          {ADMIN_SUB.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              onClick={onNavigate}
              className={`block rounded-lg px-3 py-2 text-[13px] leading-snug transition ${
                pathname === n.href ? "bg-white/15 font-semibold text-white" : "text-blue-300/80 hover:bg-white/10 hover:text-white"
              }`}
            >
              {n.label}
            </Link>
          ))}
        </div>
      )}
    </nav>
  );
}

function BrandRow({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link href="/" className={`flex items-center gap-3 px-4 py-4 ${collapsed ? "justify-center px-2" : ""}`}>
      <img src="/favicon.png" alt="Logo AbsensiKu" className="h-10 w-10 shrink-0 rounded-xl bg-white object-cover p-0.5" />
      {!collapsed && (
        <span>
          <span className="block text-base font-bold tracking-tight text-white">AbsensiKu</span>
          <span className="block text-xs text-blue-200">Inpack Solution</span>
        </span>
      )}
    </Link>
  );
}

function BrandFooter() {
  return (
    <div className="border-t border-white/15 px-4 pt-2 pb-4 text-center">
      <p className="text-[11px] leading-tight text-blue-300/70">by</p>
      <div className="mx-auto mt-1 w-[140px] rounded-xl bg-white p-1.5">
        <img src="/rancang-alur.png" alt="Rancang Alur" className="h-auto w-full" />
      </div>
      <p className="mt-1.5 text-[11px] font-medium leading-tight text-blue-200">Rancang Sistem Sesuai Alurmu</p>
    </div>
  );
}

function ShellInner({ children, user }: { children: React.ReactNode; user: ShellUser }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const role = user?.role ?? "karyawan";

  // Halaman login: tanpa sidebar, tanpa navigasi.
  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <div className="min-h-full">
      {/* Bar atas (HP) */}
      <div className="sticky top-0 z-40 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Buka menu"
          className="rounded-xl border border-slate-200 px-3 py-2 text-base font-bold text-slate-700"
        >
          ☰
        </button>
        <img src="/favicon.png" alt="Logo AbsensiKu" className="h-9 w-9 shrink-0 rounded-lg bg-white object-cover p-0.5" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold tracking-tight text-slate-900">AbsensiKu</p>
          <p className="truncate text-xs text-slate-500">{user ? `${user.name} • ${ROLE_LABEL[role] ?? role}` : "Inpack Solution"}</p>
        </div>
        {user && <span className="shrink-0 rounded-full bg-blue-800 px-3 py-1 text-xs font-semibold text-white">{ROLE_LABEL[role] ?? role}</span>}
      </div>

      {/* Sidebar desktop */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden bg-gradient-to-b from-[#0a0f38] to-[#141a52] transition-all lg:block ${collapsed ? "w-20" : "w-64"}`}
        aria-label="Sidebar"
      >
        <div className="flex h-full flex-col">
          <BrandRow collapsed={collapsed} />
          <div className="flex-1 overflow-y-auto pb-4">
            <NavLinks pathname={pathname} collapsed={collapsed} role={role} />
            {!collapsed && user && (
              <div className="mx-3 mt-4 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-blue-100">
                Masuk sebagai: {user.name} ({ROLE_LABEL[role] ?? role})
              </div>
            )}
          </div>

          {/* Ciutkan menu — DI ATAS blok brand */}
          <div className="border-t border-white/15 p-3">
            <button
              type="button"
              onClick={() => setCollapsed(!collapsed)}
              className="w-full rounded-xl px-3 py-2 text-left text-xs font-semibold text-blue-300/70 hover:bg-white/10 hover:text-white"
            >
              {collapsed ? "»" : "« Ciutkan menu"}
            </button>
          </div>

          {/* Brand RancangAlur — PALING BAWAH sidebar */}
          {!collapsed && <BrandFooter />}
        </div>
      </aside>

      {/* Drawer (HP) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Tutup menu" onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-[#0a0f38]/60" />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-gradient-to-b from-[#0a0f38] to-[#141a52] shadow-2xl">
            <div className="flex justify-end p-2">
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Tutup" className="rounded-lg px-3 py-2 text-lg text-blue-300/80 hover:text-white">
                ✕
              </button>
            </div>
            <div className="flex h-[calc(100%-3rem)] flex-col">
              <BrandRow />
              <div className="flex-1 overflow-y-auto pb-4">
                <NavLinks pathname={pathname} onNavigate={() => setDrawerOpen(false)} role={role} />
              </div>
              <BrandFooter />
            </div>
          </aside>
        </div>
      )}

      {/* Konten */}
      <main className="lg:pl-64">
        <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-24 lg:px-8 lg:pb-10">{children}</div>
      </main>

      {/* Navigasi bawah (HP) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-200 bg-white/95 backdrop-blur lg:hidden" aria-label="Navigasi cepat">
        {[
          { href: "/", label: "Dashboard" },
          { href: "/absen", label: "Absen" },
          { href: "/izin", label: "Izin" },
          { href: "/kerja", label: "Kerja" },
          { href: "/rekap", label: "Rekap" },
        ].map((n) => (
          <Link key={n.href} href={n.href} className="flex-1 px-1 py-2.5 text-center text-[11px] font-semibold text-slate-500 hover:text-blue-800">
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/**
 * usePathname() tidak bisa dipakai langsung di layout saat prerender
 * (Next.js 16 + cacheComponents): dibungkus Suspense supaya shell statis
 * tetap bisa diprerender.
 */
export default function AppShell({ children, user }: { children: React.ReactNode; user: ShellUser }) {
  // Info pengguna diambil dari /api/me setelah halaman dimuat — layout root
  // harus tetap statis (tidak boleh membaca sesi), jadi badge "Masuk sebagai"
  // diisi dari sini. Prop `user` dari server selalu null.
  const [me, setMe] = useState<ShellUser>(user);
  useEffect(() => {
    let aktif = true;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (aktif && d && d.user) setMe(d.user);
      })
      .catch(() => {});
    return () => {
      aktif = false;
    };
  }, []);
  return (
    <Suspense fallback={<main className="mx-auto w-full max-w-6xl px-4 pt-6">{children}</main>}>
      <ShellInner user={me}>{children}</ShellInner>
    </Suspense>
  );
}
