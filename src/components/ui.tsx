export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_10px_rgba(10,15,56,0.07)] ${className}`}>
      {children}
    </section>
  );
}

export function SectionTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-bold tracking-tight text-[#0a0f38]">{title}</h2>
      {sub && <p className="mt-0.5 text-sm text-[#4a5a7d]">{sub}</p>}
    </div>
  );
}

const TONES: Record<string, string> = {
  blue: "from-blue-700 to-blue-900",
  green: "from-emerald-600 to-emerald-800",
  orange: "from-amber-500 to-orange-700",
  purple: "from-violet-600 to-indigo-800",
  red: "from-rose-600 to-red-800",
  slate: "from-slate-600 to-slate-800",
};

export function StatCard({ tone, label, value, sub }: { tone: string; label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className={`rounded-2xl bg-gradient-to-br ${TONES[tone] ?? TONES.blue} p-4 text-white shadow-md sm:p-5`}>
      <p className="text-xs font-bold uppercase tracking-widest text-white/80">{label}</p>
      {/* Angka mengecil otomatis di layar kecil (clamp mengikuti lebar layar),
          jadi nilai panjang tidak pernah keluar dari kartu di HP. */}
      <p className="mt-1 text-[clamp(1rem,5vw,1.875rem)] leading-tight font-bold break-words tracking-tight">{value}</p>
      {sub && <p className="mt-1 text-xs text-white/75">{sub}</p>}
    </div>
  );
}

export function DbNotice() {
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      <strong>Database belum terhubung.</strong> Proyek Neon bersama (AbsensiKu + SuperTimKu) masih disiapkan
      koordinator. Isi <code>DATABASE_URL</code> di <code>.env.local</code> lalu jalankan{" "}
      <code>npm run db:apply</code> dan <code>npm run db:seed</code> — lihat <code>DEPLOY_NOTES.md</code>.
      Halaman ini menampilkan struktur dan contoh tampilan, bukan data nyata.
    </div>
  );
}

export function FormMessage({ result }: { result: { ok: boolean; message: string } | null }) {
  if (!result || !result.message) return null;
  return (
    <p
      role="status"
      className={`rounded-xl px-4 py-3 text-sm font-semibold ${
        result.ok ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-rose-50 text-rose-800 border border-rose-200"
      }`}
    >
      {result.message}
    </p>
  );
}

export const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-200";

export const btnPrimary =
  "rounded-xl bg-blue-800 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-blue-900 disabled:opacity-50";

export const btnSecondary =
  "rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export const btnDanger =
  "rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100";
