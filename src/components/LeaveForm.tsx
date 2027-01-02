"use client";

import { useActionState, useRef, useState } from "react";
import { leaveAction, uploadProofAction, type ActionResult } from "@/app/actions";
import { btnPrimary, FormMessage, inputCls } from "@/components/ui";

export type LeaveTypeOption = {
  id: string;
  code: string;
  name: string;
  category: string;
  requiresReplacementDate: boolean;
  requiresDurationMinutes: boolean;
  requiresProof: boolean;
  maxSubmitDayOffset: number;
  maxSubmitTime: string;
  quotaMonthly: number | null;
  quotaYearly: number | null;
  quotaUnit: string;
  quotaFreqMonthly: number | null;
  remainingMonth: number | null;
  remainingYear: number | null;
};

function batasLabel(t: LeaveTypeOption): string {
  const hari =
    t.maxSubmitDayOffset === -1
      ? "H-1"
      : t.maxSubmitDayOffset === 0
        ? "hari yang sama"
        : t.maxSubmitDayOffset === 1
          ? "H+1"
          : `H${t.maxSubmitDayOffset > 0 ? "+" : ""}${t.maxSubmitDayOffset}`;
  return `Batas aju: ${hari} maks ${t.maxSubmitTime} WIB — lewat = TELAT AJU berpoin.`;
}

function kuotaLabel(t: LeaveTypeOption): string {
  const parts: string[] = [];
  if (t.quotaMonthly != null) parts.push(`sisa bulan ini ${t.remainingMonth ?? 0}/${t.quotaMonthly} ${t.quotaUnit}`);
  if (t.quotaYearly != null) parts.push(`sisa tahun ini ${t.remainingYear ?? 0}/${t.quotaYearly} ${t.quotaUnit}`);
  if (t.quotaFreqMonthly != null) parts.push(`maks ${t.quotaFreqMonthly}x/bulan`);
  return parts.length > 0 ? `Kuota: ${parts.join(" • ")}.` : "Tanpa batas kuota.";
}

async function fileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

export function ProofPicker({ name = "proof", label = "Foto bukti" }: { name?: string; label?: string }) {
  const hiddenRef = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  return (
    <div>
      <label className="mb-1 block text-sm font-semibold text-slate-700">{label}</label>
      <input ref={hiddenRef} type="hidden" name={name} defaultValue="" />
      <input
        type="file"
        accept="image/*"
        className={`${inputCls} file:mr-2 file:rounded-lg file:border-0 file:bg-blue-800 file:px-2 file:py-1 file:text-xs file:font-bold file:text-white`}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const url = await fileToDataUrl(f);
            if (hiddenRef.current) hiddenRef.current.value = url;
            setReady(true);
            setError("");
          } catch {
            setError("Foto tidak bisa dibaca. Coba foto lain.");
          }
        }}
      />
      {ready && <p className="mt-1 text-xs font-semibold text-emerald-700">Bukti siap ikut terkirim.</p>}
      {error && <p className="mt-1 text-xs font-semibold text-rose-700">{error}</p>}
    </div>
  );
}

export function ProofUploadForm({ leaveId }: { leaveId: string }) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(uploadProofAction, {
    ok: false,
    message: "",
  });
  return (
    <form action={formAction} className="mt-2 space-y-2">
      <FormMessage result={state.message ? state : null} />
      <input type="hidden" name="id" value={leaveId} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <ProofPicker label="Unggah bukti susulan" />
        </div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-blue-800 px-3 py-2 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-50"
        >
          {pending ? "Mengunggah…" : "Kirim Bukti"}
        </button>
      </div>
    </form>
  );
}

export default function LeaveForm({ types }: { types: LeaveTypeOption[] }) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(leaveAction, {
    ok: false,
    message: "",
  });
  const [selectedId, setSelectedId] = useState(types[0]?.id ?? "");
  const selected = types.find((t) => t.id === selectedId) ?? types[0];
  if (!selected) return <p className="text-sm text-[#4a5a7d]">Belum ada jenis perizinan aktif. Hubungi Admin.</p>;
  return (
    <form action={formAction} className="space-y-3">
      <FormMessage result={state.message ? state : null} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="leaveTypeId">
            Jenis perizinan
          </label>
          <select
            id="leaveTypeId"
            name="leaveTypeId"
            className={inputCls}
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="rounded-xl bg-blue-50 px-3 py-2 text-xs leading-relaxed text-blue-900">
          <p>{kuotaLabel(selected)}</p>
          <p>{batasLabel(selected)}</p>
          {selected.requiresProof && <p>Bukti foto wajib — bisa menyusul dari riwayat.</p>}
          {selected.category === "ganti_hari" && <p>Menimbulkan hutang hari sampai tanggal pengganti masuk.</p>}
          {selected.category === "ganti_jam" && <p>Menimbulkan hutang jam — dicicil lewat tombol Ganti Jam di tab Absen.</p>}
          {selected.category === "lembur" && <p>Sesudah disetujui, tombol Lembur muncul di tab Absen sesudah pulang.</p>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="startDate">
            {selected.requiresReplacementDate ? "Tanggal asal izin" : "Dari tanggal"}
          </label>
          <input id="startDate" name="startDate" type="date" required className={inputCls} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="endDate">
            {selected.requiresReplacementDate ? "Tanggal pengganti (masuk)" : "Sampai tanggal"}
          </label>
          <input id="endDate" name="endDate" type="date" required className={inputCls} />
        </div>
        {selected.requiresDurationMinutes && (
          <>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="targetMinutes">
                Durasi (menit)
              </label>
              <input
                id="targetMinutes"
                name="targetMinutes"
                type="number"
                min={1}
                required
                className={inputCls}
                placeholder="Contoh: 60 = 1 jam"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="startTime">
                  Jam mulai
                </label>
                <input id="startTime" name="startTime" type="time" className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="endTime">
                  Jam selesai
                </label>
                <input id="endTime" name="endTime" type="time" className={inputCls} />
              </div>
            </div>
          </>
        )}
      </div>
      {selected.requiresProof && <ProofPicker label="Foto bukti (boleh menyusul)" />}
      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="reason">
          Alasan
        </label>
        <textarea id="reason" name="reason" required rows={2} className={inputCls} placeholder="Tulis alasan pengajuan Anda" />
      </div>
      <button type="submit" disabled={pending} className={btnPrimary}>
        {pending ? "Mengirim…" : "Kirim Pengajuan"}
      </button>
    </form>
  );
}
