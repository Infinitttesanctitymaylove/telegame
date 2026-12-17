import { Home, CarFront, Crown, Gamepad2, Users } from "lucide-react";
import { playTabSwitch } from "../sound";
import { TabKey } from "../types";

interface Props {
  active: TabKey;
  onChange: (tab: TabKey) => void;
  badges?: Partial<Record<TabKey, boolean | number>>;
}

const ITEMS: { key: TabKey; label: string; icon: typeof Home }[] = [
  { key: "home", label: "Главная", icon: Home },
  { key: "garage", label: "Гараж", icon: CarFront },
  { key: "rating", label: "Рейтинг", icon: Crown },
  { key: "activities", label: "Игры", icon: Gamepad2 },
  { key: "friends", label: "Друзья", icon: Users },
];

export function BottomNav({ active, onChange, badges }: Props) {
  return (
    <div
      className="pointer-events-none fixed bottom-0 left-0 right-0 z-40 px-3"
      style={{
        paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 10px)",
      }}
    >
      <nav className="pointer-events-auto mx-auto grid max-w-md grid-cols-5 gap-1 rounded-[28px] border border-white/10 bg-[#141417]/90 p-1.5 shadow-[0_12px_36px_rgba(0,0,0,0.8)] backdrop-blur-xl">
        {ITEMS.map(({ key, label, icon: Icon }) => {
          const isActive = active === key;
          const badge = badges?.[key];
          const showCount = typeof badge === "number" && badge > 0;
          const showDot = badge === true;

          return (
            <button
              key={key}
              onClick={() => {
                if (!isActive) playTabSwitch();
                onChange(key);
              }}
              className={`relative flex flex-col items-center justify-center rounded-[22px] py-2 text-[10px] font-semibold transition ${
                isActive
                  ? "bg-gradient-to-b from-amber-500/25 to-amber-500/10 text-amber-400 shadow-[inset_0_1px_0_rgba(251,191,36,0.25)]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <div className="relative mb-0.5">
                <Icon className={`h-5 w-5 ${isActive ? "stroke-[2.3]" : ""}`} />
                {showCount ? (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white ring-2 ring-[#141417]">
                    {badge > 99 ? "99+" : badge}
                  </span>
                ) : showDot ? (
                  <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[#141417]" />
                ) : null}
              </div>
              <span className="max-w-full truncate px-0.5">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
