import { useEffect, useRef, useState } from "react";

interface Props {
  value: number;
  format: (n: number) => string;
  durationMs?: number;
  className?: string;
  upClassName?: string;
  downClassName?: string;
}

export function AnimatedNumber({
  value,
  format,
  durationMs = 450,
  className = "",
  upClassName = "text-emerald-400 scale-[1.08]",
  downClassName = "text-rose-400 scale-[0.96]",
}: Props) {
  const [display, setDisplay] = useState(value);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const prevRef = useRef(value);

  useEffect(() => {
    const from = prevRef.current;
    const to = value;
    if (from === to) return;

    prevRef.current = to;
    setFlash(to > from ? "up" : "down");

    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (to - from) * eased);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(to);
      }
    };

    rafId = requestAnimationFrame(tick);
    const clearTimer = window.setTimeout(() => setFlash(null), durationMs + 140);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(clearTimer);
    };
  }, [value, durationMs]);

  const flashCls =
    flash === "up" ? upClassName : flash === "down" ? downClassName : "";

  return (
    <span
      className={`inline-block tabular-nums transition-all duration-200 ${className} ${flashCls}`}
    >
      {format(Math.round(display))}
    </span>
  );
}
