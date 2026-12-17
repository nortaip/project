#!/usr/bin/env node
/**
 * SEO səhifələrini hazır HTML kimi yazır (build-in son addımı):
 *
 *   vite build                                   → dist/ (adi sayt)
 *   vite build --ssr src/seo/prerender.tsx …     → dist-ssr/prerender.js
 *   node scripts/prerender-seo.mjs               → dist/24-saat-usta.html,
 *                                                  dist/xidmet/santexnik.html …
 *                                                  dist/sitemap-landings.xml
 *
 * Caddy `try_files {path} {path}.html /index.html` ilə /xidmet/santexnik
 * ünvanına dist/xidmet/santexnik.html verilir: botlar başlığı, təsviri,
 * canonical-ı, JSON-LD-ni və bütün mətni JavaScript-siz görür. Brauzerdə
 * React açılır və eyni səhifəni (eyni komponentlə) göstərir.
 *
 * Səhv olsa build DAYANIR (yarımçıq/boş SEO səhifəsi yayımlanmasın).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const SSR = path.join(ROOT, 'dist-ssr', 'prerender.js');
const SITE_URL = 'https://ellit.az';

const escAttr = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escXml = escAttr;

function fail(msg) {
  console.error(`[prerender-seo] XƏTA: ${msg}`);
  process.exit(1);
}

const { renderSeoPages } = await import(pathToFileURL(SSR).href);
const template = await fs.readFile(path.join(DIST, 'index.html'), 'utf8');

const ROOT_DIV = '<div id="root"></div>';
if (!template.includes(ROOT_DIV)) fail('dist/index.html-də <div id="root"></div> tapılmadı');
if (!/<title>[\s\S]*?<\/title>/.test(template)) fail('dist/index.html-də <title> tapılmadı');

// Ümumi (ana səhifə) SEO teqlərini çıxar — hər səhifə özününkünü alır.
// data-rh="true" teqləri brauzerdə react-helmet-async əvəz edir.
// <noscript> "JavaScript tələb olunur" bloku da çıxarılır: bu səhifələr
// JavaScript-siz də tam görünür (həm də səhifədə ikinci <h1> olmasın).
const base = template
  .replace(/<meta\b[^>]*\bdata-rh="true"[^>]*>\s*/g, '')
  .replace(/<title>[\s\S]*?<\/title>\s*/, '')
  .replace(/<noscript>[\s\S]*?<\/noscript>\s*/g, '');

function headFor(p) {
  const m = (attr, key, content) =>
    `    <meta ${attr}="${key}" content="${escAttr(content)}" data-rh="true" />`;
  return [
    `    <title>${escText(p.fullTitle)}</title>`,
    m('name', 'description', p.description),
    `    <link rel="canonical" href="${escAttr(p.canonical)}" data-rh="true" />`,
    m('property', 'og:title', p.fullTitle),
    m('property', 'og:description', p.description),
    m('property', 'og:url', p.canonical),
    m('property', 'og:type', 'website'),
    m('property', 'og:image', `${SITE_URL}/og-default.png`),
    m('property', 'og:image:width', '1200'),
    m('property', 'og:image:height', '630'),
    m('property', 'og:site_name', 'Ellit.az'),
    m('property', 'og:locale', 'az_AZ'),
    m('name', 'twitter:card', 'summary_large_image'),
    m('name', 'twitter:title', p.fullTitle),
    m('name', 'twitter:description', p.description),
    m('name', 'twitter:image', `${SITE_URL}/og-default.png`),
    ...p.jsonLdText.map(
      (j) => `    <script type="application/ld+json" data-rh="true">${j}</script>`,
    ),
  ].join('\n');
}

const pages = renderSeoPages();
if (!Array.isArray(pages) || pages.length === 0) fail('heç bir SEO səhifəsi render olunmadı');

const seen = new Set();
for (const p of pages) {
  if (!/^\/[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(p.path)) fail(`yanlış ünvan: ${p.path}`);
  if (seen.has(p.path)) fail(`təkrar ünvan: ${p.path}`);
  seen.add(p.path);
  if (!p.body || (p.body.match(/<h1[\s>]/g) ?? []).length !== 1) fail(`${p.path}: məzmunda tam bir <h1> olmalıdır`);

  const html = base
    .replace('</head>', `${headFor(p)}\n  </head>`)
    .replace(ROOT_DIV, `<div id="root">${p.body}</div>`);

  const out = path.join(DIST, `${p.path.slice(1)}.html`);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, html, 'utf8');
}

// Sitemap — SEO səhifələri (robots.txt və sitemap-index.xml buna istinad edir)
const today = new Date().toISOString().slice(0, 10);
const urls = pages
  .map((p) => {
    const hub = p.path.split('/').length === 2;
    return `  <url>
    <loc>${escXml(p.canonical)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${hub ? '0.95' : '0.9'}</priority>
  </url>`;
  })
  .join('\n');
await fs.writeFile(
  path.join(DIST, 'sitemap-landings.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`,
  'utf8',
);

console.log(`[prerender-seo] ${pages.length} SEO səhifəsi yazıldı: ${pages.map((p) => p.path).join(', ')}`);
