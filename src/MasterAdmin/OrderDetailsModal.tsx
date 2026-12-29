import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CalendarDays,
  Clock,
  CreditCard,
  ExternalLink,
  Image as ImageIcon,
  ListChecks,
  MapPin,
  MessageCircle,
  Phone,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { supabase, API_BASE_URL } from '../lib/supabase';
import { fmtAzn, formatDateTimeShort, formatYmd, priceBreakdown } from '../lib/offerTerms';
import { parseCoords, parseExtras, useQuestionLabels } from '../admin/opportunityUtils';
import OrderStatusBadge from './OrderStatusBadge';

/* Admin → Fürsətlər → "Detallar": sifarişin bütün məlumatı və təkliflər.
   Hər tərəfə (müştəri, usta) buradan mesaj yazmaq olur (AdminOrderChat). */

export interface DetailsOpportunity {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  date?: string | null;
  status?: string | null;
  category_id?: string | null;
  subcategory_id?: string | null;
  extra_answers?: unknown;
  budget?: number | null;
  photos?: string[] | null;
  created_at: string;
  created_by: string;
  accepted_offer_id?: string | null;
  cancellation_reason?: string | null;
  work_started_at?: string | null;
  work_ended_at?: string | null;
  completed_at?: string | null;
}

export interface DetailsOffer {
  id: string;
  provider_id: string;
  offer_amount: number;
  status: string;
  created_at: string;
  price_unit?: string | null;
  unit_price?: number | null;
  quantity?: number | null;
  proposed_at?: string | null;
  payment_method?: string | null;
}

export interface DetailsProfile {
  id: string;
  name?: string | null;
  phone_number?: string | null;
  email?: string | null;
}

/** Mobil tətbiqdəki sifariş nömrəsi: #<il>-<id-dəki rəqəmlərin son 3-ü> */
export function orderCode(id: string, createdAt?: string | null): string {
  const yy = new Date(createdAt || Date.now()).getFullYear() % 100;
  const digits = id.replace(/\D/g, '');
  return `#${yy}-${digits.length >= 3 ? digits.slice(-3) : digits.padStart(3, '0')}`;
}

const PAYMENT: Record<string, { label: string; Icon: typeof CreditCard }> = {
  card: { label: 'Kartla', Icon: CreditCard },
  cash: { label: 'Nağd', Icon: Banknote },
  balance: { label: 'Balansdan', Icon: Wallet },
};

// Şəkil ünvanları müştəridən gəlir: yalnız http(s) və ya `/` ilə başlayan (öz
// serverimiz) ünvanlar qəbul olunur, `javascript:` / `data:` və s. atılır.
const absUrl = (u: unknown): string | null => {
  if (typeof u !== 'string') return null;
  const s = u.trim();
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) return `${API_BASE_URL}${s}`;
  try {
    const { protocol } = new URL(s);
    return protocol === 'https:' || protocol === 'http:' ? s : null;
  } catch {
    return null;
  }
};

const isAccepted = (o: DetailsOffer, op: DetailsOpportunity) =>
  o.id === op.accepted_offer_id || o.status === 'accepted' || o.status === 'completed';

function Row({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 min-w-0">
      <span className="w-8 h-8 rounded-lg bg-surface-alt text-muted flex items-center justify-center shrink-0">{icon}</span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted">{label}</p>
        <div className="text-sm font-semibold text-ink break-words">{children}</div>
      </div>
    </div>
  );
}

export default function OrderDetailsModal({
  opportunity: op,
  creator,
  offers,
  profiles,
  onClose,
  onMessage,
}: {
  opportunity: DetailsOpportunity;
  creator?: DetailsProfile;
  offers: DetailsOffer[];
  profiles: Record<string, DetailsProfile>;
  onClose: () => void;
  /** Bu istifadəçiyə mesaj yaz (müştəri və ya usta) */
  onMessage: (userId: string) => void;
}) {
  const qmap = useQuestionLabels();
  const [category, setCategory] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const parts: string[] = [];
      if (op.category_id) {
        const { data } = await supabase.from('service_categories').select('label').eq('id', op.category_id).maybeSingle();
        if (data?.label) parts.push(data.label);
      }
      if (op.subcategory_id) {
        const { data } = await supabase.from('service_subcategories').select('label').eq('id', op.subcategory_id).maybeSingle();
        if (data?.label) parts.push(data.label);
      }
      if (alive) setCategory(parts.length ? parts.join(' › ') : null);
    })();
    return () => {
      alive = false;
    };
  }, [op.category_id, op.subcategory_id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    // Pəncərə açıq ikən arxadakı səhifə sürüşməsin
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  // extra_answers jsonb: obyekt və ya (köhnə yazılarda) JSON mətni ola bilər
  const extras = useMemo(() => {
    const raw = typeof op.extra_answers === 'string' ? op.extra_answers : JSON.stringify(op.extra_answers ?? {});
    const loc = (op.location ?? '').trim();
    return parseExtras(raw, qmap).filter(
      (e) => !['location', 'address', 'date', 'budget'].includes(e.key) && !(loc && e.value.trim() === loc),
    );
  }, [op.extra_answers, op.location, qmap]);

  const coords =
    op.latitude != null && op.longitude != null && Number(op.latitude) && Number(op.longitude)
      ? ([Number(op.latitude), Number(op.longitude)] as [number, number])
      : parseCoords(op.location);
  const sortedOffers = [...offers].sort(
    (a, b) => Number(isAccepted(b, op)) - Number(isAccepted(a, op)) || a.offer_amount - b.offer_amount,
  );
  const photos = (op.photos ?? []).filter(Boolean);
  const timeline = [
    ['Yaradılıb', op.created_at],
    ['İşə başlayıb', op.work_started_at],
    ['İşi bitirib', op.work_ended_at],
    ['Tamamlanıb', op.completed_at],
  ].filter(([, v]) => !!v) as [string, string][];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white w-full sm:max-w-2xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Başlıq */}
        <div className="px-6 pt-5 pb-4 border-b border-border">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-extrabold text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md">
                  {orderCode(op.id, op.created_at)}
                </span>
                <OrderStatusBadge status={op.status} />
              </div>
              <h2 className="mt-1.5 text-xl font-extrabold text-ink leading-snug">{op.title}</h2>
              <p className="text-xs text-muted mt-0.5">Yaradılıb: {formatDateTimeShort(op.created_at)}</p>
            </div>
            <button type="button" onClick={onClose} className="p-2 rounded-xl text-muted hover:bg-surface-alt" aria-label="Bağla">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-5">
          {/* Əsas məlumat */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Row icon={<Tag size={15} />} label="Xidmət">
              {category ?? <span className="text-muted font-normal">—</span>}
            </Row>
            <Row icon={<CalendarDays size={15} />} label="Müştərinin istədiyi gün">
              {op.date ? formatYmd(op.date, { weekday: true }) : '—'}
            </Row>
            <Row icon={<MapPin size={15} />} label="Ünvan">
              {op.location && !parseCoords(op.location) ? op.location : coords ? 'Xəritədə seçilib' : '—'}
              {coords && (
                <a
                  href={`https://www.google.com/maps?q=${coords[0]},${coords[1]}`}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-2 inline-flex items-center gap-1 text-xs font-bold text-brand-600 hover:underline"
                >
                  Xəritədə aç <ExternalLink size={11} />
                </a>
              )}
            </Row>
            <Row icon={<Wallet size={15} />} label="Büdcə">
              {op.budget != null ? fmtAzn(op.budget) : <span className="text-muted font-normal">Göstərilməyib</span>}
            </Row>
          </div>

          {/* Müştəri */}
          <div className="rounded-2xl border border-border p-4 flex items-center gap-3">
            <span className="w-11 h-11 rounded-full bg-sky-50 text-sky-700 font-extrabold flex items-center justify-center shrink-0 text-lg">
              {(creator?.name || '?').charAt(0).toUpperCase()}
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Sifarişi verən</p>
              <p className="font-extrabold text-ink truncate">{creator?.name || 'İstifadəçi'}</p>
              <p className="text-xs text-muted flex flex-wrap gap-x-3">
                {creator?.phone_number && (
                  <a href={`tel:${creator.phone_number}`} className="inline-flex items-center gap-1 hover:text-brand-600">
                    <Phone size={11} /> {creator.phone_number}
                  </a>
                )}
                {creator?.email && <span className="truncate">{creator.email}</span>}
                {!creator?.phone_number && !creator?.email && <span>Əlaqə məlumatı yoxdur</span>}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onMessage(op.created_by)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-50 text-sky-700 font-bold text-sm hover:bg-sky-100 shrink-0"
            >
              <MessageCircle size={14} /> Yaz
            </button>
          </div>

          {/* Açıqlama */}
          {op.description?.trim() && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted mb-1">Açıqlama</p>
              <p className="text-sm text-ink whitespace-pre-line leading-relaxed">{op.description}</p>
            </div>
          )}

          {op.cancellation_reason?.trim() && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-800">
              <b>Ləğv səbəbi:</b> {op.cancellation_reason}
            </div>
          )}

          {/* Şəkillər */}
          {photos.length > 0 && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted mb-2 flex items-center gap-1.5">
                <ImageIcon size={12} /> Şəkillər ({photos.length})
              </p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {photos.map((u) => {
                  const url = absUrl(u);
                  return url ? (
                    <a key={u} href={url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                      <img src={url} alt="" className="w-24 h-24 rounded-xl object-cover border border-border" />
                    </a>
                  ) : null;
                })}
              </div>
            </div>
          )}

          {/* Əlavə suallar */}
          {extras.length > 0 && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted mb-2 flex items-center gap-1.5">
                <ListChecks size={12} /> Müştərinin cavabları
              </p>
              <dl className="rounded-2xl bg-surface-alt divide-y divide-border">
                {extras.map((e) => (
                  <div key={e.key} className="px-4 py-2.5 grid grid-cols-1 sm:grid-cols-[minmax(0,40%)_1fr] gap-x-4 gap-y-0.5">
                    <dt className="text-xs font-semibold text-muted">{e.label ?? 'Cavab'}</dt>
                    <dd className="text-sm text-ink break-words">{e.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {/* Təkliflər */}
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted mb-2">Təkliflər ({offers.length})</p>
            {sortedOffers.length === 0 ? (
              <p className="text-sm text-muted rounded-2xl bg-surface-alt px-4 py-3">Hələ təklif yoxdur</p>
            ) : (
              <ul className="space-y-2">
                {sortedOffers.map((o) => {
                  const p = profiles[o.provider_id];
                  const accepted = isAccepted(o, op);
                  const pay = o.payment_method ? PAYMENT[o.payment_method] : null;
                  const breakdown = priceBreakdown(o);
                  return (
                    <li
                      key={o.id}
                      className={`rounded-2xl border p-3.5 flex items-start gap-3 ${
                        accepted ? 'border-emerald-300 bg-emerald-50/50' : 'border-border'
                      }`}
                    >
                      <span className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-700 font-extrabold flex items-center justify-center shrink-0">
                        {(p?.name || '?').charAt(0).toUpperCase()}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-extrabold text-ink">{p?.name || 'Usta'}</span>
                          <OrderStatusBadge status={o.status} />
                          {accepted && (
                            <span className="text-[11px] font-bold text-emerald-700">✓ Sifarişi qəbul edən</span>
                          )}
                        </div>
                        <p className="text-xs text-muted mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                          {p?.phone_number ? (
                            <a href={`tel:${p.phone_number}`} className="inline-flex items-center gap-1 hover:text-brand-600">
                              <Phone size={11} /> {p.phone_number}
                            </a>
                          ) : (
                            p?.email && <span>{p.email}</span>
                          )}
                          {o.proposed_at && (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={11} /> Gəliş: {formatDateTimeShort(o.proposed_at)}
                            </span>
                          )}
                          {pay && (
                            <span className="inline-flex items-center gap-1">
                              <pay.Icon size={11} /> {pay.label}
                            </span>
                          )}
                          <span>Təklif: {formatDateTimeShort(o.created_at)}</span>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-lg font-extrabold text-ink leading-none">{fmtAzn(o.offer_amount)}</p>
                        {breakdown && <p className="text-[11px] text-muted mt-1">{breakdown}</p>}
                        <button
                          type="button"
                          onClick={() => onMessage(o.provider_id)}
                          className="mt-2 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 font-bold text-xs hover:bg-emerald-100"
                        >
                          <MessageCircle size={12} /> Yaz
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {timeline.length > 1 && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted mb-2">Gediş</p>
              <ol className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-soft">
                {timeline.map(([label, at]) => (
                  <li key={label}>
                    <b>{label}:</b> {formatDateTimeShort(at)}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
