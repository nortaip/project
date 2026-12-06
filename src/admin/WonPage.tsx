import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Calendar,
  Loader2,
  MapPin,
  Star,
  Trophy,
  UserRound,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { myCustomerReviews, type MyCustomerReview } from '../lib/customerReviews';
import { RateCustomerModal, Stars } from '../components/customerReview/CustomerReview';
import {
  Card,
  EmptyState,
  SectionHeader,
} from '../components/ui';

interface WonOffer {
  id: string;
  offer_amount: number;
  created_at: string;
  opportunity: {
    title: string;
    location: string | null;
    completed_at: string | null;
    created_by: string | null;
  } | null;
  provider_reviews: { rating: number; comment: string }[] | null;
  /** ustanın müştəriyə verdiyi rəy (customer_reviews — ayrıca) */
  my_review?: MyCustomerReview | null;
  customer_name?: string | null;
}

export default function WonPage() {
  const { t } = useTranslation();
  const [offers, setOffers] = useState<WonOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchWon = async (uid: string) => {
    const { data, error: fetchErr } = await supabase
      .from('opportunities_offers')
      .select(
        `
          id,
          offer_amount,
          created_at,
          opportunity:opportunities!fk_opportunity(title, location, completed_at, created_by),
          provider_reviews(rating, comment)
        `,
      )
      .eq('provider_id', uid)
      .eq('status', 'completed')
      .order('created_at', { ascending: false });

    if (fetchErr) {
      setError(`Yükləmə xətası: ${fetchErr.message}`);
      return [];
    }
    const rows = (data ?? []) as unknown as WonOffer[];
    const customerIds = [...new Set(rows.map((d) => d.opportunity?.created_by).filter(Boolean))] as string[];
    const [mine, names] = await Promise.all([
      myCustomerReviews(rows.map((d) => d.id)),
      customerIds.length
        ? supabase.from('profiles').select('id, name').in('id', customerIds)
        : Promise.resolve({ data: [] as { id: string; name: string | null }[] }),
    ]);
    const nameById = new Map(((names.data ?? []) as { id: string; name: string | null }[]).map((p) => [p.id, p.name]));
    return rows.map((d) => ({
      ...d,
      provider_reviews: d.provider_reviews ?? [],
      my_review: mine[d.id] ?? null,
      customer_name: d.opportunity?.created_by ? nameById.get(d.opportunity.created_by) ?? null : null,
    }));
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      const { data: { user }, error: userErr } = await supabase.auth.getUser();
      if (userErr || !user) {
        setError('Hesabına daxil ol.');
        setLoading(false);
        return;
      }
      setUserId(user.id);
      setOffers(await fetchWon(user.id));
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`won_offers_for_user_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'opportunities_offers',
          filter: `provider_id=eq.${userId}`,
        },
        async () => setOffers(await fetchWon(userId)),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

  return (
    <div>
      <SectionHeader
        title={t('won.title')}
        subtitle={t('won.subtitleCount', { count: offers.length })}
      />

      {loading ? (
        <Card variant="default" padding="lg" className="flex items-center justify-center">
          <Loader2 size={22} className="animate-spin text-brand-600" />
        </Card>
      ) : error ? (
        <Card variant="default" padding="lg" className="text-center">
          <AlertTriangle size={28} className="text-danger mx-auto mb-3" />
          <p className="text-sm text-danger">{error}</p>
        </Card>
      ) : offers.length === 0 ? (
        <EmptyState
          title={t('won.emptyTitle')}
          description={t('won.emptyBody')}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {offers.map((offer) => (
            <WonCard
              key={offer.id}
              offer={offer}
              onRated={async () => userId && setOffers(await fetchWon(userId))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function WonCard({ offer, onRated }: { offer: WonOffer; onRated: () => void }) {
  const { t } = useTranslation();
  const review = offer.provider_reviews?.[0];
  const [rating, setRating] = useState(false);

  return (
    <Card variant="default" padding="md" className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-success/10 text-success text-[11px] font-extrabold uppercase tracking-wider mb-2">
            <Trophy size={12} />
            Qazanıldı
          </div>
          <h3 className="font-extrabold text-base sm:text-lg text-ink line-clamp-2">
            {offer.opportunity?.title ?? 'Naməlum sorğu'}
          </h3>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-xs text-muted">
        {offer.opportunity?.location && (
          <span className="inline-flex items-center gap-1">
            <MapPin size={12} />
            {offer.opportunity.location}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <Calendar size={12} />
          {/* İşin tamamlandığı gün (təklifin göndərildiyi gün yox) */}
          {(() => {
            const d = new Date(offer.opportunity?.completed_at ?? offer.created_at);
            const p2 = (n: number) => String(n).padStart(2, '0');
            return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`;
          })()}
        </span>
      </div>

      {/* Review */}
      {review && (
        <div className="p-4 rounded-2xl bg-warning/5 border border-warning/20">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-xs uppercase font-bold tracking-wide text-muted">
              {t('custReview.fromCustomer')}
            </span>
            <div className="inline-flex items-center gap-1">
              {[...Array(5)].map((_, i) => (
                <Star
                  key={i}
                  size={14}
                  className={
                    i < review.rating ? 'fill-warning text-warning' : 'text-border'
                  }
                />
              ))}
              <span className="ml-1 text-xs font-bold text-ink-soft">
                {review.rating}/5
              </span>
            </div>
          </div>
          {review.comment && (
            <p className="text-sm italic text-ink-soft leading-relaxed">
              "{review.comment}"
            </p>
          )}
        </div>
      )}

      {/* Ustanın müştəriyə rəyi — müştərinin rəyindən ayrıdır */}
      <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-teal-50/60 border border-teal-100">
        <span className="inline-flex items-center gap-1.5 text-xs uppercase font-bold tracking-wide text-teal-700">
          <UserRound size={13} />
          {t('custReview.yours')}
        </span>
        {offer.my_review ? (
          <span className="inline-flex items-center gap-1.5" title={offer.my_review.comment ?? ''}>
            <Stars value={offer.my_review.rating} />
            <span className="text-xs font-bold text-ink-soft">{offer.my_review.rating}/5</span>
          </span>
        ) : offer.opportunity?.created_by ? (
          <button
            type="button"
            onClick={() => setRating(true)}
            className="px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-extrabold hover:bg-teal-700"
          >
            {t('custReview.rate')}
          </button>
        ) : (
          <span className="text-xs text-muted">—</span>
        )}
      </div>
      {rating && (
        <RateCustomerModal
          offerId={offer.id}
          customerName={offer.customer_name}
          jobTitle={offer.opportunity?.title}
          onClose={() => setRating(false)}
          onDone={() => {
            setRating(false);
            onRated();
          }}
        />
      )}

      <div className="flex items-end justify-between pt-3 border-t border-border">
        <div>
          <div className="text-[11px] uppercase font-bold tracking-wide text-muted">
            Qazanılan məbləğ
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-success">
            {offer.offer_amount} ₼
          </div>
        </div>
      </div>
    </Card>
  );
}
