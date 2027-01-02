"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { clockAction, type ActionResult } from "@/app/actions";
import { haversineMeters } from "@/lib/geo";
import { FormMessage } from "@/components/ui";
import { MenuIcon } from "@/components/icons";

export type PunchStage =
  | { type: "masuk"; label: string }
  | { type: "istirahat"; sub: "B-OUT" | "B-IN"; label: string }
  | { type: "pulang"; label: string }
  | { type: "lembur"; label: string }
  | { type: "ganti_jam_masuk"; label: string }
  | { type: "ganti_jam_pulang"; label: string }
  | { type: "selesai"; label: string };

type GpsReading = { lat: number; lng: number; accuracy: number; at: number };

type Props = {
  userName: string;
  nextStage: PunchStage;
  /** ISO waktu ketukan terakhir hari ini (untuk cooldown 1 menit). */
  lastPunchAt: string | null;
  /** Koordinat kantor (null bila belum diatur admin) + radius meter. */
  office: { lat: number | null; lng: number | null; radius: number };
  allowOutsideArea: boolean;
  /** Server action tujuan tombol pintar. Default absen HP sendiri
   * (clockAction); tab Pinjam HP mengisi borrowedClockAction. */
  action?: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  /** Field tersembunyi tambahan yang ikut terkirim (pinjam HP: borrowerId + pin). */
  hiddenFields?: Record<string, string>;
  /** Dipanggil sekali sesudah ketukan berhasil (pinjam HP: layar dibersihkan). */
  onSuccess?: (message: string) => void;
};

const STAGE_STYLE: Record<string, string> = {
  masuk: "bg-gradient-to-r from-emerald-600 to-emerald-800 hover:from-emerald-700 hover:to-emerald-900",
  istirahat: "bg-gradient-to-r from-amber-500 to-orange-700 hover:from-amber-600 hover:to-orange-800",
  pulang: "bg-gradient-to-r from-rose-600 to-red-800 hover:from-rose-700 hover:to-red-900",
  lembur: "bg-gradient-to-r from-violet-600 to-indigo-800 hover:from-violet-700 hover:to-indigo-900",
  ganti_jam_masuk: "bg-gradient-to-r from-sky-600 to-blue-800 hover:from-sky-700 hover:to-blue-900",
  ganti_jam_pulang: "bg-gradient-to-r from-teal-600 to-emerald-800 hover:from-teal-700 hover:to-emerald-900",
};

/** Jarak haversine sudah tersedia di server (lib/geo) — dipakai juga di klien untuk pil GPS. */
function gpsErrorText(code: number): string {
  if (code === 1) return "Izin lokasi (GPS) ditolak. Aktifkan izin lokasi di browser Anda.";
  if (code === 2) return "Sinyal GPS tidak tersedia. Pastikan GPS/Lokasi HP menyala.";
  if (code === 3) return "Waktu pencarian GPS habis. Coba klik Refresh GPS.";
  return "Gagal mendapatkan lokasi GPS.";
}

/**
 * Kartu absen ala aplikasi lama: jam besar live + tanggal Indonesia,
 * kamera live yang aktif otomatis, pil GPS (jarak + akurasi + status area),
 * dan SATU TOMBOL PINTAR. Foto dijepret otomatis saat tombol ditekan
 * (maks 640px, JPEG 0,72, watermark nama | tanggal-jam | GPS).
 * Tanpa tombol "Ambil Foto" terpisah.
 */
export default function SelfieCapture({
  userName,
  nextStage,
  lastPunchAt,
  office,
  allowOutsideArea,
  action,
  hiddenFields,
  onSuccess,
}: Props) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(action ?? clockAction, { ok: false, message: "" });
  const [now, setNow] = useState(() => new Date());
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [gps, setGps] = useState<GpsReading | null>(null);
  const [gpsError, setGpsError] = useState("");
  const [uploadPhoto, setUploadPhoto] = useState<string>("");
  const [localError, setLocalError] = useState("");
  const [inCooldown, setInCooldown] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const watchRef = useRef<number | null>(null);
  const bestGpsRef = useRef<GpsReading | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const latRef = useRef<HTMLInputElement>(null);
  const lngRef = useRef<HTMLInputElement>(null);

  const done = nextStage.type === "selesai";

  /* Beri tahu induk sekali saat ketukan berhasil (pinjam HP membersihkan layar). */
  const successSentRef = useRef(false);
  useEffect(() => {
    if (state.ok && state.message && !successSentRef.current) {
      successSentRef.current = true;
      onSuccess?.(state.message);
    }
  }, [state, onSuccess]);

  /* Jam live (detik berjalan, zona Asia/Jakarta). */
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  /* Selama 1 menit sejak ketukan terakhir, tombol tahap berikutnya
     tampil NONAKTIF (abu-abu) — TANPA angka hitung mundur apa pun. */
  useEffect(() => {
    if (!lastPunchAt) {
      setInCooldown(false);
      return;
    }
    const remaining = 60_000 - (Date.now() - new Date(lastPunchAt).getTime());
    if (remaining <= 0) {
      setInCooldown(false);
      return;
    }
    setInCooldown(true);
    const t = setTimeout(() => setInCooldown(false), remaining);
    return () => clearTimeout(t);
  }, [lastPunchAt]);

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }

  async function startCamera() {
    setCameraError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Browser tidak mendukung kamera live. Gunakan unggah foto manual di bawah.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
    } catch (err) {
      setCameraOn(false);
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("not found") || msg.includes("NotFoundError") || msg.toLowerCase().includes("requested device")) {
        setCameraError("Kamera tidak ditemukan di perangkat ini. Bila memakai komputer tanpa kamera, unggah foto dari galeri di bawah.");
      } else if (msg.includes("denied") || msg.includes("NotAllowedError") || msg.includes("Permission")) {
        setCameraError("Izin kamera ditolak. Izinkan akses kamera di pengaturan browser, lalu muat ulang halaman.");
      } else {
        setCameraError(`Kamera Live tidak aktif: ${msg || "tidak diketahui"}. Silakan izinkan akses kamera pada pengaturan browser Anda.`);
      }
    }
  }

  function startGpsWatch() {
    if (watchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    }
    setGpsError("");
    if (!navigator.geolocation) {
      setGpsError("Perangkat ini tidak mendukung GPS.");
      return;
    }
    const onPos = (pos: GeolocationPosition) => {
      const reading: GpsReading = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Math.round(pos.coords.accuracy || 999),
        at: Date.now(),
      };
      const best = bestGpsRef.current;
      if (!best || reading.accuracy <= best.accuracy + 5 || reading.at - best.at > 15000) {
        bestGpsRef.current = reading;
        setGps(reading);
      }
    };
    const onErr = (err: GeolocationPositionError) => {
      setGpsError(gpsErrorText(err.code));
    };
    watchRef.current = navigator.geolocation.watchPosition(onPos, onErr, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    });
  }

  /* Kamera + GPS langsung aktif saat halaman absen dibuka (kecuali sudah selesai). */
  useEffect(() => {
    if (done) return;
    startCamera();
    startGpsWatch();
    return () => {
      stopCamera();
      if (watchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  function watermarkText(): string {
    const when = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    const g = bestGpsRef.current;
    return `${userName} | ${when} | GPS:${g ? `${g.lat.toFixed(5)},${g.lng.toFixed(5)}` : "-"}`;
  }

  /** Jepret satu frame dari video: maks 640px, JPEG 0,72, tanpa cermin + watermark. */
  function captureFromVideo(): string | null {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const scale = Math.min(1, 640 / vw);
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.translate(w, 0);
    ctx.scale(-1, 1); // batalkan cermin supaya teks/wajah terlihat natural
    ctx.drawImage(video, 0, 0, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const wm = watermarkText();
    let fontSize = 12;
    ctx.font = `bold ${fontSize}px sans-serif`;
    while (ctx.measureText(wm).width > w - 20 && fontSize > 8) {
      fontSize -= 1;
      ctx.font = `bold ${fontSize}px sans-serif`;
    }
    ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
    ctx.fillRect(0, h - 34, w, 34);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(wm, 10, h - 13);
    return canvas.toDataURL("image/jpeg", 0.72);
  }

  /** Fallback: foto dari galeri (bila perangkat tanpa kamera) — dikompres sama + watermark. */
  function handleFileUpload(file: File) {
    setLocalError("");
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 640 / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const wm = watermarkText();
        let fontSize = 12;
        ctx.font = `bold ${fontSize}px sans-serif`;
        while (ctx.measureText(wm).width > w - 20 && fontSize > 8) {
          fontSize -= 1;
          ctx.font = `bold ${fontSize}px sans-serif`;
        }
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.fillRect(0, h - 34, w, 34);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(wm, 10, h - 13);
        setUploadPhoto(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => setLocalError("Foto tidak bisa dibaca. Pilih foto lain.");
      img.src = String(reader.result);
    };
    reader.onerror = () => setLocalError("Foto tidak bisa dibuka. Coba lagi.");
    reader.readAsDataURL(file);
  }

  function handlePunch() {
    setLocalError("");
    if (done || pending) return;
    if (inCooldown) {
      setLocalError("Absensi baru saja tercatat, coba lagi sebentar lagi.");
      return;
    }
    const photo = captureFromVideo() ?? uploadPhoto;
    if (!photo) {
      setLocalError("Kamera belum aktif. Pastikan izin kamera sudah diaktifkan di browser, atau unggah foto dari galeri.");
      return;
    }
    if (photoRef.current) photoRef.current.value = photo;
    const g = bestGpsRef.current;
    if (latRef.current) latRef.current.value = g ? String(g.lat) : "";
    if (lngRef.current) lngRef.current.value = g ? String(g.lng) : "";
    formRef.current?.requestSubmit();
  }

  const clockStr = now.toLocaleTimeString("id-ID", { hour12: false, timeZone: "Asia/Jakarta" });
  const dateStr = now.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });

  const officeKnown = office.lat != null && office.lng != null;
  const distance = gps && officeKnown ? haversineMeters(gps.lat, gps.lng, office.lat as number, office.lng as number) : null;
  const inside = distance != null ? distance <= office.radius || allowOutsideArea : null;
  const areaText =
    distance == null ? (officeKnown ? "—" : "LOKASI KANTOR BELUM DIATUR") : distance <= office.radius ? "DALAM AREA" : inside ? "LUAR AREA (DIIZINKAN)" : "LUAR AREA";
  const dotClass =
    !gps ? "bg-amber-400" : distance == null ? "bg-amber-400" : distance <= office.radius ? (gps.accuracy <= 50 ? "bg-emerald-400" : "bg-amber-400") : inside ? "bg-amber-400" : "bg-rose-500";

  const stageTone = nextStage.type === "istirahat" && nextStage.sub === "B-IN" ? "bg-gradient-to-r from-sky-600 to-blue-800 hover:from-sky-700 hover:to-blue-900" : (STAGE_STYLE[nextStage.type] ?? STAGE_STYLE.masuk);

  return (
    <div className="space-y-4">
      {/* Jam besar live + tanggal Indonesia */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0a0f38] to-[#1d4ed8] p-5 text-center text-white shadow-md">
        <p className="clock-big tabular-nums">{clockStr}</p>
        <p className="mt-1 text-sm text-blue-100">{dateStr}</p>
      </div>

      {/* Area kamera live — satu elemen video yang selalu terpasang supaya stream tidak putus saat state berubah */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 shadow-sm">
        <video ref={videoRef} autoPlay playsInline muted className="aspect-[4/3] w-full object-cover [transform:scaleX(-1)]" />
        {!cameraOn && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900 px-4 text-center">
            <MenuIcon name="Camera" className="h-10 w-10 shrink-0 text-slate-300" />
            <p className="text-sm font-semibold text-slate-300">{done ? "Absensi hari ini sudah selesai." : "Kamera sedang disiapkan…"}</p>
          </div>
        )}
        {/* Pil GPS + tombol refresh */}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2">
          <span className="inline-flex max-w-[75%] items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-bold text-slate-800 shadow">
            <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
            <span className="truncate">
              {!gps
                ? gpsError || "Mencari GPS…"
                : distance != null
                  ? `${distance} m (±${gps.accuracy} m) • ${areaText}`
                  : `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${gps.accuracy} m) • ${areaText}`}
            </span>
          </span>
          <button type="button" onClick={startGpsWatch} aria-label="Perbarui GPS" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/90 px-3 py-1.5 text-[11px] font-bold text-slate-800 shadow hover:bg-white">
            <MenuIcon name="RefreshCw" className="h-3.5 w-3.5 shrink-0" />
            GPS
          </button>
        </div>
      </div>

      {cameraError && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>Kamera Live tidak aktif:</strong> {cameraError}
        </div>
      )}

      {/* Fallback: unggah foto dari galeri bila kamera tidak tersedia */}
      {cameraError && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-sm font-semibold text-slate-700">Unggah foto selfie dari galeri</p>
          <p className="mt-0.5 text-xs text-slate-500">Foto dikompres otomatis (maks 640px) dan diberi watermark nama + jam + GPS seperti foto kamera.</p>
          <label className="mt-3 inline-block cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
            Pilih Foto
            <input
              type="file"
              accept="image/*"
              capture="user"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
              }}
            />
          </label>
          {uploadPhoto && (
            <p className="mt-2 text-sm font-semibold text-emerald-700">Foto siap dipakai — tekan tombol absen di bawah.</p>
          )}
        </div>
      )}

      {/* Satu tombol pintar */}
      <form ref={formRef} action={formAction}>
        <FormMessage result={state.message ? state : null} />
        {localError && (
          <p role="status" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">
            {localError}
          </p>
        )}
        <input type="hidden" name="kind" value={nextStage.type === "selesai" ? "masuk" : nextStage.type} />
        {hiddenFields &&
          Object.entries(hiddenFields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
        <input ref={photoRef} type="hidden" name="photo" defaultValue="" />
        <input ref={latRef} type="hidden" name="lat" defaultValue="" />
        <input ref={lngRef} type="hidden" name="lng" defaultValue="" />
        <button
          type="button"
          onClick={handlePunch}
          disabled={done || pending || inCooldown}
          className={`flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-4 text-base font-extrabold text-white shadow-lg transition disabled:cursor-not-allowed disabled:opacity-60 ${
            done || inCooldown ? "bg-slate-400" : stageTone
          }`}
        >
          {pending ? (
            "Mengirim Absensi…"
          ) : done ? (
            <>
              <MenuIcon name="Check" className="h-5 w-5 shrink-0" />
              Absensi hari ini selesai
            </>
          ) : (
            <>
              <MenuIcon name="Camera" className="h-5 w-5 shrink-0" />
              {nextStage.label}
            </>
          )}
        </button>
        {!done && (
          <p className="mt-2 text-center text-xs text-slate-500">
            Foto selfie dijepret otomatis saat tombol ditekan. {officeKnown ? `Radius kantor ${office.radius} m.` : "Lokasi kantor belum diatur admin — absen tercatat tanpa GPS."}
          </p>
        )}
      </form>
    </div>
  );
}
