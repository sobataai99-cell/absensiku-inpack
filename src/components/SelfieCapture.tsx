"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { clockAction, type ActionResult } from "@/app/actions";
import { btnPrimary, btnSecondary, FormMessage, inputCls } from "@/components/ui";

const KIND_LABEL: Record<string, string> = {
  masuk: "Absen Masuk",
  istirahat: "Istirahat",
  pulang: "Absen Pulang",
  lembur: "Lembur",
};

/**
 * Form absen: kamera selfie (wajib untuk absen masuk) + lokasi GPS dari HP.
 * Foto dikompres di browser (maks 800px, JPEG 0.7) lalu dikirim sebagai base64
 * ke server action; GPS diperiksa DI SERVER terhadap lokasi kantor.
 */
export default function SelfieCapture() {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(clockAction, { ok: false, message: "" });
  const [kind, setKind] = useState("masuk");
  const [photo, setPhoto] = useState<string>("");
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [locError, setLocError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }

  async function startCamera() {
    setCameraError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 800 }, height: { ideal: 800 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
    } catch {
      setCameraError("Kamera tidak bisa dibuka. Izinkan akses kamera di browser, lalu coba lagi.");
    }
  }

  function takePhoto() {
    const video = videoRef.current;
    if (!video) return;
    const size = Math.min(video.videoWidth, video.videoHeight) || 640;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(800, size);
    canvas.height = Math.min(800, size);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const sx = (video.videoWidth - size) / 2;
    const sy = (video.videoHeight - size) / 2;
    ctx.drawImage(video, sx, sy, size, size, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL("image/jpeg", 0.7));
    stopCamera();
  }

  function grabLocation() {
    setLocError("");
    if (!navigator.geolocation) {
      setLocError("Perangkat ini tidak mendukung GPS.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => setLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setLocError("Lokasi tidak bisa dibaca. Izinkan akses lokasi di browser, lalu coba lagi."),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <FormMessage result={state.message ? state : null} />
      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="kind">Jenis absen</label>
        <select id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls}>
          {Object.entries(KIND_LABEL).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>

      <div>
        <p className="mb-1 text-sm font-semibold text-slate-700">
          Foto selfie {kind === "masuk" ? "(wajib untuk absen masuk)" : "(opsional)"}
        </p>
        {photo ? (
          <div className="space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo} alt="Pratinjau selfie absen" className="h-48 w-48 rounded-2xl border border-slate-200 object-cover" />
            <div>
              <button type="button" onClick={() => setPhoto("")} className={btnSecondary}>Ambil ulang</button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {cameraOn ? (
              <>
                <video ref={videoRef} playsInline muted className="h-64 w-full max-w-sm rounded-2xl border border-slate-200 bg-slate-900 object-cover" />
                <div className="flex gap-2">
                  <button type="button" onClick={takePhoto} className={btnPrimary}>Ambil Foto</button>
                  <button type="button" onClick={stopCamera} className={btnSecondary}>Batal</button>
                </div>
              </>
            ) : (
              <button type="button" onClick={startCamera} className={btnSecondary}>Buka Kamera</button>
            )}
            {cameraError && <p className="text-sm font-semibold text-rose-700">{cameraError}</p>}
          </div>
        )}
      </div>

      <div>
        <p className="mb-1 text-sm font-semibold text-slate-700">Lokasi GPS (diperiksa server terhadap lokasi kantor)</p>
        {loc ? (
          <p className="text-sm text-slate-700">
            Lokasi terbaca: {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}{" "}
            <button type="button" onClick={grabLocation} className="ml-2 font-bold text-blue-800 underline">Perbarui</button>
          </p>
        ) : (
          <button type="button" onClick={grabLocation} className={btnSecondary}>Baca Lokasi Saya</button>
        )}
        {locError && <p className="mt-1 text-sm font-semibold text-rose-700">{locError}</p>}
        <p className="mt-1 text-xs text-slate-500">
          Bila lokasi kantor belum diatur admin atau GPS tidak terbaca, absen tetap tercatat dengan status “tanpa GPS”.
        </p>
      </div>

      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="note">Catatan (opsional)</label>
        <input id="note" name="note" className={inputCls} placeholder="Contoh: lembur finishing order A" />
      </div>

      <input type="hidden" name="photo" value={photo} />
      <input type="hidden" name="lat" value={loc ? String(loc.lat) : ""} />
      <input type="hidden" name="lng" value={loc ? String(loc.lng) : ""} />
      <button type="submit" disabled={pending || (kind === "masuk" && !photo)} className={btnPrimary}>
        {pending ? "Menyimpan…" : KIND_LABEL[kind] ?? "Absen"}
      </button>
      {kind === "masuk" && !photo && <p className="text-xs text-slate-500">Tombol aktif setelah foto selfie diambil.</p>}
    </form>
  );
}
