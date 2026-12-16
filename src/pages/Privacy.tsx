import { useEffect } from 'react';

/**
 * Məxfilik Siyasəti və "Hesabın silinməsi" statik HTML səhifələrdir
 * (public/privacy.html, public/data-deletion.html) — JavaScript-siz açılır,
 * Google Play / App Store / Meta yoxlama botları mətni görür. Serverdə
 * (deploy/Caddyfile) https://ellit.az/privacy və /data-deletion birbaşa
 * həmin faylları qaytarır. Bu marşrutlar yalnız sayt daxilində keçid
 * edildikdə və ya development-də işə düşür — statik səhifəyə yönləndirir.
 */
function StaticPage({ file }: { file: string }) {
  useEffect(() => {
    window.location.replace(file);
  }, [file]);
  return null;
}

export const Privacy = () => <StaticPage file="/privacy.html" />;
export const DataDeletion = () => <StaticPage file="/data-deletion.html" />;

export default Privacy;
