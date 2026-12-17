import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { SEO } from '../components/SEO';
import NotFound from './NotFound';

/**
 * Köhnə elan səhifəsi (/book/:id) ləğv olunub — elan ustanın profilində
 * göstərilir. Köhnə linklər (Google, paylaşılmış linklər) elanın sahibinin
 * profilinə yönləndirilir; elan tapılmasa — "tapılmadı".
 */
export default function BookRedirect() {
  const { serviceId } = useParams<{ serviceId: string }>();
  const [target, setTarget] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    const id = Number(serviceId);
    if (!Number.isInteger(id) || id <= 0) {
      setTarget(null);
      return;
    }
    void supabase
      .from('services')
      .select('provider_id')
      .eq('id', id)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        const pid = (data as { provider_id: string | null } | null)?.provider_id;
        setTarget(pid ? `/provider/${pid}` : null);
      });
    return () => {
      cancelled = true;
    };
  }, [serviceId]);

  if (target) return <Navigate to={target} replace />;
  if (target === null)
    return (
      <>
        <SEO title="Elan tapılmadı" noindex />
        <NotFound />
      </>
    );
  // Yönləndirmə gözlənilir — bu ünvan indekslənməsin
  return <SEO title="Yönləndirilir" noindex />;
}
