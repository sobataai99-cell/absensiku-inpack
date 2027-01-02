"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MenuIcon, type IconName } from "@/components/icons";

/** Tab pengalih antar halaman Master Admin (Karyawan / Tarif / Libur / Pengaturan). */
const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/admin", label: "Karyawan", icon: "Users" },
  { href: "/admin/tarif", label: "Tarif", icon: "Banknote" },
  { href: "/admin/libur", label: "Hari Libur", icon: "CalendarDays" },
  { href: "/admin/perizinan", label: "Perizinan", icon: "FileText" },
  { href: "/admin/pengaturan", label: "Pengaturan", icon: "Settings" },
];

export default function AdminTabs() {
  const pathname = usePathname();
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto rounded-full bg-white p-1 shadow-sm ring-1 ring-slate-200">
      {TABS.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-center text-xs font-bold whitespace-nowrap ${
              active ? "bg-blue-800 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <MenuIcon name={t.icon} className="h-3.5 w-3.5 shrink-0" />
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
