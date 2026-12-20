import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Language } from '../api/contracts.ts';
import { translations } from '../i18n/translations.ts';

interface I18nContextValue {
  lang: Language;
  dir: 'rtl' | 'ltr';
  t: (typeof translations)['ar'];
  setLang: (lang: Language) => void;
  toggleLanguage: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  children,
  initialLang = 'ar',
}: {
  children: ReactNode;
  initialLang?: Language;
}) {
  const [lang, setLang] = useState<Language>(initialLang);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);

  const toggleLanguage = () => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'));

  return (
    <I18nContext.Provider
      value={{
        lang,
        dir,
        t: translations[lang],
        setLang,
        toggleLanguage,
      }}
    >
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
