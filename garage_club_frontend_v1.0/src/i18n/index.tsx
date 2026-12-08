import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { LangCode, LANGUAGES, TRANSLATIONS } from "./translations";

export type { LangCode };
export { LANGUAGES };

const STORAGE_KEY = "gc_lang";
const SUPPORTED: LangCode[] = ["ru", "en", "hi", "de", "fr"];

function normalizeLang(raw?: string | null): LangCode | null {
  if (!raw) return null;
  const prefix = raw.toLowerCase().split(/[-_]/)[0] as LangCode;
  return SUPPORTED.includes(prefix) ? prefix : null;
}

export function detectInitialLang(): LangCode {
  if (typeof window === "undefined") return "en";

  const saved = normalizeLang(localStorage.getItem(STORAGE_KEY));
  if (saved) return saved;

  const tgLang = (
    window as unknown as {
      Telegram?: { WebApp?: { initDataUnsafe?: { user?: { language_code?: string } } } };
    }
  ).Telegram?.WebApp?.initDataUnsafe?.user?.language_code;
  const fromTg = normalizeLang(tgLang);
  if (fromTg) return fromTg;

  const fromNav = normalizeLang(navigator.language);
  if (fromNav) return fromNav;

  return "en";
}

let activeLang: LangCode = detectInitialLang();

export function getCurrentLang(): LangCode {
  return activeLang;
}

export function getIntlLocale(lang: LangCode = activeLang): string {
  return LANGUAGES.find((l) => l.code === lang)?.intlLocale ?? "en-US";
}

export function tStatic(
  key: string,
  params?: Record<string, string | number>,
  lang: LangCode = activeLang
): string {
  let text = TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\{${k}\}`, "g"), String(v));
    }
  }
  return text;
}

interface I18nContextValue {
  lang: LangCode;
  intlLocale: string;
  setLang: (next: LangCode) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: activeLang,
  intlLocale: getIntlLocale(activeLang),
  setLang: () => {},
  t: (key, params) => tStatic(key, params),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<LangCode>(() => activeLang);

  const setLang = useCallback((next: LangCode) => {
    activeLang = next;
    localStorage.setItem(STORAGE_KEY, next);
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
    setLangState(next);
  }, []);

  useEffect(() => {
    activeLang = lang;
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => tStatic(key, params, lang),
    [lang]
  );

  return (
    <I18nContext.Provider value={{ lang, intlLocale: getIntlLocale(lang), setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
