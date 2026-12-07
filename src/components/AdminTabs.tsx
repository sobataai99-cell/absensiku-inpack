"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Tab pengalih antar halaman Master Admin (Karyawan / Tarif / Libur / Pengaturan). */
const TABS = [
  { href: "/admin", label: "Karyawan" },
  { href: "/admin/tarif", label: "Tarif" },
  { href: "/admin/libur", label: "Hari Libur" },
  { href: "/admin/pengaturan", label: "Pengaturan" },
];

export default function AdminTabs() {
  const pathname = usePathname();
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto rounded-full bg-white p-1 shadow-sm ring-1 ring-slate-200">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`flex-1 rounded-full px-3 py-2 text-center text-xs font-bold whitespace-nowrap ${
            pathname === t.href ? "bg-blue-800 text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
