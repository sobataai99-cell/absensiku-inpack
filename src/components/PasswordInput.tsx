"use client";

import { useState, type InputHTMLAttributes } from "react";
import { inputCls } from "@/components/ui";

/**
 * Kolom kata sandi/PIN dengan tombol mata (aturan tetap 2026-12-30):
 * klik mata melihat isian yang sedang diketik, klik lagi menyembunyikan.
 * Toggle hanya mengganti type password <-> text, isian tidak dihapus.
 * Tombol di dalam kolom sebelah kanan, type="button" agar tidak submit.
 */
export default function PasswordInput({
  secretLabel = "kata sandi",
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { secretLabel?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={show ? "text" : "password"} className={`${inputCls} pr-11 ${className}`} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? `Sembunyikan ${secretLabel}` : `Lihat ${secretLabel}`}
        aria-pressed={show}
        title={show ? `Sembunyikan ${secretLabel}` : `Lihat ${secretLabel}`}
        className="absolute top-0 right-0 flex h-full w-10 items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"
      >
        {show ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
            <line x1="1" y1="1" x2="23" y2="23" />
          </svg>
        ) : (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}
