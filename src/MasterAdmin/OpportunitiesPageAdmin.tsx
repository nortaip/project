import React, { useEffect, useMemo, useState } from 'react';
import {
  Filter,
  Inbox,
  Search,
  Sparkles,
  Eye,
  Loader2,
  ShieldCheck,
  MessageCircle,
  History,
  Hash,
  CalendarRange,
  X,
} from 'lucide-react';
import { message } from 'antd';
import { supabase } from '../lib/supabase';
import OrderDetailsModal from './OrderDetailsModal';
import OrderStatusBadge from './OrderStatusBadge';
import AdminOrderChat from './AdminOrderChat';
import OpportunityTimelineModal, { OpportunityStepper } from './OpportunityTimeline';
import {
  buildSteps,
  fmtDateTime,
  localInputToIso,
  normalizeOrderNumber,
  orderNumber,
} from './opportunityTimeline';

interface Opportunity {
  id: string;
  title: string;
  description: string;
  location: string;
  date: string;
  status?: string;
  category_id: string;
  subcategory_id: string;
  extra_answers: unknown;
  budget?: number | null;
  created_at: string;
  created_by: string;
  accepted_offer_id?: string | null;
  photos?: string[] | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  cancellation_reason?: string | null;
  navigation_started_at?: string | null;
  work_started_at?: string | null;
  work_ended_at?: string | null;
  completed_at?: string | null;
}

interface Offer {
  id: string;
  opportunity_id: string;
  provider_id: string;
  offer_amount: number;
  status: 'pending' | 'accepted' | 'rejected' | 'completed' | 'cancelled' | string;
  created_at: string;
  price_unit?: string | null;
  unit_price?: number | null;
  quantity?: number | null;
  proposed_at?: string | null;
  payment_method?: string | null;
  paid_at?: string | null;
}

interface Profile {
  id: string;
  name?: string | null;
  phone_number?: string | null;
  email?: string | null;
}

type StatusFilter =
  | 'all'
  | 'unaccepted'
  | 'pending'
  | 'accepted'
  | 'pending_review'
  | 'rejected'
  | 'completed';

const FILTERS: Array<{ key: StatusFilter; label: string }> = [
  { key: 'pending_review', label: 'Təsdiq gözləyən' },
  { key: 'unaccepted', label: 'Qəbul edilməyənlər' },
  { key: 'pending', label: 'Gözləyən' },
  { key: 'accepted', label: 'Qəbul edilmiş' },
  { key: 'completed', label: 'Tamamlanmış' },
  { key: 'rejected', label: 'Rədd edilmiş' },
  { key: 'all', label: 'Hamısı' },
];

const OpportunitiesPageAdmin: React.FC = () => {
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [offers, setOffers] = useState<Record<string, Offer[]>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<StatusFilter>('unaccepted');
  const [search, setSearch] = useState('');
  const [detailsOpportunity, setDetailsOpportunity] = useState<Opportunity | null>(null);
  // Admin → sifarişin tərəfinə mesaj (müştəri və ya usta)
  const [chatWith, setChatWith] = useState<{ opportunityId: string; userId: string } | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [timelineFor, setTimelineFor] = useState<Opportunity | null>(null);
  // Serverdə axtarış: sifariş nömrəsi və yaradılma tarixi aralığı (tarix + saat + dəqiqə)
  const [numberInput, setNumberInput] = useState('');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [applied, setApplied] = useState({ number: '', from: '', to: '' });
  const hasServerFilter = Boolean(applied.number || applied.from || applied.to);

  const applySearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const next = { number: normalizeOrderNumber(numberInput), from: fromInput, to: toInput };
    if (next.from && next.to && next.from > next.to) {
      message.error('Başlanğıc tarixi son tarixdən sonra ola bilməz');
      return;
    }
    if (next.number && !/^[0-9a-f-]+$/.test(next.number)) {
      message.error('Sifariş nömrəsi yalnız rəqəm və a–f hərflərindən ibarətdir (məs. 3648868E)');
      return;
    }
    setApplied(next);
    // Axtarılan sifariş status filtrinə görə gizlənməsin
    if (next.number || next.from || next.to) setFilter('all');
  };

  const clearSearch = () => {
    setNumberInput('');
    setFromInput('');
    setToInput('');
    setApplied({ number: '', from: '', to: '' });
  };

  const approveOrder = async (op: Opportunity) => {
    if (approvingId) return;
    if (!confirm('Sifarişi tamamlanmış kimi təsdiq edirsiniz? Provayderin escrow balansı (kartla ödənişdə) buraxılacaq.')) {
      return;
    }
    setApprovingId(op.id);
    const { error } = await supabase.rpc('admin_complete_opportunity', {
      p_opportunity_id: op.id,
    });
    setApprovingId(null);
    if (error) {
      message.error(error.message);
      return;
    }
    message.success('Sifariş təsdiqləndi və tamamlandı');
    setOpportunities((prev) =>
      prev.map((o) => (o.id === op.id ? { ...o, status: 'completed' } : o)),
    );
  };

  useEffect(() => {
    const fetchAll = async () => {
      setLoading(true);
      setLoadError(null);
      let query = supabase.from('opportunities').select('*');
      if (applied.number) query = query.ilike('id', `${applied.number}%`);
      const fromIso = localInputToIso(applied.from);
      const toIso = localInputToIso(applied.to, true);
      if (fromIso) query = query.gte('created_at', fromIso);
      if (toIso) query = query.lte('created_at', toIso);
      const { data: opps, error } = await query
        .order('created_at', { ascending: false })
        // Böyüyən cədvəldə limitsiz sorğu ağırlaşır — son 1000 sifariş kifayətdir
        .limit(1000);
      if (error) {
        setLoadError(`Sifarişlər yüklənmədi: ${error.message}`);
        setLoading(false);
        return;
      }
      const oppList = (opps ?? []) as Opportunity[];
      setOpportunities(oppList);

      const oppIds = oppList.map((o) => o.id);
      let offerList: Offer[] = [];
      if (oppIds.length > 0) {
        const { data: offData, error: offErr } = await supabase
          .from('opportunities_offers')
          .select(
            'id, opportunity_id, provider_id, offer_amount, status, created_at,' +
              ' price_unit, unit_price, quantity, proposed_at, payment_method, paid_at',
          )
          .in('opportunity_id', oppIds);
        if (offErr) {
          setLoadError(`Təkliflər yüklənmədi: ${offErr.message}`);
        }
        offerList = (offData ?? []) as Offer[];
      }

      const map: Record<string, Offer[]> = {};
      for (const off of offerList) {
        if (!map[off.opportunity_id]) map[off.opportunity_id] = [];
        map[off.opportunity_id].push(off);
      }
      setOffers(map);

      const userIds = Array.from(
        new Set<string>([
          ...oppList.map((o) => o.created_by).filter(Boolean),
          ...offerList.map((o) => o.provider_id).filter(Boolean),
        ]),
      );
      if (userIds.length > 0) {
        const { data: profData } = await supabase
          .from('profiles')
          .select('id, name, phone_number, email')
          .in('id', userIds);
        const profMap: Record<string, Profile> = {};
        for (const p of (profData ?? []) as Profile[]) {
          profMap[p.id] = p;
        }
        setProfiles(profMap);
      }

      setLoading(false);
    };
    void fetchAll();
  }, [applied]);

  const counts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    let rejected = 0;
    let completed = 0;
    let total = 0;
    for (const list of Object.values(offers)) {
      for (const o of list) {
        total++;
        if (o.status === 'pending') pending++;
        else if (o.status === 'accepted') accepted++;
        else if (o.status === 'rejected') rejected++;
        else if (o.status === 'completed') completed++;
      }
    }
    return { total, pending, accepted, rejected, completed, unaccepted: pending + rejected };
  }, [offers]);

  const filteredOpportunities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return opportunities.filter((op) => {
      const opOffers = offers[op.id] ?? [];

      let statusMatch = true;
      if (filter !== 'all') {
        if (filter === 'unaccepted') {
          statusMatch = opOffers.some((o) => o.status === 'pending' || o.status === 'rejected');
        } else if (filter === 'pending_review') {
          // Təsdiq gözləyən: sifarişin (opportunity) statusu üzrə filtr
          statusMatch = op.status === 'pending_review';
        } else {
          statusMatch = opOffers.some((o) => o.status === filter);
        }
      }
      if (!statusMatch) return false;

      if (!q) return true;
      const inTitle = op.title?.toLowerCase().includes(q);
      const inDesc = op.description?.toLowerCase().includes(q);
      const creator = profiles[op.created_by];
      const inCreator =
        creator?.name?.toLowerCase().includes(q) ||
        creator?.phone_number?.toLowerCase().includes(q);
      return inTitle || inDesc || inCreator;
    });
  }, [opportunities, offers, filter, search, profiles]);

  const visibleOffersFor = (oppId: string): Offer[] => {
    const list = offers[oppId] ?? [];
    if (filter === 'all') return list;
    if (filter === 'unaccepted') {
      return list.filter((o) => o.status === 'pending' || o.status === 'rejected');
    }
    return list.filter((o) => o.status === filter);
  };

  return (
    <div className="space-y-5">
      {/* Yükləmə xətası banner-i */}
      {loadError && (
        <div className="rounded-xl border border-danger/20 bg-red-50 text-danger px-4 py-3 text-sm font-medium">
          {loadError}
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Cəmi təklif" value={counts.total} tint="brand" />
        <StatCard label="Qəbul edilməyib" value={counts.unaccepted} tint="amber" />
        <StatCard label="Qəbul edilib" value={counts.accepted} tint="emerald" />
        <StatCard label="Tamamlanıb" value={counts.completed} tint="violet" />
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-ink-soft text-sm font-bold">
            <Filter size={16} /> Status filtri
          </div>
          <div className="relative w-full sm:w-72">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Başlıq, müştəri, açıqlama..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-border focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 outline-none text-sm"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`px-3 py-1.5 rounded-xl text-sm font-bold border transition-colors ${
                  active
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-ink-soft border-border hover:border-brand-300 hover:text-brand-700'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        <form
          onSubmit={applySearch}
          className="flex flex-wrap items-end gap-3 pt-3 border-t border-border"
          aria-label="Sifariş axtarışı"
        >
          <label className="flex flex-col gap-1 text-xs font-bold text-ink-soft">
            <span className="flex items-center gap-1"><Hash size={12} /> Sifariş nömrəsi</span>
            <input
              value={numberInput}
              onChange={(e) => setNumberInput(e.target.value)}
              placeholder="məs. 3648868E"
              className="w-40 px-3 py-2 rounded-xl border border-border focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 outline-none text-sm font-mono uppercase placeholder:normal-case placeholder:font-sans"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-ink-soft">
            <span className="flex items-center gap-1"><CalendarRange size={12} /> Tarixdən (saat:dəq)</span>
            <input
              type="datetime-local"
              value={fromInput}
              onChange={(e) => setFromInput(e.target.value)}
              className="px-3 py-2 rounded-xl border border-border focus:border-brand-500 outline-none text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-ink-soft">
            <span className="flex items-center gap-1"><CalendarRange size={12} /> Tarixədək (saat:dəq)</span>
            <input
              type="datetime-local"
              value={toInput}
              onChange={(e) => setToInput(e.target.value)}
              className="px-3 py-2 rounded-xl border border-border focus:border-brand-500 outline-none text-sm"
            />
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 text-white font-bold text-sm hover:bg-brand-700"
          >
            <Search size={14} /> Axtar
          </button>
          {(hasServerFilter || numberInput || fromInput || toInput) && (
            <button
              type="button"
              onClick={clearSearch}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-ink-soft font-bold text-sm hover:bg-surface-alt"
            >
              <X size={14} /> Təmizlə
            </button>
          )}
          {hasServerFilter && !loading && (
            <span className="text-xs text-muted self-center">
              Tapıldı: <b className="text-ink">{opportunities.length}</b> sifariş (yaradılma vaxtına görə)
            </span>
          )}
        </form>
      </div>

      {/* List */}
      {loading ? (
        <div className="bg-white border border-border rounded-2xl p-12 text-center text-muted">
          Yüklənir...
        </div>
      ) : filteredOpportunities.length === 0 ? (
        <div className="bg-white border border-border rounded-2xl p-12 text-center text-muted flex flex-col items-center gap-3">
          <Inbox size={32} className="text-muted/60" />
          <p className="font-bold">Bu filtrə uyğun fürsət yoxdur</p>
          <p className="text-xs">
            {hasServerFilter
              ? 'Sifariş nömrəsini və ya tarix aralığını yoxlayın.'
              : 'Status filtrini dəyişməyə cəhd edin.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOpportunities.map((op) => {
            const creator = profiles[op.created_by];
            const visible = visibleOffersFor(op.id);
            // Sifarişi qəbul edən usta: müştərinin qəbul etdiyi təklif
            const acceptedOffer = (offers[op.id] ?? []).find(
              (o) => o.id === op.accepted_offer_id || o.status === 'accepted' || o.status === 'completed',
            );
            return (
              <div
                key={op.id}
                className="bg-white border border-border rounded-2xl p-5 hover:shadow-md transition-shadow"
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-muted bg-surface-alt px-2 py-0.5 rounded-md">
                        #{orderNumber(op.id)}
                      </span>
                      <h3 className="font-extrabold text-ink text-lg">{op.title}</h3>
                      {op.status && <OrderStatusBadge status={op.status} />}
                      <span className="text-xs text-muted">{fmtDateTime(op.created_at)}</span>
                    </div>
                    <p className="text-sm text-ink-soft mt-1">
                      <b>Müştəri:</b>{' '}
                      {creator
                        ? `${creator.name ?? '—'} (${creator.phone_number ?? creator.email ?? '—'})`
                        : op.created_by.slice(0, 8)}
                      {op.budget != null && (
                        <span className="ml-2 text-muted">
                          · Büdcə: <b>{op.budget} ₼</b>
                        </span>
                      )}
                    </p>
                    {op.description && (
                      <p className="text-sm text-muted mt-2 line-clamp-2">{op.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                    <button
                      type="button"
                      onClick={() => setChatWith({ opportunityId: op.id, userId: op.created_by })}
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-50 text-sky-700 font-bold text-sm hover:bg-sky-100 transition-colors"
                      title="Sifarişi verən müştəriyə mesaj yaz"
                    >
                      <MessageCircle size={14} /> Müştəriyə yaz
                    </button>
                    {acceptedOffer && (
                      <button
                        type="button"
                        onClick={() => setChatWith({ opportunityId: op.id, userId: acceptedOffer.provider_id })}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 font-bold text-sm hover:bg-emerald-100 transition-colors"
                        title={`Sifarişi qəbul edən ustaya mesaj yaz${profiles[acceptedOffer.provider_id]?.name ? ` (${profiles[acceptedOffer.provider_id]?.name})` : ''}`}
                      >
                        <MessageCircle size={14} /> Ustaya yaz
                      </button>
                    )}
                    {op.status === 'pending_review' && (
                      <button
                        type="button"
                        onClick={() => void approveOrder(op)}
                        disabled={approvingId === op.id}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 disabled:opacity-60 transition-colors"
                      >
                        {approvingId === op.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <ShieldCheck size={14} />
                        )}
                        Təsdiqlə
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTimelineFor(op)}
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-violet-50 text-violet-700 font-bold text-sm hover:bg-violet-100 transition-colors"
                      title="Hər mərhələ: nə vaxt və kim tərəfindən"
                    >
                      <History size={14} /> Tarixçə
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailsOpportunity(op)}
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-brand-50 text-brand-700 font-bold text-sm hover:bg-brand-100 transition-colors"
                    >
                      <Eye size={14} /> Detallar
                    </button>
                  </div>
                </div>

                <div className="mt-4">
                  <OpportunityStepper steps={buildSteps(op, offers[op.id] ?? [])} />
                </div>

                <div className="mt-4 border-t border-border pt-4">
                  <div className="flex items-center gap-2 mb-3">
                    <Sparkles size={14} className="text-brand-600" />
                    <span className="font-bold text-sm text-ink">
                      Təkliflər ({visible.length}
                      {visible.length !== (offers[op.id]?.length ?? 0) && (
                        <span className="text-muted font-normal">
                          {' / '}{offers[op.id]?.length ?? 0}
                        </span>
                      )}
                      )
                    </span>
                  </div>
                  {visible.length === 0 ? (
                    <p className="text-xs text-muted">Filtrə uyğun təklif yoxdur</p>
                  ) : (
                    <ul className="space-y-2">
                      {visible.map((offer) => {
                        const provider = profiles[offer.provider_id];
                        return (
                          <li
                            key={offer.id}
                            className="flex items-center justify-between gap-3 p-3 rounded-xl bg-surface-alt"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline gap-2 flex-wrap">
                                <span className="font-extrabold text-ink">
                                  {offer.offer_amount} ₼
                                </span>
                                {<OrderStatusBadge status={offer.status} />}
                              </div>
                              <p className="text-xs text-muted mt-0.5 truncate">
                                {provider?.name ?? '—'} ·{' '}
                                {provider?.phone_number ?? provider?.email ?? '—'}
                              </p>
                            </div>
                            <span className="text-xs text-muted shrink-0">
                              {fmtDateTime(offer.created_at)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setChatWith({ opportunityId: op.id, userId: offer.provider_id })}
                              className="p-2 rounded-lg text-muted hover:text-brand-600 hover:bg-white shrink-0"
                              title={`${provider?.name ?? 'Ustaya'} mesaj yaz`}
                              aria-label="Ustaya mesaj yaz"
                            >
                              <MessageCircle size={15} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {detailsOpportunity && (
        <OrderDetailsModal
          opportunity={detailsOpportunity}
          creator={profiles[detailsOpportunity.created_by]}
          offers={offers[detailsOpportunity.id] ?? []}
          profiles={profiles}
          onClose={() => setDetailsOpportunity(null)}
          onMessage={(userId) => setChatWith({ opportunityId: detailsOpportunity.id, userId })}
        />
      )}
      {timelineFor && (
        <OpportunityTimelineModal
          opportunityId={timelineFor.id}
          onClose={() => setTimelineFor(null)}
          onOpenOrder={() => {
            setDetailsOpportunity(timelineFor);
            setTimelineFor(null);
          }}
        />
      )}
      {chatWith && (
        <AdminOrderChat
          opportunityId={chatWith.opportunityId}
          userId={chatWith.userId}
          onClose={() => setChatWith(null)}
        />
      )}
    </div>
  );
};

function StatCard({
  label,
  value,
  tint,
}: {
  label: string;
  value: number;
  tint: 'brand' | 'amber' | 'emerald' | 'violet';
}) {
  const map: Record<typeof tint, string> = {
    brand: 'bg-brand-50 text-brand-700',
    amber: 'bg-amber-50 text-amber-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    violet: 'bg-violet-50 text-violet-700',
  };
  return (
    <div className="bg-white border border-border rounded-2xl p-4">
      <p className="text-xs font-bold text-muted uppercase tracking-wide">{label}</p>
      <div className="mt-2 flex items-baseline gap-2">
        <span className={`text-2xl font-extrabold ${map[tint].split(' ')[1]}`}>{value}</span>
        <span className={`text-xs font-bold ${map[tint]} px-2 py-0.5 rounded-md`}>təklif</span>
      </div>
    </div>
  );
}

export default OpportunitiesPageAdmin;
