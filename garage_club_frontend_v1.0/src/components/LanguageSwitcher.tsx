import { Globe } from "lucide-react";
import { LANGUAGES, useI18n } from "../i18n";
import { playSubTabSwitch } from "../sound";

export function LanguageSwitcher() {
  const { lang, setLang, t } = useI18n();

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
      <div className="flex items-center gap-2 text-xs font-bold text-white">
        <Globe className="h-4 w-4 text-blue-400" />
        {t("lang.title")}
      </div>
      <div className="mt-0.5 text-[11px] text-slate-400">{t("lang.subtitle")}</div>
      <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {LANGUAGES.map((item) => {
          const active = item.code === lang;
          return (
            <button
              key={item.code}
              type="button"
              onClick={() => {
                playSubTabSwitch();
                setLang(item.code);
              }}
              className={`flex items-center justify-center gap-1 rounded-xl border px-2 py-2 text-xs font-semibold transition ${
                active
                  ? "border-blue-500 bg-blue-600/25 text-white"
                  : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
              }`}
            >
              <span>{item.flag}</span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
