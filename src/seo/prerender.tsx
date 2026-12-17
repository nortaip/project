import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Link } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { BrandIcon, BrandWordmark } from '../components/BrandLogo';
import { pageTitle, safeJsonLd } from '../components/SEO';
import { HubLandingView, ServiceLandingView } from './LandingView';
import {
  SEO_HUBS,
  SEO_SERVICES,
  hubSeoMeta,
  serviceSeoMeta,
  type SeoMeta,
} from './landings';

/**
 * Build zamanı (Node, `vite build --ssr`) SEO səhifələrini hazır HTML-ə
 * çevirir — scripts/prerender-seo.mjs bunu dist/<ünvan>.html kimi yazır.
 * Google və digər botlar mətni JavaScript gözləmədən görür; brauzerdə React
 * açılanda eyni komponent (LandingView) eyni məzmunu göstərir.
 *
 * Burada brauzer API-si (window, localStorage, supabase) istifadə OLUNMUR.
 */

/** Sadə başlıq — React Navbar açılana qədər eyni hündürlükdə yer tutur */
function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-50 bg-white shadow-sm border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link to="/" className="flex items-center gap-2 shrink-0">
              <BrandIcon size={38} className="drop-shadow-[0_4px_10px_rgba(37,99,235,0.25)]" />
              <BrandWordmark className="text-lg sm:text-xl" />
            </Link>
            <Link
              to="/services"
              className="h-9 px-4 inline-flex items-center rounded-xl bg-brand-gradient text-white text-sm font-bold shadow-brand-soft"
            >
              Xidmət al
            </Link>
          </div>
        </div>
      </header>
      <main className="flex-grow">{children}</main>
    </div>
  );
}

export interface PrerenderedPage extends SeoMeta {
  /** <title> mətni — <SEO> komponenti ilə eyni ("… — Ellit.az") */
  fullTitle: string;
  /** JSON-LD — <script> daxilinə təhlükəsiz (escape olunmuş) */
  jsonLdText: string[];
  body: string;
}

function withHead(meta: SeoMeta, body: string): PrerenderedPage {
  return {
    ...meta,
    fullTitle: pageTitle(meta.title),
    jsonLdText: meta.jsonLd.map((d) => safeJsonLd(d)),
    body,
  };
}

function render(path: string, node: ReactNode): string {
  return renderToStaticMarkup(
    <StaticRouter location={path}>
      <Shell>{node}</Shell>
    </StaticRouter>,
  );
}

export function renderSeoPages(): PrerenderedPage[] {
  const hubs = SEO_HUBS.map((h) => {
    const meta = hubSeoMeta(h);
    return withHead(meta, render(meta.path, <HubLandingView hub={h} />));
  });
  const services = SEO_SERVICES.map((s) => {
    const meta = serviceSeoMeta(s);
    return withHead(meta, render(meta.path, <ServiceLandingView s={s} />));
  });
  return [...hubs, ...services];
}
