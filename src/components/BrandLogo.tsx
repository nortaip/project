import logoUrl from '../assets/brand/ellit-icon.webp';

/**
 * Ellit loqosu — mobil tətbiqin ikonu (sarı dəbilqəli maskot). Mənbə:
 * ellit_booking/assets/icon.png. Saytın hər yerində (menyu, footer,
 * giriş/qeydiyyat) eyni loqo olsun deyə bu komponent işlədilir.
 */
export function BrandIcon({ size = 36, className = '' }: { size?: number; className?: string }) {
  return (
    <img
      src={logoUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden
      draggable={false}
      className={`shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

/** "Ellit.az" yazısı — tətbiqdəki kimi: Ellit + sarı nöqtə + mavi "az" */
export function BrandWordmark({ dark = false, className = '' }: { dark?: boolean; className?: string }) {
  return (
    <span className={`font-extrabold tracking-tight ${dark ? 'text-white' : 'text-ink'} ${className}`}>
      Ellit<span className="text-[#FFB800]">.</span>
      <span className={dark ? 'text-brand-300' : 'text-brand-600'}>az</span>
    </span>
  );
}
