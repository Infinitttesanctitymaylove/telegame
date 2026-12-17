import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

export type FloatingRewardTone = "cash" | "energy" | "xp" | "car";

interface FloatingItem {
  id: number;
  text: string;
  tone: FloatingRewardTone;
  xOffset: number;
}

type Listener = (item: FloatingItem) => void;

const listeners = new Set<Listener>();
let nextId = 1;

export function emitFloatingReward(
  text: string,
  tone: FloatingRewardTone = "cash"
): void {
  const item: FloatingItem = {
    id: nextId++,
    text,
    tone,
    xOffset: Math.round((Math.random() - 0.5) * 90),
  };
  listeners.forEach((fn) => fn(item));
}

const TONE_STYLE: Record<FloatingRewardTone, string> = {
  cash: "border-emerald-400/50 bg-emerald-950/90 text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.35)]",
  energy: "border-amber-400/60 bg-amber-950/90 text-amber-300 shadow-[0_0_20px_rgba(245,183,39,0.35)]",
  xp: "border-purple-400/60 bg-purple-950/90 text-purple-200 shadow-[0_0_20px_rgba(168,85,247,0.35)]",
  car: "border-yellow-300/70 bg-[#1c1608]/95 text-yellow-200 shadow-[0_0_24px_rgba(250,204,21,0.45)]",
};

export function FloatingRewardsOverlay() {
  const [items, setItems] = useState<FloatingItem[]>([]);

  useEffect(() => {
    const onEmit: Listener = (item) => {
      setItems((prev) => [...prev.slice(-6), item]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
      }, 1350);
    };
    listeners.add(onEmit);
    return () => {
      listeners.delete(onEmit);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-1/3 z-[80] flex flex-col items-center justify-center">
      <AnimatePresence>
        {items.map((item) => (
          <motion.div
            key={item.id}
            initial={{ opacity: 0, y: 22, x: item.xOffset, scale: 0.75 }}
            animate={{ opacity: [0, 1, 1, 0], y: -72, x: item.xOffset, scale: [0.75, 1.12, 1, 0.96] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.25, ease: [0.22, 1, 0.36, 1] }}
            className={`absolute rounded-full border px-3.5 py-1.5 text-sm font-black tracking-tight backdrop-blur-sm ${TONE_STYLE[item.tone]}`}
          >
            {item.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
