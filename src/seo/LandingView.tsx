import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AirVent,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Disc3,
  Droplets,
  Flame,
  KeyRound,
  PaintRoller,
  Refrigerator,
  ShieldCheck,
  Smartphone,
  Sofa,
  Sparkles,
  Truck,
  Wallet,
  WashingMachine,
  Waves,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { PageContainer } from '../components/ui/Layout';
import {
  SEO_SERVICES,
  SEO_STEPS,
  orderLink,
  serviceUrl,
  type SeoFaq,
  type SeoHub,
  type SeoService,
} from './landings';

/**
 * SEO səhifələrinin görünüşü — YALNIZ props-dan render olunur (data
 * yükləmir). Eyni komponent build zamanı hazır HTML-ə çevrilir
 * (src/seo/prerender.tsx), ona görə Google-un JavaScript-siz gördüyü mətn
 * istifadəçinin gördüyü ilə eynidir. Canlı hissələr (onlayn ustalar,
 * elanlar) `live` ilə səhifədən ötürülür.
 */

const ICONS: Record<string, LucideIcon> = {
  santexnik: Droplets,
  elektrik: Zap,
  cilingir: KeyRound,
  'kanalizasiya-ustasi': Waves,
  'kondisioner-ustasi': AirVent,
  'kombi-ustasi': Flame,
  'soyuducu-ustasi': Refrigerator,
  'paltaryuyan-ustasi': WashingMachine,
  evakuator: Truck,
  'seyyar-teker-temiri': Disc3,
  'mebel-ustasi': Sofa,
  'ev-temiri': PaintRoller,
  'temizlik-xidmeti': Sparkles,
};

const lower = (s: string) => s.toLocaleLowerCase('az');

function Breadcrumb({ items }: { items: { to?: string; label: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="text-xs text-muted mb-3 flex flex-wrap items-center gap-1.5">
      {items.map((it, i) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          {i > 0 && <span aria-hidden>/</span>}
          {it.to ? (
            <Link to={it.to} className="hover:text-brand-600">
              {it.label}
            </Link>
          ) : (
            <span className="text-ink-soft font-semibold">{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function Hero({
  badge,
  badgeIcon: BadgeIcon,
  h1,
  lead,
  orderTo,
}: {
  badge: string;
  badgeIcon: LucideIcon;
  h1: string;
  lead: string;
  orderTo: string;
}) {
  return (
    <div className="rounded-3xl bg-gradient-to-br from-brand-600 via-brand-600 to-accent-500 text-white p-6 sm:p-10 mb-8">
      <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 text-xs font-bold border border-white/20 mb-4">
        <BadgeIcon size={14} /> {badge}
      </span>
      <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight max-w-3xl">{h1}</h1>
      <p className="mt-3 text-white/90 max-w-2xl leading-relaxed text-sm sm:text-base">{lead}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link
          to={orderTo}
          className="inline-flex items-center gap-2 h-12 px-7 rounded-xl bg-white text-brand-700 font-bold hover:bg-brand-50 transition-colors shadow-card"
        >
          Sorğu yarat <ArrowRight size={18} />
        </Link>
        <Link
          to="/download"
          className="inline-flex items-center gap-2 h-12 px-6 rounded-xl border border-white/40 text-white font-bold hover:bg-white/10 transition-colors"
        >
          <Smartphone size={18} /> Tətbiqi yüklə
        </Link>
      </div>
      <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-white/90">
        <li className="inline-flex items-center gap-1.5">
          <Clock size={15} /> Sorğu 24/7 qəbul olunur
        </li>
        <li className="inline-flex items-center gap-1.5">
          <ShieldCheck size={15} /> Yoxlanılmış ustalar
        </li>
        <li className="inline-flex items-center gap-1.5">
          <Wallet size={15} /> Kartla ödəniş iş bitənə qədər qorunur
        </li>
      </ul>
    </div>
  );
}

function Steps() {
  return (
    <section className="mb-10">
      <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">Necə işləyir</h2>
      <ol className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {SEO_STEPS.map((st, i) => (
          <li key={st.t} className="bg-white rounded-2xl border border-border p-5">
            <span className="w-9 h-9 rounded-xl bg-brand-50 text-brand-700 font-extrabold flex items-center justify-center mb-3">
              {i + 1}
            </span>
            <h3 className="font-extrabold text-ink">{st.t}</h3>
            <p className="mt-1.5 text-sm text-ink-soft leading-relaxed">{st.d}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Faq({ title, items }: { title: string; items: SeoFaq[] }) {
  return (
    <section className="max-w-3xl mb-10">
      <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">{title}</h2>
      <div className="space-y-3">
        {items.map((f) => (
          <div key={f.q} className="bg-white rounded-2xl border border-border p-4">
            <h3 className="font-bold text-ink flex items-start gap-2">
              <CheckCircle2 size={18} className="text-brand-600 shrink-0 mt-0.5" />
              {f.q}
            </h3>
            <p className="mt-1.5 text-sm text-ink-soft leading-relaxed pl-7">{f.a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function ServiceCards({ items, prefix }: { items: SeoService[]; prefix: string }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {items.map((s) => {
        const Icon = ICONS[s.slug] ?? Wrench;
        return (
          <Link
            key={s.slug}
            to={serviceUrl(s)}
            className="group bg-white rounded-2xl border border-border p-4 hover:border-brand-300 hover:shadow-card transition-all flex items-start gap-3"
          >
            <span className="w-11 h-11 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center shrink-0">
              <Icon size={20} />
            </span>
            <span className="min-w-0">
              <span className="block font-extrabold text-ink leading-tight group-hover:text-brand-700">
                {prefix ? `${prefix}${lower(s.name)}` : s.name}
              </span>
              <span className="block mt-1 text-xs text-muted leading-snug line-clamp-2">{s.jobs[0]}</span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function BottomCta({ to }: { to: string }) {
  return (
    <section className="rounded-3xl bg-surface-alt border border-border p-6 sm:p-8 text-center mb-10">
      <Sparkles size={28} className="text-brand-600 mx-auto mb-3" />
      <h2 className="text-xl sm:text-2xl font-extrabold text-ink mb-2">Ustanı indi tap</h2>
      <p className="text-ink-soft max-w-xl mx-auto mb-5">
        Sorğu yaratmaq pulsuzdur. Ustalardan təklif al, qiymətləri müqayisə et və ən uyğununu seç.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link
          to={to}
          className="inline-flex items-center gap-2 h-12 px-8 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold transition-colors shadow-brand-soft"
        >
          Sorğu yarat <ArrowRight size={18} />
        </Link>
        <Link
          to="/download"
          className="inline-flex items-center gap-2 h-12 px-6 rounded-xl border border-border bg-white text-ink font-bold hover:border-brand-300 transition-colors"
        >
          <Smartphone size={18} /> Tətbiqi yüklə
        </Link>
      </div>
    </section>
  );
}

export function ServiceLandingView({ s, live }: { s: SeoService; live?: ReactNode }) {
  const order = orderLink(s);
  const others = SEO_SERVICES.filter((x) => x.slug !== s.slug);
  return (
    <PageContainer size="xl">
      <Breadcrumb
        items={[
          { to: '/', label: 'Ana səhifə' },
          { to: '/usta-xidmeti', label: 'Usta xidməti' },
          { label: s.name },
        ]}
      />
      <Hero
        badge={s.urgent ? 'Təcili lazımdır? Sorğu 24/7' : 'Onlayn sifariş'}
        badgeIcon={s.urgent ? Clock : Wrench}
        h1={s.h1}
        lead={s.lead}
        orderTo={order}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-10">
        <section className={s.tip ? 'lg:col-span-2' : 'lg:col-span-3'}>
          <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">
            {s.name} — hansı işlər görülür
          </h2>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {s.jobs.map((j) => (
              <li key={j} className="flex items-start gap-2.5 bg-white rounded-xl border border-border p-3 text-sm text-ink">
                <CheckCircle2 size={18} className="text-success shrink-0 mt-0.5" />
                {j}
              </li>
            ))}
          </ul>
        </section>
        {s.tip && (
          <aside className="rounded-2xl bg-amber-50 border border-amber-200 p-5 h-fit">
            <h2 className="font-extrabold text-amber-900 flex items-center gap-2 mb-2">
              <AlertTriangle size={18} /> Usta gələnə qədər
            </h2>
            <p className="text-sm text-amber-900/90 leading-relaxed">{s.tip}</p>
          </aside>
        )}
      </div>

      {live}

      <Steps />

      <section className="max-w-3xl mb-10">
        <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-3">
          Ellit.az ilə {lower(s.name)} sifarişi
        </h2>
        {s.text.map((p) => (
          <p key={p.slice(0, 32)} className="text-ink-soft leading-relaxed mb-3">
            {p}
          </p>
        ))}
      </section>

      <Faq title={`${s.name} — tez-tez verilən suallar`} items={s.faq} />

      <section className="mb-10">
        <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">Digər usta xidmətləri</h2>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/24-saat-usta"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-brand-600 text-white text-sm font-bold hover:bg-brand-700 transition-colors"
          >
            <Clock size={14} /> 24 saat usta
          </Link>
          {others.map((x) => (
            <Link
              key={x.slug}
              to={serviceUrl(x)}
              className="px-3.5 py-2 rounded-full bg-white border border-border text-sm font-semibold text-ink hover:border-brand-300 hover:text-brand-700 transition-colors"
            >
              {x.name}
            </Link>
          ))}
        </div>
      </section>

      <BottomCta to={order} />
    </PageContainer>
  );
}

export function HubLandingView({ hub, live }: { hub: SeoHub; live?: ReactNode }) {
  const items = hub.only === 'urgent' ? SEO_SERVICES.filter((s) => s.urgent) : SEO_SERVICES;
  const rest = hub.only === 'urgent' ? SEO_SERVICES.filter((s) => !s.urgent) : [];
  return (
    <PageContainer size="xl">
      <Breadcrumb items={[{ to: '/', label: 'Ana səhifə' }, { label: hub.breadcrumb }]} />
      <Hero
        badge={hub.badge}
        badgeIcon={hub.only === 'urgent' ? Clock : Wrench}
        h1={hub.h1}
        lead={hub.lead}
        orderTo="/services"
      />

      <section className="mb-10">
        <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">{hub.linksTitle}</h2>
        <ServiceCards items={items} prefix={hub.linkPrefix} />
        {rest.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {rest.map((x) => (
              <Link
                key={x.slug}
                to={serviceUrl(x)}
                className="px-3.5 py-2 rounded-full bg-white border border-border text-sm font-semibold text-ink hover:border-brand-300 hover:text-brand-700 transition-colors"
              >
                {x.name}
              </Link>
            ))}
            <Link
              to="/usta-xidmeti"
              className="px-3.5 py-2 rounded-full bg-white border border-border text-sm font-semibold text-brand-700 hover:border-brand-300 transition-colors"
            >
              Bütün usta xidmətləri →
            </Link>
          </div>
        )}
      </section>

      <Steps />

      {hub.sections.map((sec) => (
        <section key={sec.h2} className="max-w-3xl mb-10">
          <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-3">{sec.h2}</h2>
          {sec.p.map((p) => (
            <p key={p.slice(0, 32)} className="text-ink-soft leading-relaxed mb-3">
              {p}
            </p>
          ))}
        </section>
      ))}

      {live}

      <Faq title="Tez-tez verilən suallar" items={hub.faq} />

      <BottomCta to="/services" />
    </PageContainer>
  );
}
