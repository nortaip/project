import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, Star, StarHalf, UserRound, X } from 'lucide-react';
import {
  customerRatingSummary,
  errMsg,
  submitCustomerReview,
  type CustomerRating,
  type CustomerRatingSummary,
} from '../../lib/customerReviews';

/* Usta → müştəri rəyi. Müştərinin ustaya verdiyi rəydən (sarı ulduz,
   "Müştəri reytinqi") fərqlənsin deyə firuzəyi rəng + insan nişanı. */

const GOOD = ['paidOnTime', 'polite', 'clearTask', 'onTime', 'accurateAddress'] as const;
const BAD = ['keptWaiting', 'paymentIssue', 'rude', 'scopeChanged', 'wrongAddress'] as const;

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) =>
        value >= i ? (
          <Star key={i} size={size} className="fill-amber-400 text-amber-400" />
        ) : value >= i - 0.5 ? (
          <StarHalf key={i} size={size} className="fill-amber-400 text-amber-400" />
        ) : (
          <Star key={i} size={size} className="text-border" />
        ),
      )}
    </span>
  );
}

/** "👤 ★ 4.8 · 12 rəy" — rəyi yoxdursa "Yeni müştəri". */
export function CustomerRatingBadge({
  rating,
  onClick,
}: {
  rating?: CustomerRating | null;
  onClick?: () => void;
}) {
  const { t } = useTranslation();
  const has = !!rating && rating.reviews > 0;
  return (
    <button
      type="button"
      disabled={!has}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      title={t('custReview.customerRating')}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-extrabold enabled:hover:bg-teal-100 disabled:cursor-default"
    >
      <UserRound size={12} />
      {has ? (
        <>
          <Star size={12} className="fill-amber-400 text-amber-400" />
          {rating!.rating.toFixed(1)} · {t('custReview.reviewsCount', { count: rating!.reviews })}
        </>
      ) : (
        t('custReview.newCustomer')
      )}
    </button>
  );
}

function Shell({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-surface w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 relative">
        <button type="button" onClick={onClose} className="absolute right-4 top-4 p-1 text-muted" aria-label="close">
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

/** Usta bitmiş iş üçün müştərini qiymətləndirir (bir dəfə). */
export function RateCustomerModal({
  offerId,
  customerName,
  jobTitle,
  onClose,
  onDone,
}: {
  offerId: string;
  customerName?: string | null;
  jobTitle?: string | null;
  onClose: () => void;
  onDone: (rating: number) => void;
}) {
  const { t } = useTranslation();
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const keys = rating >= 4 ? GOOD : BAD;

  const pick = (r: number) => {
    if ((r >= 4) !== (rating >= 4)) setTags([]);
    setRating(r);
    setError(null);
  };

  const send = async () => {
    const tagText = keys.filter((k) => tags.includes(k)).map((k) => t(`custReview.tag.${k}`)).join(' · ');
    const comment = [tagText, text.trim()].filter(Boolean).join('\n');
    if (rating <= 2 && comment.length < 5) {
      setError(t('custReview.reasonRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await submitCustomerReview(offerId, rating, comment);
      setDone(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Shell onClose={() => onDone(rating)}>
        <div className="text-center space-y-3 py-4">
          <div className="mx-auto w-16 h-16 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center">
            <Check size={34} />
          </div>
          <h3 className="text-xl font-extrabold text-ink">{t('custReview.sent')}</h3>
          <p className="text-sm text-muted">{t('custReview.sentBody')}</p>
          <Stars value={rating} size={22} />
          <button
            type="button"
            onClick={() => onDone(rating)}
            className="w-full mt-2 py-3 rounded-2xl bg-teal-600 text-white font-extrabold"
          >
            {t('common.close', 'Bağla')}
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell onClose={onClose}>
      <div className="space-y-4">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-extrabold">
          <UserRound size={12} /> {t('custReview.badge')}
        </span>
        <div>
          <h3 className="text-xl font-extrabold text-ink pr-6">
            {customerName ? t('custReview.title', { name: customerName }) : t('custReview.titleGeneric')}
          </h3>
          {jobTitle && <p className="text-sm text-muted font-semibold mt-0.5">{jobTitle}</p>}
          <p className="text-xs text-muted mt-2 leading-relaxed">{t('custReview.privacy')}</p>
        </div>
        <div className="flex justify-center gap-1">
          {[1, 2, 3, 4, 5].map((i) => (
            <button key={i} type="button" onClick={() => pick(i)} aria-label={`${i}/5`} className="p-0.5">
              <Star
                size={38}
                className={i <= rating ? 'fill-amber-400 text-amber-400' : 'text-border'}
              />
            </button>
          ))}
        </div>
        <p className="text-center text-sm font-bold text-ink-soft">
          {rating === 0 ? t('custReview.tapStars') : t(`custReview.rate${rating}`)}
        </p>
        {rating > 0 && (
          <>
            <p className="text-sm font-bold text-ink-soft">
              {rating >= 4 ? t('custReview.whatGood') : t('custReview.whatBad')}
            </p>
            <div className="flex flex-wrap gap-2">
              {keys.map((k) => {
                const on = tags.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setTags((s) => (on ? s.filter((x) => x !== k) : [...s, k]));
                      setError(null);
                    }}
                    className={`px-3 py-1.5 rounded-full text-sm font-bold ${
                      on ? 'bg-teal-600 text-white' : 'bg-surface-bg text-ink-soft'
                    }`}
                  >
                    {t(`custReview.tag.${k}`)}
                  </button>
                );
              })}
            </div>
            <textarea
              value={text}
              maxLength={500}
              rows={3}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
              placeholder={rating <= 2 ? t('custReview.commentHintLow') : t('custReview.commentHint')}
              className="w-full rounded-2xl bg-surface-bg p-3 text-sm outline-none focus:ring-2 focus:ring-teal-500"
            />
          </>
        )}
        {error && <p className="text-sm font-semibold text-red-600 bg-red-50 rounded-xl p-3">{error}</p>}
        <button
          type="button"
          disabled={rating === 0 || busy}
          onClick={() => void send()}
          className="w-full py-3 rounded-2xl bg-teal-600 text-white font-extrabold disabled:opacity-40 inline-flex items-center justify-center gap-2"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {t('custReview.submit')}
        </button>
      </div>
    </Shell>
  );
}

/** Usta üçün: müştərinin reytinqi, paylanma, digər ustaların son şərhləri. */
export function CustomerRatingModal({
  customerId,
  customerName,
  onClose,
}: {
  customerId: string;
  customerName?: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [s, setS] = useState<CustomerRatingSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    customerRatingSummary(customerId).then(setS, (e) => setError(errMsg(e)));
  }, [customerId]);

  return (
    <Shell onClose={onClose}>
      <h3 className="text-xl font-extrabold text-ink pr-6">{customerName || t('custReview.customerRating')}</h3>
      <p className="text-sm text-muted">{t('custReview.fromProviders')}</p>
      {error ? (
        <p className="mt-4 text-sm text-red-600">{error}</p>
      ) : !s ? (
        <div className="py-10 flex justify-center">
          <Loader2 className="animate-spin text-teal-600" />
        </div>
      ) : (
        <>
          <div className="mt-4 flex items-center gap-5">
            <div className="text-center">
              <div className="text-4xl font-black text-ink">{Number(s.rating).toFixed(1)}</div>
              <Stars value={Number(s.rating)} />
              <div className="text-xs text-muted mt-1">{t('custReview.reviewsCount', { count: s.reviews })}</div>
            </div>
            <div className="flex-1 space-y-1">
              {(['5', '4', '3', '2', '1'] as const).map((k) => (
                <div key={k} className="flex items-center gap-2 text-xs text-muted">
                  <span className="w-3 font-bold">{k}</span>
                  <div className="flex-1 h-2 rounded bg-surface-bg overflow-hidden">
                    <div
                      className="h-full bg-teal-500"
                      style={{ width: `${s.reviews ? (s.distribution[k] / s.reviews) * 100 : 0}%` }}
                    />
                  </div>
                  <span className="w-5 text-right">{s.distribution[k]}</span>
                </div>
              ))}
            </div>
          </div>
          {s.recent.length > 0 && (
            <div className="mt-5 space-y-2">
              <p className="font-extrabold text-ink">{t('custReview.recent')}</p>
              {s.recent.map((r, i) => (
                <div key={i} className="rounded-2xl bg-surface-bg p-3">
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <Stars value={r.rating} size={13} />
                    <span className="truncate">
                      {[r.category, new Date(r.created_at).toLocaleDateString('ru-RU')].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  {r.comment && <p className="text-sm text-ink-soft mt-1 whitespace-pre-line">{r.comment}</p>}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Shell>
  );
}
