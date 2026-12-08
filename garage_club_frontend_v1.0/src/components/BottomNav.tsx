import { Home, CarFront, Store, Gamepad2, User, MessageSquare } from "lucide-react";
import { useI18n } from "../i18n";
import { playTabSwitch } from "../sound";
import { TabKey } from "../types";

interface Props {
  active: TabKey;
  onChange: (tab: TabKey) => void;
}

const ITEMS: { key: TabKey; labelKey: string; icon: typeof Home }[] = [
  { key: "home", labelKey: "nav.home", icon: Home },
  { key: "garage", labelKey: "nav.garage", icon: CarFront },
  { key: "market", labelKey: "nav.market", icon: Store },
  { key: "activities", labelKey: "nav.activities", icon: Gamepad2 },
  { key: "profile", labelKey: "nav.profile", icon: User },
  { key: "chat", labelKey: "nav.chat", icon: MessageSquare },
];

export function BottomNav({ active, onChange }: Props) {
  const { t } = useI18n();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800 bg-slate-950/95 backdrop-blur">
      <div className="mx-auto grid max-w-md grid-cols-6">
        {ITEMS.map(({ key, labelKey, icon: Icon }) => {
          const isActive = active === key;
          return (
            <button
              key={key}
              onClick={() => {
                if (!isActive) playTabSwitch();
                onChange(key);
              }}
              className={`flex flex-col items-center justify-center py-2.5 text-[10px] font-medium transition ${
                isActive ? "text-blue-400" : "text-slate-500 hover:text-slate-300"
              }`}
            >
              <Icon className={`mb-1 h-5 w-5 ${isActive ? "stroke-[2.3]" : ""}`} />
              <span className="max-w-full truncate px-0.5">{t(labelKey)}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
