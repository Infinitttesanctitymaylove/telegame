import { useEffect, useRef, useState } from "react";
import { Check, Globe } from "lucide-react";
import { LANGUAGES, useI18n } from "../i18n";
import { playSubTabSwitch } from "../sound";

export function LanguageMenuButton() {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("touchstart", onOutside);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("touchstart", onOutside);
    };
  }, [open]);

  const current = LANGUAGES.find((l) => l.code === lang) ?? LANGUAGES[0];

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          playSubTabSwitch();
          setOpen((v) => !v);
        }}
        title={`${t("lang.title")}: ${current.label}`}
        className={`relative flex items-center justify-center rounded-xl border p-2 transition hover:bg-slate-800 ${
          open
            ? "border-blue-500/70 bg-slate-800 text-blue-400"
            : "border-slate-800 bg-slate-900 text-slate-300"
        }`}
      >
        <Globe className="h-5 w-5" />
        <span className="absolute -bottom-1 -right-1 rounded bg-slate-950 px-1 text-[8px] font-bold uppercase text-blue-300 ring-1 ring-slate-700">
          {current.code}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-50 w-44 overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur">
          {LANGUAGES.map((item) => {
            const active = item.code === lang;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => {
                  if (!active) playSubTabSwitch();
                  setLang(item.code);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition ${
                  active
                    ? "bg-blue-600/25 text-white"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2">
                  <span>{item.flag}</span>
                  <span>{item.label}</span>
                </span>
                {active && <Check className="h-3.5 w-3.5 text-blue-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
