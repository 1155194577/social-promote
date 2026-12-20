import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Box } from "@mui/material";
import LanguageOutlined from "@mui/icons-material/LanguageOutlined";
import { isLocale, languageNames, resolveLocale, translator, type Locale } from "./locales";

const storageKey = "social-promote:locale";
const LanguageContext = createContext({ locale: "en" as Locale, t: translator("en"), setLocale: (_locale: Locale) => {} });

function initialLocale() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(storageKey); } catch {}
  return resolveLocale(saved, navigator.languages?.length ? navigator.languages : [navigator.language]);
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(initialLocale);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const context = useMemo(() => ({
    locale, t: translator(locale),
    setLocale: (next: Locale) => {
      setLocale(next);
      try { localStorage.setItem(storageKey, next); } catch {}
    },
  }), [locale]);
  return <LanguageContext.Provider value={context}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LanguageSwitcher() {
  const { locale, t, setLocale } = useLanguage();
  return <Box component="label" className="language-switcher">
    <LanguageOutlined fontSize="small" aria-hidden="true" />
    <select aria-label={t("common.language")} value={locale} onChange={(event) => {
      if (isLocale(event.target.value)) setLocale(event.target.value);
    }}>
      {Object.entries(languageNames).map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}
    </select>
  </Box>;
}
