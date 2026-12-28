import { useState } from 'react';
import { RefreshCw, Clock } from 'lucide-react';
import {
  BULK_TEXT,
  TONE_CLASS,
  invokeFn,
  type CheckResult,
  type CheckablePayment,
  type Payload,
} from './epointCheck';

/** Ödənişlər cədvəlinin üstündəki zolaq: gözləmədə olanların sayı + toplu yoxlama. */
export default function EpointPendingBar({
  pending,
  days,
  onlyPending,
  onToggleOnlyPending,
  onResults,
}: {
  pending: CheckablePayment[];
  /** Hesabat dövrü (gün); "Hamısı" üçün null → server maksimumu (365). */
  days: number | null;
  onlyPending: boolean;
  onToggleOnlyPending: (v: boolean) => void;
  onResults: (byId: Record<string, CheckResult>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<CheckResult | null>(null);
  if (pending.length === 0 && !summary) return null;

  const sum = pending.reduce((s, p) => s + (Number(p.amount) || 0), 0);

  async function runAll() {
    setBusy(true);
    setSummary(null);
    try {
      const d = await invokeFn('verify-pending-payments', { days: days ?? 365 });
      const byId: Record<string, CheckResult> = {};
      for (const it of (d.items as Array<Payload> | undefined) ?? []) {
        const r = BULK_TEXT[String(it.result)];
        if (r) byId[String(it.id)] = r;
      }
      onResults(byId);
      const parts = [
        `Yoxlandı: ${d.checked ?? 0}`,
        `tamamlandı: ${d.completed ?? 0}`,
        `uğursuz: ${d.failed ?? 0}`,
        `hələ ödənilməyib: ${d.still_pending ?? 0}`,
      ];
      if (Number(d.skipped)) parts.push(`kart qeydiyyatı: ${d.skipped}`);
      if (Number(d.errors)) parts.push(`xəta: ${d.errors}`);
      let text = parts.join(' · ');
      if (d.limit_reached) text += ' — ilk 200 ödəniş yoxlandı, qalanları üçün yenidən basın';
      if (d.config_error) {
        setSummary({
          tone: 'bad',
          text: `Epoint sorğunu rədd etdi (${String(d.config_error)}). Yoxlama dayandırıldı, heç bir ödənişə toxunulmadı — serverdəki Epoint açarlarını (EPOINT_PUBLIC_KEY / EPOINT_PRIVATE_KEY) yoxlayın.`,
        });
        return;
      }
      setSummary({ tone: Number(d.errors) ? 'bad' : 'ok', text });
    } catch (e) {
      setSummary({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:p-4">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-start gap-2 flex-1 min-w-0">
          <Clock size={18} className="text-amber-700 mt-0.5 shrink-0" />
          <div className="min-w-0">
            <div className="font-extrabold text-ink">
              {pending.length} ödəniş gözləmədədir
              {sum > 0 && <span className="text-amber-800"> · {sum.toFixed(2)} ₼</span>}
            </div>
            <p className="text-xs text-ink-soft leading-snug mt-0.5">
              Epoint nəticəni göndərməyibsə, buradan soruşub tamamlamaq olar. Eyni ödəniş iki
              dəfə yazılmır; son 30 dəqiqənin ödənişlərinə toplu yoxlamada toxunulmur.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-soft cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-amber-600"
              checked={onlyPending}
              onChange={(e) => onToggleOnlyPending(e.target.checked)}
            />
            Yalnız gözləmədə olanlar
          </label>
          <button
            type="button"
            onClick={() => void runAll()}
            disabled={busy || pending.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50"
          >
            <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
            {busy ? 'Yoxlanır…' : 'Hamısını Epoint-dən yoxla'}
          </button>
        </div>
      </div>
      {summary && (
        <p className={`mt-2 text-xs font-bold ${TONE_CLASS[summary.tone]}`}>{summary.text}</p>
      )}
    </div>
  );
}
