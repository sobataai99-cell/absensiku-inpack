"use client";

import { useActionState, useState } from "react";
import {
  borrowedClockAction,
  borrowedStageAction,
  type BorrowStageResult,
} from "@/app/actions";
import { Card, FormMessage, SectionTitle, btnPrimary, btnSecondary, inputCls } from "@/components/ui";
import PasswordInput from "@/components/PasswordInput";
import SelfieCapture from "@/components/SelfieCapture";
import { MenuIcon } from "@/components/icons";

type VerifiedBorrower = NonNullable<BorrowStageResult["borrower"]>;

/**
 * Tab Pinjam HP: karyawan yang lupa bawa HP absen lewat HP teman yang
 * sedang masuk. Langkah 1 peminjam memilih namanya + PIN-nya sendiri
 * (diverifikasi server, tahap absen berikutnya milik peminjam).
 * Langkah 2 selfie + tombol pintar seperti absen biasa. Selesai, layar
 * kembali bersih — tidak ada sesi peminjam yang tertinggal di HP teman,
 * dan catatan ditandai via HP siapa untuk dicek HRD secara manual.
 */
export default function BorrowedCapture({
  ownerName,
  employees,
}: {
  ownerName: string;
  employees: { id: string; name: string }[];
}) {
  const [stageState, stageAction, stagePending] = useActionState<BorrowStageResult, FormData>(
    borrowedStageAction,
    { ok: false, message: "" },
  );
  const [borrowerId, setBorrowerId] = useState("");
  const [pin, setPin] = useState("");
  const [verified, setVerified] = useState<VerifiedBorrower | null>(null);
  const [successMessage, setSuccessMessage] = useState("");
  const [showHelp, setShowHelp] = useState(false);

  // Hasil cek PIN dari server menjadi peminjam terverifikasi (pola React:
  // sesuaikan state saat render ketika hasil action berubah, bukan effect).
  const [seenStageState, setSeenStageState] = useState(stageState);
  if (stageState !== seenStageState) {
    setSeenStageState(stageState);
    if (stageState.ok && stageState.borrower) setVerified(stageState.borrower);
  }

  function reset() {
    setVerified(null);
    setBorrowerId("");
    setPin("");
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-start justify-between gap-2">
          <SectionTitle
            title="Pinjam HP untuk Absen"
            sub={`HP ${ownerName} — untuk teman yang lupa bawa HP.`}
          />
          <button
            type="button"
            onClick={() => setShowHelp((s) => !s)}
            aria-label="Penjelasan Pinjam HP"
            aria-expanded={showHelp}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-300 text-sm font-extrabold text-slate-600 hover:bg-slate-50"
          >
            ?
          </button>
        </div>
        {showHelp && (
          <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <p>
              Teman yang lupa bawa HP memilih <strong>namanya sendiri</strong> dan memasukkan{" "}
              <strong>PIN-nya sendiri</strong>, lalu selfie dan menekan tombol absen seperti biasa.
              Tahapnya (masuk, istirahat, pulang) mengikuti catatan peminjam.
            </p>
            <p className="mt-2">
              Absensi ini <strong>ditandai &quot;via HP {ownerName}&quot;</strong> dan muncul di Panel
              HRD untuk dicek manual (foto + GPS), semacam perizinan. Login di HP ini tidak berubah —
              tetap akun {ownerName}.
            </p>
          </div>
        )}

        {successMessage && !verified && (
          <p
            role="status"
            className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800"
          >
            {successMessage}
          </p>
        )}

        {!verified ? (
          employees.length === 0 ? (
            <p className="text-sm text-[#4a5a7d]">Tidak ada karyawan lain yang aktif.</p>
          ) : (
            <form
              action={stageAction}
              className="space-y-4"
              onSubmit={() => setSuccessMessage("")}
            >
              <FormMessage result={stageState.message && !stageState.ok ? stageState : null} />
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="borrowerId">
                  Nama yang absen (peminjam)
                </label>
                <select
                  id="borrowerId"
                  name="borrowerId"
                  required
                  className={inputCls}
                  value={borrowerId}
                  onChange={(e) => {
                    setBorrowerId(e.target.value);
                    setVerified(null);
                  }}
                >
                  <option value="" disabled>
                    -- Pilih nama peminjam --
                  </option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="borrowerPin">
                  PIN peminjam
                </label>
                <PasswordInput
                  id="borrowerPin"
                  name="pin"
                  secretLabel="PIN"
                  inputMode="numeric"
                  autoComplete="off"
                  required
                  placeholder="PIN milik peminjam"
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value);
                    setVerified(null);
                  }}
                />
              </div>
              <button type="submit" disabled={stagePending} className={`${btnPrimary} w-full py-3`}>
                {stagePending ? "Memeriksa PIN…" : "Lanjut — Cek PIN Peminjam"}
              </button>
            </form>
          )
        ) : (
          <div className="space-y-3">
            <p className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
              <MenuIcon name="Smartphone" className="h-5 w-5 shrink-0" />
              Absen untuk {verified.name} — via HP {ownerName}. Ditandai untuk dicek HRD.
            </p>
            <button
              type="button"
              onClick={() => {
                reset();
                setSuccessMessage("");
              }}
              className={`${btnSecondary} w-full`}
            >
              Ganti Orang / Batal
            </button>
          </div>
        )}
      </Card>

      {verified && (
        <SelfieCapture
          key={verified.id}
          userName={`${verified.name} (via HP ${ownerName})`}
          nextStage={verified.stage}
          lastPunchAt={verified.lastPunchAt}
          office={verified.office}
          allowOutsideArea={verified.allowOutsideArea}
          action={borrowedClockAction}
          hiddenFields={{ borrowerId: verified.id, pin }}
          onSuccess={(message) => {
            setSuccessMessage(message);
            reset();
          }}
        />
      )}
    </div>
  );
}
