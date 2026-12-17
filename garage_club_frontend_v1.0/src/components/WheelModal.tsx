import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Gift, Sparkles, X } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney } from "../constants";
import { playCoin, playSubTabSwitch, playWheelTick, playWheelWin } from "../sound";
import { emitFloatingReward } from "./FloatingRewards";
import { hapticImpact, hapticReward, hapticTick } from "../haptics";
import { CarModelOut, WheelSector, WheelStatusResponse } from "../types";

interface Props {
  initialStatus: WheelStatusResponse | null;
  onClose: () => void;
  onSpun: (next: WheelStatusResponse) => void;
  onToast: (msg: string) => void;
}

const SECTOR_GRADIENTS: Record<string, [string, string]> = {
  cash_1500: ["#334155", "#0f172a"],
  energy_20: ["#10b981", "#064e3b"],
  cash_3500: ["#2563eb", "#172554"],
  xp_250: ["#9333ea", "#3b0764"],
  container_common: ["#52525b", "#18181b"],
  cash_7500: ["#f59e0b", "#92400e"],
  container_uncommon: ["#059669", "#022c22"],
  container_rare: ["#3b82f6", "#1e3a8a"],
};

const CONTAINER_RARITY_GRADIENTS: Record<string, [string, string]> = {
  Common: ["#52525b", "#18181b"],
  Uncommon: ["#059669", "#022c22"],
  Rare: ["#3b82f6", "#1e3a8a"],
  Epic: ["#9333ea", "#3b0764"],
  Legendary: ["#f59e0b", "#78350f"],
  Mythic: ["#e11d48", "#4c0519"],
};

const FALLBACK_GRADIENTS: [string, string][] = [
  ["#334155", "#0f172a"],
  ["#10b981", "#064e3b"],
  ["#2563eb", "#172554"],
  ["#9333ea", "#3b0764"],
  ["#52525b", "#18181b"],
  ["#f59e0b", "#92400e"],
  ["#059669", "#022c22"],
  ["#3b82f6", "#1e3a8a"],
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function createSectorPath(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? "0" : "1";
  return [
    "M",
    cx,
    cy,
    "L",
    start.x,
    start.y,
    "A",
    r,
    r,
    0,
    largeArcFlag,
    0,
    end.x,
    end.y,
    "Z",
  ].join(" ");
}

function formatCountdown(iso?: string): string {
  if (!iso) return "";
  const diff = Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function WheelModal({ initialStatus, onClose, onSpun, onToast }: Props) {
  const [status, setStatus] = useState<WheelStatusResponse | null>(initialStatus);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [lastWonLabel, setLastWonLabel] = useState<string | null>(null);
  const [droppedCar, setDroppedCar] = useState<CarModelOut | null>(null);
  const [countdown, setCountdown] = useState(() => formatCountdown(initialStatus?.next_reset_at));
  const spinTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      spinTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  useEffect(() => {
    apiRequest<WheelStatusResponse>("/wheel")
      .then((res) => {
        setStatus(res);
        setCountdown(formatCountdown(res.next_reset_at));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!status?.next_reset_at) return;
    setCountdown(formatCountdown(status.next_reset_at));
    const timer = window.setInterval(() => {
      setCountdown(formatCountdown(status.next_reset_at));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status?.next_reset_at]);

  const sectors: WheelSector[] = status?.sectors ?? [];
  const count = sectors.length || 8;
  const sliceDeg = 360 / count;
  const rimDots = Array.from({ length: 16 }, (_, i) => polarToCartesian(130, 130, 121, i * 22.5));

  const spin = async () => {
    if (spinning || !status || status.spins_left <= 0) return;
    setSpinning(true);
    setLastWonLabel(null);
    setDroppedCar(null);
    playSubTabSwitch();

    try {
      const res = await apiRequest<{
        sector_index: number;
        sector: WheelSector;
        dropped_car: CarModelOut | null;
        spins_left: number;
        daily_limit: number;
        is_newbie_week: boolean;
        newbie_days_left: number;
        new_balance: number;
        next_reset_at?: string;
      }>("/wheel/spin", { method: "POST" });

      const jitter = (Math.random() - 0.5) * (sliceDeg * 0.4);
      const targetCenter = res.sector_index * sliceDeg + sliceDeg / 2 + jitter;
      const desiredMod = (360 - (targetCenter % 360)) % 360;
      const currentMod = ((rotation % 360) + 360) % 360;
      let delta = desiredMod - currentMod;
      if (delta < 0) delta += 360;
      const nextRotation = rotation + 360 * 6 + delta;
      setRotation(nextRotation);
      hapticImpact("light");

      // Schedule decelerating audio + haptic ticks matching the 4.2s wheel ease-out
      spinTimersRef.current.forEach((id) => window.clearTimeout(id));
      spinTimersRef.current = [];
      const tickMs = [
        90, 170, 260, 360, 470, 590, 720, 860, 1020, 1200,
        1400, 1630, 1890, 2190, 2540, 2940, 3400, 3920,
      ];
      tickMs.forEach((ms) => {
        const tid = window.setTimeout(() => {
          playWheelTick();
          hapticTick();
        }, ms);
        spinTimersRef.current.push(tid);
      });

      const endTid = window.setTimeout(() => {
        const isRareDrop = res.sector.type === "CONTAINER" || Boolean(res.dropped_car);
        playWheelWin(isRareDrop);
        hapticReward(isRareDrop);
        if (!isRareDrop) playCoin();
        if (res.dropped_car) {
          emitFloatingReward(`🚗 ${res.dropped_car.brand} ${res.dropped_car.model}`, "car");
        } else if (res.sector.type === "CASH") {
          emitFloatingReward(`+${res.sector.label}`, "cash");
        } else if (res.sector.type === "ENERGY") {
          emitFloatingReward(res.sector.label, "energy");
        } else if (res.sector.type === "XP") {
          emitFloatingReward(res.sector.label, "xp");
        }

        setLastWonLabel(res.sector.label);
        setDroppedCar(res.dropped_car);
        setSpinning(false);

        const updated: WheelStatusResponse = {
          ...status,
          spins_left: res.spins_left,
          daily_limit: res.daily_limit,
          is_newbie_week: res.is_newbie_week,
          newbie_days_left: res.newbie_days_left,
          next_reset_at: res.next_reset_at ?? status.next_reset_at,
        };
        setStatus(updated);
        onSpun(updated);

        if (res.dropped_car) {
          onToast(
            `Выпало авто: ${res.dropped_car.brand} ${res.dropped_car.model} (${res.dropped_car.rarity})!`
          );
        } else {
          onToast(`Выигрыш: ${res.sector.label}!`);
        }
      }, 4300);
      spinTimersRef.current.push(endTid);
    } catch (e) {
      setSpinning(false);
      onToast((e as Error).message);
    }
  };

  const canSpin = Boolean(status && status.spins_left > 0 && !spinning);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-3 backdrop-blur-sm sm:items-center">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border border-amber-400/35 bg-gradient-to-b from-[#17171c] to-[#0e0e11] p-4 shadow-[0_0_50px_rgba(245,183,39,0.16)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Gift className="h-5 w-5 text-amber-400" />
              <h3 className="text-base font-extrabold text-white">Колесо наград</h3>
              {status?.is_newbie_week && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/40">
                  <Sparkles className="h-2.5 w-2.5" /> ×1.5 · {status.newbie_days_left} дн.
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              {status ? (
                <>
                  Попыток:{" "}
                  <b className="text-white">
                    {status.spins_left}/{status.daily_limit}
                  </b>
                  {status.spins_left === 0 && countdown ? (
                    <span className="ml-1.5 text-amber-300">· сброс через {countdown}</span>
                  ) : (
                    <span className="ml-1.5 text-zinc-500">· сброс каждые 12 ч</span>
                  )}
                </>
              ) : (
                "Загрузка..."
              )}
            </p>
            {status?.wheel_tier && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-md bg-amber-400/15 px-2 py-0.5 font-extrabold text-amber-300 ring-1 ring-amber-400/35">
                  Класс колеса: {status.wheel_tier}
                </span>
                <span className="text-zinc-400">
                  {status.next_wheel_tier
                    ? `Открой ${status.next_wheel_tier}-кейс для апгрейда`
                    : "Максимальный класс наград!"}
                </span>
              </div>
            )}
          </div>
          <button
            disabled={spinning}
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-[#1c1c22] p-1.5 text-zinc-400 transition hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Wheel Stage */}
        <div className="relative mx-auto my-5 flex h-[286px] w-[286px] items-center justify-center">
          {/* Soft ambient halo */}
          <div className="pointer-events-none absolute inset-2 rounded-full bg-amber-400/10 blur-2xl" />

          {/* Top 3D gold pointer */}
          <div className="pointer-events-none absolute -top-2 z-20 flex flex-col items-center drop-shadow-[0_4px_10px_rgba(0,0,0,0.9)]">
            <svg width="30" height="32" viewBox="0 0 30 32">
              <defs>
                <linearGradient id="ptrGold" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fef08a" />
                  <stop offset="55%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#b45309" />
                </linearGradient>
              </defs>
              <path
                d="M15 30 L3 6 Q2 2 7 2 L23 2 Q28 2 27 6 Z"
                fill="url(#ptrGold)"
                stroke="#fffbeb"
                strokeWidth="1.2"
              />
              <circle cx="15" cy="9" r="3" fill="#18181b" />
            </svg>
          </div>

          {/* Static outer golden bezel with 16 glowing rim lights */}
          <svg
            viewBox="0 0 260 260"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            <defs>
              <linearGradient id="bezelGold" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fde68a" />
                <stop offset="45%" stopColor="#d97706" />
                <stop offset="100%" stopColor="#fef08a" />
              </linearGradient>
            </defs>
            <circle cx="130" cy="130" r="126" fill="#09090b" stroke="url(#bezelGold)" strokeWidth="4" />
            <circle cx="130" cy="130" r="115" fill="none" stroke="#f59e0b" strokeOpacity="0.35" strokeWidth="1.5" />
            {rimDots.map((pt, i) => (
              <circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r={i % 2 === 0 ? "2.8" : "2.1"}
                fill={i % 2 === 0 ? "#fef08a" : "#f59e0b"}
                opacity={spinning ? (i % 2 === 0 ? 1 : 0.6) : 0.9}
              />
            ))}
          </svg>

          {/* Rotating Wheel Disc */}
          <motion.div
            className="relative h-[242px] w-[242px] rounded-full"
            animate={{ rotate: rotation }}
            transition={{ duration: 4.2, ease: [0.14, 0.86, 0.22, 1] }}
          >
            <svg viewBox="0 0 240 240" className="h-full w-full">
              <defs>
                {sectors.map((sec, idx) => {
                  const [c1, c2] =
                    (sec.type === "CONTAINER" && sec.container_rarity
                      ? CONTAINER_RARITY_GRADIENTS[sec.container_rarity]
                      : undefined) ??
                    SECTOR_GRADIENTS[sec.id] ??
                    FALLBACK_GRADIENTS[idx % FALLBACK_GRADIENTS.length];
                  return (
                    <radialGradient
                      key={sec.id}
                      id={`secGrad_${idx}`}
                      cx="50%"
                      cy="50%"
                      r="55%"
                    >
                      <stop offset="18%" stopColor={c2} />
                      <stop offset="100%" stopColor={c1} />
                    </radialGradient>
                  );
                })}
                <radialGradient id="hubBg" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#3f3f46" />
                  <stop offset="60%" stopColor="#18181b" />
                  <stop offset="100%" stopColor="#09090b" />
                </radialGradient>
                <linearGradient id="hubRing" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#fef08a" />
                  <stop offset="50%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#b45309" />
                </linearGradient>
                <radialGradient id="wheelGloss" cx="50%" cy="35%" r="65%">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.14" />
                  <stop offset="65%" stopColor="#ffffff" stopOpacity="0" />
                  <stop offset="100%" stopColor="#000000" stopOpacity="0.35" />
                </radialGradient>
              </defs>

              {sectors.map((sec, idx) => {
                const start = idx * sliceDeg;
                const end = start + sliceDeg;
                const mid = start + sliceDeg / 2;
                const isContainer = sec.type === "CONTAINER";

                return (
                  <g key={sec.id}>
                    <path
                      d={createSectorPath(120, 120, 118, start, end)}
                      fill={`url(#secGrad_${idx})`}
                      stroke="#fbbf24"
                      strokeOpacity="0.55"
                      strokeWidth="1.2"
                    />
                    <g transform={`rotate(${mid} 120 120)`}>
                      <text
                        x="120"
                        y="39"
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize={sec.label.length > 7 ? "9.5" : "11"}
                        fontWeight="800"
                        style={{ textShadow: "0 1px 3px rgba(0,0,0,0.85)" }}
                      >
                        {sec.label}
                      </text>
                      {isContainer && (
                        <text
                          x="120"
                          y="52"
                          textAnchor="middle"
                          fill="#fde68a"
                          fontSize="7.5"
                          fontWeight="800"
                          letterSpacing="0.6"
                        >
                          КЕЙС
                        </text>
                      )}
                    </g>
                  </g>
                );
              })}

              {/* Gloss & depth overlay */}
              <circle cx="120" cy="120" r="118" fill="url(#wheelGloss)" pointerEvents="none" />

              {/* Center metallic hub */}
              <circle cx="120" cy="120" r="27" fill="url(#hubBg)" stroke="url(#hubRing)" strokeWidth="3" />
              <circle cx="120" cy="120" r="21" fill="none" stroke="#f59e0b" strokeOpacity="0.35" strokeWidth="1" />
              <text
                x="120"
                y="123"
                textAnchor="middle"
                fill="#fde68a"
                fontSize="8.5"
                fontWeight="900"
                letterSpacing="1"
              >
                CLUB
              </text>
            </svg>
          </motion.div>
        </div>

        {/* Result banner */}
        {lastWonLabel && !spinning && (
          <div className="mb-3 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3 text-center">
            <div className="text-xs font-extrabold text-amber-300">
              {droppedCar ? "Выпал автомобиль!" : `Выигрыш: ${lastWonLabel}`}
            </div>
            {droppedCar && (
              <div className="mt-1 text-xs font-bold text-white">
                {droppedCar.brand} {droppedCar.model} ({droppedCar.rarity} ·{" "}
                {fmtMoney(droppedCar.cv)})
              </div>
            )}
          </div>
        )}

        {/* Spin button */}
        <button
          disabled={!canSpin}
          onClick={spin}
          className="w-full rounded-2xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-400 py-3.5 text-sm font-black text-black shadow-[0_0_24px_rgba(245,183,39,0.28)] transition hover:brightness-105 active:scale-[0.98] disabled:bg-zinc-800 disabled:from-zinc-800 disabled:via-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500 disabled:shadow-none"
        >
          {spinning
            ? "Крутим..."
            : status && status.spins_left > 0
            ? `Крутить (${status.spins_left} ост.)`
            : countdown
            ? `Обновление через ${countdown}`
            : "Попытки закончились (сброс каждые 12 ч)"}
        </button>
      </div>
    </div>
  );
}
