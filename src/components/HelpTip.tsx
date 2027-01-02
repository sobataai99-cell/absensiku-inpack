"use client";

import { useState } from "react";

/** Simbol ? kecil: penjelasan fungsi/cara pakai di pop-up kartu, halaman
 * tetap compact (aturan tetap 2026-12-27). */
export default function HelpTip({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block align-middle">
      <button
        type="button"
        aria-label={`Penjelasan: ${title}`}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-blue-800 text-[11px] font-extrabold text-white hover:bg-blue-900"
      >
        ?
      </button>
      {open && (
        <span className="absolute right-0 z-30 mt-2 block w-72 max-w-[80vw] rounded-xl border border-slate-200 bg-white p-3 text-left shadow-xl">
          <span className="mb-1 flex items-center justify-between gap-2">
            <strong className="text-sm text-[#0a0f38]">{title}</strong>
            <button
              type="button"
              aria-label="Tutup penjelasan"
              onClick={() => setOpen(false)}
              className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600"
            >
              ✕
            </button>
          </span>
          <span className="block text-xs leading-relaxed text-[#4a5a7d]">{children}</span>
        </span>
      )}
    </span>
  );
}
