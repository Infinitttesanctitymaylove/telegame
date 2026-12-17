import { useState } from "react";
import { Info, X } from "lucide-react";

interface Props {
  storageKey: string;
  text: string;
}

export function TabIntroHint({ storageKey, text }: Props) {
  const fullKey = `gc_hint_dismissed_${storageKey}`;
  const [visible, setVisible] = useState<boolean>(() => {
    try {
      return localStorage.getItem(fullKey) !== "1";
    } catch {
      return true;
    }
  });

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(fullKey, "1");
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div className="flex items-start justify-between gap-2.5 rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/10 via-[#141417] to-[#141417] px-3 py-2.5 text-[11px] leading-snug text-zinc-200">
      <div className="flex items-start gap-2">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span>{text}</span>
      </div>
      <button
        onClick={dismiss}
        className="flex shrink-0 items-center gap-0.5 rounded-lg bg-amber-400/15 px-2 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-400/25"
      >
        Понятно
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
