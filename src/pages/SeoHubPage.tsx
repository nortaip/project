import { useLocation } from 'react-router-dom';
import { findSeoHub } from '../seo/landings';
import { HubLanding } from './ServiceLanding';

/** /24-saat-usta, /usta-xidmeti — mətn src/seo/landings.json (hubs) */
export default function SeoHubPage() {
  const { pathname } = useLocation();
  const hub = findSeoHub(pathname);
  // Marşrut yalnız mövcud SEO ünvanları üçün qeydiyyatdadır
  if (!hub) return null;
  return <HubLanding key={hub.path} hub={hub} />;
}
