import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  Hammer,
  Loader2,
  Navigation,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import OrderStatusBadge from './OrderStatusBadge';
import { ROLE_LABEL, fmtDateTime, type Step } from './opportunityTimeline';

/** Kartdakı qısa mərhələ zolağı. */
export function OpportunityStepper({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex items-start gap-0 overflow-x-auto pb-1" aria-label="Sifarişin mərhələləri">
      {steps.map((s, i) => {
        const bad = s.tone === 'bad';
        const dot = bad
          ? 'bg-rose-500 border-rose-500 text-white'
          : s.current
            ? 'bg-brand-600 border-brand-600 text-white ring-4 ring-brand-500/20'
            : s.done
              ? 'bg-emerald-500 border-emerald-500 text-white'
              : 'bg-white border-border text-muted';
        const line = steps[i + 1]?.done ? (steps[i + 1].tone === 'bad' ? 'bg-rose-300' : 'bg-emerald-400') : 'bg-border';
        return (
          <li key={s.key} className="flex items-start min-w-[88px] flex-1">
            <div className="flex flex-col items-center text-center w-full">
              <div className="flex items-center w-full">
                <span className={`h-px flex-1 ${i === 0 ? 'bg-transparent' : s.done ? (bad ? 'bg-rose-300' : 'bg-emerald-400') : 'bg-border'}`} />
                <span className={`w-6 h-6 rounded-full border-2 flex items-center justify-center text-[10px] font-extrabold shrink-0 ${dot}`}>
                  {bad ? <X size={12} /> : s.done ? <CheckCircle2 size={12} /> : i + 1}
                </span>
                <span className={`h-px flex-1 ${i === steps.length - 1 ? 'bg-transparent' : line}`} />
              </div>
              <span className={`mt-1 text-[11px] leading-tight font-bold ${bad ? 'text-rose-600' : s.current ? 'text-brand-700' : s.done ? 'text-ink' : 'text-muted'}`}>
                {s.label}
              </span>
              {s.at && <span className="text-[10px] text-muted leading-tight">{fmtDateTime(s.at)}</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface TimelineEvent {
  at: string;
  kind: string;
  title: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  old_status: string | null;
  new_status: string | null;
  amount: number | string | null;
  note: string | null;
}

interface TimelineData {
  opportunity: {
    id: string;
    number: string;
    title: string;
    status: string;
    created_at: string | null;
    customer_name: string | null;
    provider_name: string | null;
    budget: number | string | null;
    location: string | null;
    cancellation_reason: string | null;
  };
  events: TimelineEvent[];
}

const KIND: Record<string, { Icon: LucideIcon; cls: string }> = {
  created: { Icon: Sparkles, cls: 'bg-brand-50 text-brand-700' },
  offer: { Icon: Send, cls: 'bg-sky-50 text-sky-700' },
  paid: { Icon: Wallet, cls: 'bg-emerald-50 text-emerald-700' },
  status: { Icon: Flag, cls: 'bg-indigo-50 text-indigo-700' },
  navigation_started: { Icon: Navigation, cls: 'bg-cyan-50 text-cyan-700' },
  work_started: { Icon: Hammer, cls: 'bg-amber-50 text-amber-700' },
  work_ended: { Icon: CheckCircle2, cls: 'bg-orange-50 text-orange-700' },
  admin_approved: { Icon: ShieldCheck, cls: 'bg-violet-50 text-violet-700' },
  escrow_released: { Icon: Banknote, cls: 'bg-emerald-50 text-emerald-700' },
  refund: { Icon: RotateCcw, cls: 'bg-rose-50 text-rose-700' },
};

function actorText(e: TimelineEvent): string {
  const role = e.actor_role ? ROLE_LABEL[e.actor_role] ?? e.actor_role : null;
  if (e.actor_role === 'system' && !e.actor_name) return 'Sistem (avtomatik)';
  if (e.actor_name && role) return `${e.actor_name} · ${role}`;
  return e.actor_name ?? role ?? 'Naməlum';
}

/** Fürsətin tam tarixçəsi: hər mərhələ, tarix-saat-saniyə, kim dəyişib. */
export default function OpportunityTimelineModal({
  opportunityId,
  onClose,
  onOpenOrder,
}: {
  opportunityId: string;
  onClose: () => void;
  onOpenOrder?: () => void;
}) {
  const [data, setData] = useState<TimelineData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    void supabase
      .rpc('admin_opportunity_timeline', { p_opportunity_id: opportunityId })
      .then(({ data: d, error: e }) => {
        if (!alive) return;
        if (e) setError(e.message);
        else setData(d as TimelineData);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const op = data?.opportunity;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sifarişin tarixçəsi"
        className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-5 border-b border-border">
          <div className="min-w-0">
            <p className="text-xs font-bold text-muted">Sifariş #{op?.number ?? opportunityId.slice(0, 8).toUpperCase()}</p>
            <h3 className="font-extrabold text-ink text-lg truncate">{op?.title ?? 'Tarixçə'}</h3>
            {op && (
              <div className="flex items-center gap-2 flex-wrap mt-1 text-sm text-ink-soft">
                <OrderStatusBadge status={op.status} />
                <span>Müştəri: <b>{op.customer_name ?? '—'}</b></span>
                {op.provider_name && <span>· Usta: <b>{op.provider_name}</b></span>}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenOrder && (
              <button
                type="button"
                onClick={onOpenOrder}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-50 text-brand-700 font-bold text-sm hover:bg-brand-100"
              >
                <ExternalLink size={14} /> Fürsəti aç
              </button>
            )}
            <button type="button" onClick={onClose} className="p-2 rounded-lg text-muted hover:bg-surface-alt" aria-label="Bağla">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto">
          {error ? (
            <p className="text-sm text-danger font-medium">Tarixçə yüklənmədi: {error}</p>
          ) : !data ? (
            <p className="text-sm text-muted flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Yüklənir...</p>
          ) : data.events.length === 0 ? (
            <p className="text-sm text-muted">Hadisə yoxdur</p>
          ) : (
            <ol className="relative border-l-2 border-border ml-4 space-y-5">
              {data.events.map((e, i) => {
                const k = KIND[e.kind] ?? { Icon: Clock, cls: 'bg-gray-100 text-gray-600' };
                const Icon = k.Icon;
                return (
                  <li key={`${e.kind}-${e.at}-${i}`} className="ml-6">
                    <span className={`absolute -left-[15px] w-7 h-7 rounded-full flex items-center justify-center ring-4 ring-white ${k.cls}`}>
                      <Icon size={14} />
                    </span>
                    <div className="flex items-baseline justify-between gap-3 flex-wrap">
                      <p className="font-bold text-ink text-sm">{e.title}</p>
                      <time className="text-xs font-mono text-muted" dateTime={e.at}>{fmtDateTime(e.at, true)}</time>
                    </div>
                    {e.kind === 'offer' && e.new_status && (
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                        Təklifin indiki statusu: <OrderStatusBadge status={e.new_status} />
                      </div>
                    )}
                    {e.kind === 'status' && (
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        <OrderStatusBadge status={e.old_status} />
                        <ArrowRight size={12} className="text-muted" />
                        <OrderStatusBadge status={e.new_status} />
                      </div>
                    )}
                    <p className="text-xs text-ink-soft mt-1">
                      {actorText(e)}
                      {e.amount != null && <span className="ml-2 font-bold text-ink">{Number(e.amount).toFixed(2)} ₼</span>}
                    </p>
                    {e.note && <p className="text-xs text-muted mt-0.5">{e.note}</p>}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
