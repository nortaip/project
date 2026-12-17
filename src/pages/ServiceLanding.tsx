import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, ShieldCheck, Star } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { SEO } from '../components/SEO';
import { ServiceLandingView, HubLandingView } from '../seo/LandingView';
import {
  hubSeoMeta,
  serviceSeoMeta,
  type SeoHub,
  type SeoService,
} from '../seo/landings';

/**
 * SEO xidmət səhifəsi (/xidmet/santexnik, /xidmet/cilingir…) və ümumi SEO
 * səhifələri (/24-saat-usta, /usta-xidmeti). Mətn və başlıqlar
 * landings.json-dan — build zamanı yaradılan hazır HTML ilə eynidir;
 * yalnız canlı bloklar (onlayn ustalar, elanlar) brauzerdə yüklənir.
 */

interface ProviderCard {
  id: string;
  name: string | null;
  avatar_url: string | null;
  rating: number | null;
  is_verified?: boolean | null;
}

interface ListingRow {
  id: string;
  provider_id: string | null;
  title: string;
  price: number | null;
  location: string | null;
  images: string[] | null;
}

/**
 * Elan kartı — ayrıca elan səhifəsi YOXDUR: klik elanı yerləşdirən ustanın
 * profilini açır (sahibi bilinməsə — sadə kart).
 */
export function ListingLink({
  providerId,
  className,
  children,
}: {
  providerId: string | null;
  className: string;
  children: ReactNode;
}) {
  if (!providerId) return <div className={className}>{children}</div>;
  return (
    <Link to={`/provider/${providerId}`} className={className}>
      {children}
    </Link>
  );
}

function ProvidersGrid({ title, items }: { title: string; items: ProviderCard[] }) {
  return (
    <section className="mb-10">
      <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">{title}</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {items.map((p) => (
          <Link
            key={p.id}
            to={`/provider/${p.id}`}
            className="bg-white rounded-2xl border border-border p-4 hover:border-brand-300 transition-colors flex items-center gap-3"
          >
            {p.avatar_url ? (
              <img src={p.avatar_url} alt={p.name ?? 'Usta'} loading="lazy" className="w-14 h-14 rounded-2xl object-cover" />
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-brand-500 to-accent-500 text-white flex items-center justify-center font-extrabold text-lg shrink-0">
                {(p.name ?? '?')[0]?.toUpperCase()}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="font-extrabold text-ink truncate">{p.name ?? '—'}</h3>
                {p.is_verified && <ShieldCheck size={15} className="text-success shrink-0" />}
              </div>
              {Number(p.rating ?? 0) > 0 && (
                <div className="flex items-center gap-1 text-xs text-muted mt-0.5">
                  <Star size={12} className="text-warning fill-warning" />
                  {Number(p.rating ?? 0).toFixed(1)}
                </div>
              )}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

function ListingsGrid({ title, items }: { title: string; items: ListingRow[] }) {
  return (
    <section className="mb-10">
      <h2 className="text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-4">{title}</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((s) => (
          <ListingLink
            key={s.id}
            providerId={s.provider_id}
            className="block bg-white rounded-2xl border border-border overflow-hidden hover:border-brand-300 transition-colors"
          >
            <div
              className="w-full h-32 bg-cover bg-center bg-surface-alt"
              style={{
                backgroundImage: s.images?.[0] ? `url(${s.images[0]})` : 'linear-gradient(135deg, #EFF4FF, #ECFEFF)',
              }}
            />
            <div className="p-4">
              <h3 className="font-extrabold text-ink line-clamp-2 leading-tight">{s.title}</h3>
              <div className="mt-2 flex items-center justify-between text-sm">
                {s.location && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted truncate">
                    <MapPin size={12} /> {s.location}
                  </span>
                )}
                {Number(s.price ?? 0) > 0 && (
                  <span className="font-extrabold text-ink">{Number(s.price).toFixed(0)} ₼</span>
                )}
              </div>
            </div>
          </ListingLink>
        ))}
      </div>
    </section>
  );
}

export function ServiceLanding({ s }: { s: SeoService }) {
  const [online, setOnline] = useState<ProviderCard[]>([]);
  const [listings, setListings] = useState<ListingRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    setOnline([]);
    setListings([]);
    void (async () => {
      // Hazırda onlayn olan və bu alt növü görən ustalar (mobil tətbiqdəki
      // "aktiv ustalar" ilə eyni qayda — category_active_providers)
      const { data: cat } = await supabase
        .from('service_categories')
        .select('id')
        .eq('label', s.category)
        .maybeSingle();
      const catId = (cat as { id: string } | null)?.id;
      const [subRes, listRes] = await Promise.all([
        catId
          ? supabase
              .from('service_subcategories')
              .select('id')
              .eq('category_id', catId)
              .eq('label', s.sub)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        (s.legacy ?? []).length
          ? supabase
              .from('services')
              .select('id,provider_id,title,price,location,images')
              .in('category', s.legacy ?? [])
              .limit(12)
          : Promise.resolve({ data: [] }),
      ]);
      if (cancelled) return;
      setListings((listRes.data as ListingRow[]) ?? []);
      if (!catId) return;
      const subId = (subRes.data as { id: string } | null)?.id;
      const { data: act } = await supabase.rpc('category_active_providers', {
        p_category_id: catId,
        p_limit: 60,
      });
      if (cancelled) return;
      const rows = ((act as (ProviderCard & { subcategory_ids?: string[] })[]) ?? []).filter(
        (r) => !subId || (r.subcategory_ids ?? []).includes(subId),
      );
      setOnline(rows.slice(0, 8));
    })();
    return () => {
      cancelled = true;
    };
  }, [s]);

  const meta = serviceSeoMeta(s);
  return (
    <>
      <SEO title={meta.title} description={meta.description} canonical={meta.canonical} jsonLd={meta.jsonLd} />
      <ServiceLandingView
        s={s}
        live={
          <>
            {online.length > 0 && (
              <ProvidersGrid title={`Hazırda onlayn: ${s.name.toLocaleLowerCase('az')} (${online.length})`} items={online} />
            )}
            {listings.length > 0 && <ListingsGrid title={`${s.name} elanları`} items={listings} />}
          </>
        }
      />
    </>
  );
}

export function HubLanding({ hub }: { hub: SeoHub }) {
  const [top, setTop] = useState<ProviderCard[]>([]);

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from('profiles')
      .select('id,name,avatar_url,rating,is_verified')
      .eq('role', 'provider')
      .eq('is_verified', true)
      .order('rating', { ascending: false, nullsFirst: false })
      .limit(8)
      .then(({ data }) => {
        if (!cancelled) setTop((data as ProviderCard[]) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const meta = hubSeoMeta(hub);
  return (
    <>
      <SEO title={meta.title} description={meta.description} canonical={meta.canonical} jsonLd={meta.jsonLd} />
      <HubLandingView
        hub={hub}
        live={top.length > 0 ? <ProvidersGrid title="Reytinqi yüksək ustalar" items={top} /> : undefined}
      />
    </>
  );
}
