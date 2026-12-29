"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  cancelAttendanceAction,
  cancelWorkReportAction,
  correctAttendanceAction,
  correctWorkReportAction,
} from "@/app/actions";
import { inputCls } from "@/components/ui";

const STATUS_OPTIONS = [
  { value: "hadir", label: "Hadir" },
  { value: "terlambat", label: "Terlambat" },
  { value: "izin", label: "Izin" },
  { value: "sakit", label: "Sakit" },
  { value: "cuti", label: "Cuti" },
  { value: "tanpa_kabar", label: "Tanpa Kabar" },
];

/**
 * Tombol Koreksi + Batalkan dengan pop-up konfirmasi gaya ERP (Standar
 * Pembalikan Transaksi): pop-up di tengah halaman lewat portal ke body,
 * kepala gradien biru, ringkasan yang akan berubah, alasan wajib, tombol
 * Batal/Proses menempel di bawah, tidak tertutup klik luar, anti dobel klik
 * (tombol nonaktif + indikator proses). Gagal validasi: pop-up tetap terbuka
 * dan isian dipertahankan. Catatan asal tidak dihapus — koreksi mengganti
 * baris yang sama berlog, batal menandai BATAL dan keluar dari rekap.
 */
export default function CorrectionButtons({
  target,
  id,
  title,
  summary,
  defaultTime,
  defaultStatus,
  defaultQty,
  maxQty,
  unit,
}: {
  target: "absensi" | "borongan";
  id: string;
  title: string;
  summary: string[];
  defaultTime?: string;
  defaultStatus?: string;
  defaultQty?: number;
  maxQty?: number;
  unit?: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"koreksi" | "batal" | null>(null);
  const [time, setTime] = useState(defaultTime ?? "");
  const [status, setStatus] = useState(defaultStatus ?? "hadir");
  const [qty, setQty] = useState(String(defaultQty ?? ""));
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [doneMsg, setDoneMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  function open(m: "koreksi" | "batal") {
    setTime(defaultTime ?? "");
    setStatus(defaultStatus ?? "hadir");
    setQty(String(defaultQty ?? ""));
    setReason("");
    setErrorMsg("");
    setDoneMsg("");
    setMode(m);
  }

  async function onSubmit() {
    if (submitting.current || !mode) return;
    if (!reason.trim()) {
      setErrorMsg("Alasan wajib diisi.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("reason", reason.trim());
      let action;
      if (target === "absensi" && mode === "koreksi") {
        fd.set("time", time);
        fd.set("dayStatus", status);
        action = correctAttendanceAction;
      } else if (target === "absensi") {
        action = cancelAttendanceAction;
      } else if (mode === "koreksi") {
        fd.set("qty", qty);
        action = correctWorkReportAction;
      } else {
        action = cancelWorkReportAction;
      }
      const r = await action({ ok: false, message: "" }, fd);
      if (r.ok) {
        setDoneMsg(r.message);
        router.refresh();
      } else {
        setErrorMsg(r.message);
      }
    } catch {
      setErrorMsg("Gagal memproses — periksa koneksi lalu coba lagi. Isian Anda tetap tersimpan di pop-up ini.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const btnKoreksi =
    "rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-slate-700 hover:bg-slate-50";
  const btnBatal =
    "rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-bold whitespace-nowrap text-rose-700 hover:bg-rose-100";

  return (
    <>
      <span className="inline-flex gap-1.5">
        <button type="button" className={btnKoreksi} onClick={() => open("koreksi")}>
          Koreksi
        </button>
        <button type="button" className={btnBatal} onClick={() => open("batal")}>
          Batalkan
        </button>
      </span>
      {mode &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-900/50 sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={title}
          >
            <div className="flex max-h-[100dvh] w-full flex-col overflow-hidden bg-white shadow-xl sm:max-h-[90vh] sm:max-w-lg sm:rounded-xl sm:border sm:border-slate-300">
              <div className="shrink-0 bg-gradient-to-r from-blue-700 to-blue-900 px-4 py-3 text-white">
                <h3 className="text-sm font-bold">
                  {mode === "koreksi" ? "Koreksi" : "Batalkan"} — {title}
                </h3>
                <p className="text-xs text-white/85">
                  {mode === "koreksi"
                    ? "Catatan lama diganti di baris yang sama (tidak menambah baris dobel), history lama → baru tercatat di audit log."
                    : "Catatan ditandai BATAL dan keluar dari rekap — baris asal tidak dihapus, history tetap terbaca di audit log."}
                </p>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                {summary.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <p className="mb-1 text-xs font-bold text-slate-700">Yang akan berubah:</p>
                    <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-600">
                      {summary.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {doneMsg ? (
                  <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
                    {doneMsg}
                  </p>
                ) : (
                  <>
                    {mode === "koreksi" && target === "absensi" && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`kor-time-${id}`}>
                            Jam yang benar
                          </label>
                          <input
                            id={`kor-time-${id}`}
                            type="time"
                            required
                            value={time}
                            onChange={(e) => setTime(e.target.value)}
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`kor-status-${id}`}>
                            Status hari yang benar
                          </label>
                          <select
                            id={`kor-status-${id}`}
                            value={status}
                            onChange={(e) => setStatus(e.target.value)}
                            className={inputCls}
                          >
                            {STATUS_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                    {mode === "koreksi" && target === "borongan" && (
                      <div>
                        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`kor-qty-${id}`}>
                          Qty hasil yang benar ({unit ?? "pcs"}) — hanya boleh mengurangi, maks {maxQty ?? defaultQty}
                        </label>
                        <input
                          id={`kor-qty-${id}`}
                          type="number"
                          min={0}
                          max={maxQty ?? defaultQty}
                          required
                          value={qty}
                          onChange={(e) => setQty(e.target.value)}
                          className={inputCls}
                        />
                        <p className="mt-1 text-xs text-slate-500">
                          Nilai dihitung dari tarif snapshot laporan ini. Hasil tambahan laporkan sebagai laporan baru.
                        </p>
                      </div>
                    )}
                    <div>
                      <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`kor-reason-${id}`}>
                        Alasan (wajib)
                      </label>
                      <input
                        id={`kor-reason-${id}`}
                        required
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className={inputCls}
                        placeholder="Contoh: salah catat jam, hasil reject QC"
                      />
                    </div>
                    {errorMsg && (
                      <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">
                        {errorMsg}
                      </p>
                    )}
                  </>
                )}
              </div>
              <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 bg-white p-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setMode(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {doneMsg ? "Tutup" : "Batal"}
                </button>
                {!doneMsg && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onSubmit}
                    className={`rounded-xl px-4 py-2.5 text-sm font-bold text-white shadow disabled:opacity-50 ${
                      mode === "batal" ? "bg-rose-700 hover:bg-rose-800" : "bg-blue-800 hover:bg-blue-900"
                    }`}
                  >
                    {busy ? "Memproses…" : mode === "koreksi" ? "Simpan Koreksi" : "Ya, Batalkan"}
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
