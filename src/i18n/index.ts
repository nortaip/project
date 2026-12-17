import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import azTranslations from './locales/az.json';
import ruTranslations from './locales/ru.json';
import enTranslations from './locales/en.json';
import zhTranslations from './locales/zh.json';

/**
 * Axtarış botları (Googlebot, Bing, Yandex…) brauzer dili kimi adətən en-US
 * göndərir — əvvəl Google saytı İNGİLİSCƏ indeksləyirdi və azərbaycanca
 * axtarışlarda ("usta xidməti", "24 saat santexnik") çıxmırdı. Botlara
 * saytın əsas dili (az) verilir; insanlar üçün seçim dəyişmir.
 */
const isBot =
  typeof navigator !== 'undefined' &&
  /bot|crawl|spider|slurp|yandex|bingpreview|lighthouse|facebookexternalhit|embedly|whatsapp|telegram/i.test(
    navigator.userAgent || '',
  );

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      az: { translation: azTranslations },
      en: { translation: enTranslations },
      ru: { translation: ruTranslations },
      zh: { translation: zhTranslations },
    },
    // Bot → həmişə az (dil aşkarlanması atlanır, localStorage-a yazılmır)
    ...(isBot ? { lng: 'az' } : {}),
    fallbackLng: 'az',
    supportedLngs: ['az', 'ru', 'en', 'zh'],
    nonExplicitSupportedLngs: true, // 'az-AZ' → 'az', 'zh-CN' → 'zh'
    detection: {
      // 1) localStorage  2) navigator (browser language)  3) html lang attr
      order: ['localStorage', 'navigator', 'htmlTag'],
      lookupLocalStorage: 'i18nextLng',
      caches: ['localStorage'],
    },
    interpolation: {
      escapeValue: false,
    },
    returnNull: false,
  });

// Sync HTML lang attribute on language change (SEO + accessibility)
i18n.on('languageChanged', (lng) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lng;
  }
});
// İlk aşkarlanan dil handler qoşulmazdan əvvəl seçilir — lang-ı indi də yaz
if (typeof document !== 'undefined' && i18n.resolvedLanguage) {
  document.documentElement.lang = i18n.resolvedLanguage;
}

export default i18n;
