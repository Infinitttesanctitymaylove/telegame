import { Home, CarFront, Store, Gamepad2, User, MessageSquare } from "lucide-react";
import { playTabSwitch } from "../sound";
import { TabKey } from "../types";

interface Props {
  active: TabKey;
  onChange: (tab: TabKey) => void;
}

const ITEMS: { key: TabKey; label: string; icon: typeof Home }[] = [
  { key: "home", label: "Главная", icon: Home },
  { key: "garage", label: "Гараж", icon: CarFront },
  { key: "market", label: "Рынок", icon: Store },
  { key: "activities", label: "Игры", icon: Gamepad2 },
  { key: "profile", label: "Профиль", icon: User },
  { key: "chat", label: "Чат", icon: MessageSquare },
];

export function BottomNav({ active, onChange }: Props) {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800 bg-slate-950/95 backdrop-blur">
      <div className="mx-auto grid max-w-md grid-cols-6">
        {ITEMS.map(({ key, label, icon: Icon }) => {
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
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
