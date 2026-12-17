import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  MessageCircle,
  Navigation,
  ShoppingBag,
  Sparkles,
  Timer,
  type LucideIcon,
} from 'lucide-react';
import { SEO } from '../components/SEO';
import qrUrl from '../assets/download-qr.svg';
// Tətbiqin real ekranları (demo verilənlərlə, 390×844 @2x WebP)
import shotHome from '../assets/app-screens/home.webp';
import shotOffers from '../assets/app-screens/offers.webp';
import shotMap from '../assets/app-screens/map.webp';
import shotOrders from '../assets/app-screens/orders.webp';
import shotProvider from '../assets/app-screens/provider.webp';

/* Tətbiqi yükləmə səhifəsi — https://ellit.az/download (/yukle da bura gəlir).
   Telefonda cihaz tanınır və uyğun mağaza düyməsi önə çıxır; kompüterdə QR kod
   göstərilir (src/assets/download-qr.svg → https://ellit.az/download). */

export const APP_STORE_URL = 'https://apps.apple.com/az/app/ellit-az/id6770102709';
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=asifdev.ellit_booking';

type Platform = 'ios' | 'android' | 'desktop';

function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  // iPadOS özünü Mac kimi təqdim edir
  if (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1) return 'ios';
  return 'desktop';
}

function AppleIcon({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M17.564 12.79c-.024-2.41 1.97-3.564 2.06-3.62-1.124-1.643-2.873-1.868-3.494-1.894-1.486-.151-2.903.876-3.658.876-.756 0-1.92-.854-3.157-.83-1.624.024-3.122.943-3.957 2.394-1.687 2.928-.43 7.262 1.21 9.638.804 1.166 1.762 2.474 3.02 2.428 1.214-.05 1.673-.785 3.143-.785 1.469 0 1.881.785 3.157.76 1.305-.024 2.131-1.186 2.927-2.357.92-1.353 1.297-2.66 1.32-2.728-.029-.013-2.534-.973-2.57-3.882zM15.13 5.33c.668-.81 1.12-1.93.996-3.05-.962.04-2.13.642-2.82 1.45-.62.71-1.16 1.85-1.014 2.94 1.073.083 2.17-.546 2.838-1.34z" />
    </svg>
  );
}

function PlayIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden>
      <path fill="#34A853" d="M325.3 234.3 104.6 13.5l257.4 148.2-36.7 72.6z" />
      <path fill="#FBBC04" d="m467.3 271.2-79.3 45.7-43.5-43.5 43.5-43.5 79.3 45.5c8 4.6 8 16.3 0 21z" />
      <path fill="#EA4335" d="M104.6 498.5 325.3 277.7l36.7 72.6-257.4 148.2z" />
      <path fill="#4285F4" d="M104.6 13.5c-3.7 0-7 1.4-9.5 4-2.7 2.6-4.1 6-4.1 9.7v457.6c0 3.7 1.4 7.1 4.1 9.7 2.5 2.6 5.8 4 9.5 4l263.6-242.5L104.6 13.5z" />
    </svg>
  );
}

/** Mağaza düyməsi (App Store / Google Play) */
function StoreButton({
  store,
  highlight,
  size = 'lg',
}: {
  store: 'ios' | 'android';
  highlight?: boolean;
  size?: 'lg' | 'md';
}) {
  const { t } = useTranslation();
  const ios = store === 'ios';
  return (
    <a
      href={ios ? APP_STORE_URL : PLAY_STORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={ios ? 'App Store' : 'Google Play'}
      className={`group inline-flex items-center gap-3 rounded-2xl bg-[#0a0f1e] text-white border transition-all hover:-translate-y-0.5 hover:shadow-xl ${
        size === 'lg' ? 'h-16 px-5 min-w-[200px]' : 'h-14 px-4 min-w-[180px]'
      } ${highlight ? 'border-white ring-4 ring-white/30' : 'border-white/20 hover:border-white/50'}`}
    >
      {ios ? <AppleIcon size={size === 'lg' ? 30 : 26} /> : <PlayIcon size={size === 'lg' ? 28 : 24} />}
      <span className="text-left leading-tight">
        <span className="block text-[11px] text-white/70 font-medium">
          {ios ? t('download.badgeIos') : t('download.badgeAndroid')}
        </span>
        <span className={`block font-bold tracking-tight ${size === 'lg' ? 'text-xl' : 'text-lg'}`}>
          {ios ? 'App Store' : 'Google Play'}
        </span>
      </span>
    </a>
  );
}

function StoreButtons({ platform, size = 'lg' }: { platform: Platform; size?: 'lg' | 'md' }) {
  const { t } = useTranslation();
  const order: ('ios' | 'android')[] = platform === 'android' ? ['android', 'ios'] : ['ios', 'android'];
  return (
    <div>
      <div className="flex flex-wrap gap-3">
        {order.map((s) => (
          <div key={s} className="relative">
            {platform === s && (
              <span className="absolute -top-2.5 left-4 z-10 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[#0a0f1e] shadow">
                {t('download.forYourPhone')}
              </span>
            )}
            <StoreButton store={s} highlight={platform === s} size={size} />
          </div>
        ))}
      </div>
    </div>
  );
}

function QrCard({ dark }: { dark?: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={`flex items-center gap-4 rounded-3xl p-4 ${
        dark ? 'bg-white/10 border border-white/15 text-white' : 'bg-white border border-border text-ink'
      }`}
    >
      <img src={qrUrl} alt="QR: ellit.az/download" width={112} height={112} className="rounded-xl bg-white p-1.5 shrink-0" />
      <div className="min-w-0">
        <p className="font-extrabold">{t('download.scanTitle')}</p>
        <p className={`text-sm mt-1 ${dark ? 'text-white/75' : 'text-muted'}`}>{t('download.scanText')}</p>
      </div>
    </div>
  );
}

/** Telefon çərçivəsində tətbiqin real ekran şəkli */
function PhoneFrame({
  src,
  alt,
  eager,
  className = '',
}: {
  src: string;
  alt: string;
  eager?: boolean;
  className?: string;
}) {
  return (
    <div className={`relative rounded-[44px] border-[9px] border-[#0a0f1e] bg-[#0a0f1e] shadow-2xl overflow-hidden ${className}`}>
      {/* Status sətri (ekran şəkli OS sətri olmadan çəkilib) */}
      <div className="relative flex h-7 items-center justify-between bg-white px-5 text-[11px] font-bold text-[#0a0f1e]">
        <span>9:41</span>
        <span className="absolute left-1/2 top-1.5 h-[18px] w-20 -translate-x-1/2 rounded-full bg-[#0a0f1e]" />
        <span className="flex items-center gap-1" aria-hidden>
          <svg width="16" height="10" viewBox="0 0 16 10" fill="currentColor"><rect x="0" y="6" width="3" height="4" rx="1" /><rect x="4.3" y="4" width="3" height="6" rx="1" /><rect x="8.6" y="2" width="3" height="8" rx="1" /><rect x="12.9" y="0" width="3" height="10" rx="1" /></svg>
          <svg width="22" height="11" viewBox="0 0 22 11" fill="none"><rect x="0.5" y="0.5" width="18" height="10" rx="2.5" stroke="currentColor" opacity=".5" /><rect x="2" y="2" width="14" height="7" rx="1.5" fill="currentColor" /><rect x="19.5" y="3.5" width="1.5" height="4" rx=".75" fill="currentColor" opacity=".5" /></svg>
        </span>
      </div>
      <img
        src={src}
        alt={alt}
        width={780}
        height={1688}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        className="block w-full h-auto bg-white"
      />
    </div>
  );
}

/** Hero: ana ekran + "3 təklif gəldi" bildirişi */
function HeroPhone() {
  const { t } = useTranslation();
  return (
    <div className="relative mx-auto w-[260px] sm:w-[290px]">
      <PhoneFrame src={shotHome} alt={t('download.screens.home')} eager />
      <div className="absolute -left-10 sm:-left-20 bottom-20 w-52 rounded-2xl bg-white p-3 shadow-xl border border-slate-100" aria-hidden>
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <Bell size={16} />
          </span>
          <div className="min-w-0">
            <p className="text-[12px] font-extrabold text-[#0a0f1e]">{t('download.mock.offers')}</p>
            <p className="text-[11px] text-slate-500">{t('download.mock.offersSub')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Download() {
  const { t } = useTranslation();
  const [platform, setPlatform] = useState<Platform>('desktop');
  useEffect(() => setPlatform(detectPlatform()), []);

  const features: [LucideIcon, string, string][] = [
    [Timer, t('download.f1.title'), t('download.f1.body')],
    [Sparkles, t('download.f2.title'), t('download.f2.body')],
    [Navigation, t('download.f3.title'), t('download.f3.body')],
    [CreditCard, t('download.f4.title'), t('download.f4.body')],
    [MessageCircle, t('download.f5.title'), t('download.f5.body')],
    [ShoppingBag, t('download.f6.title'), t('download.f6.body')],
  ];
  const steps = [1, 2, 3].map((i) => [t(`download.s${i}.title`), t(`download.s${i}.body`)] as const);
  const faqs = [1, 2, 3, 4, 5].map((i) => [t(`download.q${i}`), t(`download.a${i}`)] as const);

  return (
    <div className="bg-surface-bg">
      <SEO
        title={t('download.seoTitle')}
        description={t('download.seoDesc')}
        canonical="https://ellit.az/download"
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'MobileApplication',
          name: 'Ellit',
          operatingSystem: 'iOS 15+, Android',
          applicationCategory: 'LifestyleApplication',
          url: 'https://ellit.az/download',
          installUrl: [APP_STORE_URL, PLAY_STORE_URL],
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'AZN' },
          publisher: { '@type': 'Organization', name: 'Ellit.az', url: 'https://ellit.az' },
        }}
      />

      {/* ── Hero ── */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0b1b4d] via-brand-700 to-brand-500 text-white">
        <div className="pointer-events-none absolute -top-32 -right-24 h-96 w-96 rounded-full bg-accent-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-6 py-14 sm:py-20 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 border border-white/20 px-3 py-1 text-xs font-bold">
              <CheckCircle2 size={14} /> {t('download.badge')}
            </span>
            <h1 className="mt-4 text-4xl sm:text-5xl font-extrabold leading-[1.08] tracking-tight">
              {t('download.title')}
            </h1>
            <p className="mt-4 max-w-xl text-lg text-white/85">{t('download.subtitle')}</p>
            <div className="mt-8">
              <StoreButtons platform={platform} />
            </div>
            <p className="mt-3 text-sm text-white/70">{t('download.requirements')}</p>
            {platform === 'desktop' && (
              <div className="mt-8 max-w-md">
                <QrCard dark />
              </div>
            )}
          </div>
          <div className="py-4">
            <HeroPhone />
          </div>
        </div>
      </section>

      {/* ── İmkanlar ── */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-20">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-3xl sm:text-4xl font-extrabold text-ink tracking-tight">{t('download.featuresTitle')}</h2>
          <p className="mt-3 text-muted">{t('download.featuresSubtitle')}</p>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(([Icon, title, body]) => (
            <div key={title} className="rounded-3xl bg-white border border-border p-6 hover:shadow-brand-soft transition-shadow">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
                <Icon size={22} />
              </span>
              <h3 className="mt-4 text-lg font-extrabold text-ink">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Tətbiqdən görüntülər (real ekranlar) ── */}
      <section className="bg-gradient-to-b from-surface-bg to-white pb-16 sm:pb-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-extrabold text-ink tracking-tight">{t('download.screensTitle')}</h2>
            <p className="mt-3 text-muted">{t('download.screensSubtitle')}</p>
          </div>
          <div className="mt-10 -mx-4 px-4 flex gap-6 overflow-x-auto snap-x snap-mandatory pb-4 md:mx-0 md:px-0 md:grid md:grid-cols-3 md:gap-8 md:overflow-visible">
            {(
              [
                [shotOrders, 'orders'],
                [shotOffers, 'offers'],
                [shotMap, 'map'],
              ] as const
            ).map(([src, key]) => (
              <figure key={key} className="snap-center shrink-0 w-[240px] md:w-auto">
                <PhoneFrame src={src} alt={t(`download.screens.${key}`)} className="mx-auto md:max-w-[270px]" />
                <figcaption className="mt-5 text-center">
                  <p className="font-extrabold text-ink">{t(`download.screens.${key}`)}</p>
                  <p className="mt-1 text-sm text-muted">{t(`download.screens.${key}Body`)}</p>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* ── Addımlar ── */}
      <section className="bg-white border-y border-border">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-20">
          <h2 className="text-center text-3xl sm:text-4xl font-extrabold text-ink tracking-tight">{t('download.stepsTitle')}</h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {steps.map(([title, body], i) => (
              <li key={title} className="relative rounded-3xl bg-surface-bg p-6">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-600 text-lg font-extrabold text-white shadow-brand-soft">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-lg font-extrabold text-ink">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Ustalar üçün ── */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-20">
        <div className="grid items-center gap-10 rounded-[32px] bg-gradient-to-br from-emerald-50 to-cyan-50 border border-emerald-100 p-6 sm:p-10 lg:grid-cols-2">
          <div>
            <span className="inline-flex rounded-full bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white">
              {t('download.proBadge')}
            </span>
            <h2 className="mt-3 text-3xl font-extrabold text-ink tracking-tight">{t('download.proTitle')}</h2>
            <p className="mt-3 text-ink-soft">{t('download.proText')}</p>
            <ul className="mt-5 space-y-2.5">
              {[1, 2, 3, 4].map((i) => (
                <li key={i} className="flex items-start gap-2.5 text-ink-soft">
                  <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-emerald-600" />
                  <span>{t(`download.p${i}`)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="mx-auto w-[250px] sm:w-[270px]">
            <PhoneFrame src={shotProvider} alt={t('download.screens.provider')} />
          </div>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section className="mx-auto max-w-3xl px-4 sm:px-6 pb-16 sm:pb-20">
        <h2 className="text-center text-3xl font-extrabold text-ink tracking-tight">{t('download.faqTitle')}</h2>
        <div className="mt-8 space-y-3">
          {faqs.map(([q, a], i) => (
            <details key={q} className="group rounded-2xl bg-white border border-border p-5 open:shadow-sm" open={i === 0}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-extrabold text-ink">
                {q}
                <ChevronDown size={18} className="shrink-0 text-muted transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                {a}
                {i === 4 && (
                  <>
                    {' '}
                    <a href="/privacy" className="font-bold text-brand-600 hover:underline">
                      {t('footer.privacy')}
                    </a>
                  </>
                )}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* ── Son çağırış ── */}
      <section className="px-4 sm:px-6 pb-16 sm:pb-24">
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[32px] bg-gradient-to-br from-[#0b1b4d] via-brand-700 to-brand-500 p-8 sm:p-12 text-white">
          <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-accent-500/30 blur-3xl" />
          <div className="relative grid items-center gap-8 lg:grid-cols-[1fr_auto]">
            <div>
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">{t('download.ctaTitle')}</h2>
              <p className="mt-3 max-w-xl text-white/85">{t('download.ctaText')}</p>
              <div className="mt-6">
                <StoreButtons platform={platform} size="md" />
              </div>
              <p className="mt-4 text-sm text-white/75">
                {t('download.orWeb')}{' '}
                <Link to="/services" className="font-bold text-white underline underline-offset-2">
                  {t('download.orWebLink')}
                </Link>
              </p>
            </div>
            {platform === 'desktop' && (
              <div className="hidden lg:block w-[340px]">
                <QrCard dark />
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
