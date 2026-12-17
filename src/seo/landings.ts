import data from './landings.json';
import { breadcrumbJsonLd, faqPageJsonLd } from '../components/SEO';

/**
 * SEO səhifələri ("24 saat usta", "santexnik", "çilingir"…) — mətn
 * landings.json-dadır. Bu modul həm React səhifələrində, həm də build zamanı
 * hazır HTML yaradan prerender-də (src/seo/prerender.tsx) istifadə olunur.
 */

export const SITE_URL = 'https://ellit.az';

export interface SeoFaq {
  q: string;
  a: string;
}

export interface SeoService {
  slug: string;
  aliases?: string[];
  name: string;
  urgent: boolean;
  /** /services formunda avtomatik seçiləcək kateqoriya / alt növ (prod adları) */
  category: string;
  sub: string;
  /** services.category köhnə mətn adları — elanları göstərmək üçün */
  legacy?: string[];
  title: string;
  description: string;
  h1: string;
  lead: string;
  jobs: string[];
  text: string[];
  tip?: string;
  faq: SeoFaq[];
}

export interface SeoHub {
  path: string;
  breadcrumb: string;
  badge: string;
  title: string;
  description: string;
  h1: string;
  lead: string;
  linksTitle: string;
  linkPrefix: string;
  only: 'urgent' | 'all';
  sections: { h2: string; p: string[] }[];
  faq: SeoFaq[];
}

export interface SeoStep {
  t: string;
  d: string;
}

export const SEO_SERVICES = data.services as SeoService[];
export const SEO_HUBS = data.hubs as SeoHub[];
export const SEO_STEPS = data.steps as SeoStep[];

export const serviceUrl = (s: SeoService) => `/xidmet/${s.slug}`;

/** slug (və ya köhnə/alternativ slug) → xidmət */
export function findSeoService(slug: string | undefined): SeoService | undefined {
  if (!slug) return undefined;
  const k = slug.toLowerCase();
  return SEO_SERVICES.find((s) => s.slug === k || (s.aliases ?? []).includes(k));
}

export function findSeoHub(path: string): SeoHub | undefined {
  const p = path.replace(/\/+$/, '') || '/';
  return SEO_HUBS.find((h) => h.path === p);
}

/** Sorğu formuna keçid — kateqoriya və alt növ əvvəlcədən seçilir */
export function orderLink(s?: SeoService): string {
  if (!s) return '/services';
  return `/services?category=${encodeURIComponent(s.category)}&sub=${encodeURIComponent(s.sub)}`;
}

export interface SeoMeta {
  path: string;
  title: string;
  description: string;
  canonical: string;
  jsonLd: Record<string, unknown>[];
}

const ORG_REF = { '@id': `${SITE_URL}/#organization` };

function serviceSchema(name: string, description: string, url: string, serviceType: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name,
    serviceType,
    description,
    url,
    provider: { '@type': 'Organization', name: 'Ellit.az', url: `${SITE_URL}/`, ...ORG_REF },
    areaServed: { '@type': 'Country', name: 'Azerbaijan' },
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: url,
      availableLanguage: ['az', 'ru', 'en'],
    },
  };
}

export function serviceSeoMeta(s: SeoService): SeoMeta {
  const canonical = SITE_URL + serviceUrl(s);
  return {
    path: serviceUrl(s),
    title: s.title,
    description: s.description,
    canonical,
    jsonLd: [
      serviceSchema(s.name, s.description, canonical, s.name),
      breadcrumbJsonLd([
        { name: 'Ana səhifə', url: `${SITE_URL}/` },
        { name: 'Usta xidməti', url: `${SITE_URL}/usta-xidmeti` },
        { name: s.name, url: canonical },
      ]),
      faqPageJsonLd(s.faq.map((f) => ({ question: f.q, answer: f.a }))),
    ],
  };
}

export function hubSeoMeta(h: SeoHub): SeoMeta {
  const canonical = SITE_URL + h.path;
  return {
    path: h.path,
    title: h.title,
    description: h.description,
    canonical,
    jsonLd: [
      serviceSchema(h.breadcrumb, h.description, canonical, h.breadcrumb),
      breadcrumbJsonLd([
        { name: 'Ana səhifə', url: `${SITE_URL}/` },
        { name: h.breadcrumb, url: canonical },
      ]),
      faqPageJsonLd(h.faq.map((f) => ({ question: f.q, answer: f.a }))),
    ],
  };
}

/** Bütün SEO səhifələri — sitemap və prerender üçün */
export function allSeoMeta(): SeoMeta[] {
  return [...SEO_HUBS.map(hubSeoMeta), ...SEO_SERVICES.map(serviceSeoMeta)];
}
