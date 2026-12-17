import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { RotateCw, Sparkles } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { playContainerReveal, playWheelTick } from "../sound";
import { hapticReward, hapticTick } from "../haptics";
import { CarModelOut, CarRarity, OpenContainerResponse } from "../types";
import { CarArtwork } from "./CarArtwork";
import { CarStatsBadges, effectiveCarCv, effectiveNpcPrice } from "./CarStatsBadges";

interface Props {
  containerRarity: CarRarity;
  result: OpenContainerResponse;
  onSellNpc: () => void;
  onClose: () => void;
  onOpenAgain?: () => void;
  openAgainLabel?: string;
  openAgainDisabled?: boolean;
  openingAgain?: boolean;
}

const RARITY_ORDER: CarRarity[] = [
  "Common",
  "Uncommon",
  "Rare",
  "Epic",
  "Legendary",
  "Mythic",
  "Secret",
];

const CONFETTI_COLORS: Record<CarRarity, string[]> = {
  Common: ["#94a3b8", "#cbd5e1", "#e2e8f0", "#60a5fa"],
  Uncommon: ["#34d399", "#10b981", "#a7f3d0", "#fef08a"],
  Rare: ["#60a5fa", "#3b82f6", "#bfdbfe", "#38bdf8"],
  Epic: ["#c084fc", "#a855f7", "#e9d5ff", "#f472b6"],
  Legendary: ["#fbbf24", "#f59e0b", "#fef08a", "#fb923c", "#ffffff"],
  Mythic: ["#fb7185", "#f43f5e", "#fecdd3", "#fbbf24", "#c084fc"],
  Secret: ["#fde047", "#facc15", "#818cf8", "#f472b6", "#34d399", "#ffffff"],
};

// Cumulative tick timestamps (ms) for a punchy ~1.65s slot-roll with smooth deceleration
const ROLL_SCHEDULE_MS = [
  0, 55, 110, 165, 225, 290, 360, 435, 520, 615, 725, 850, 995, 1165, 1365, 1620,
];

let cachedCatalog: CarModelOut[] | null = null;
let catalogPromise: Promise<CarModelOut[]> | null = null;

function loadCatalogOnce(): Promise<CarModelOut[]> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (!catalogPromise) {
    catalogPromise = apiRequest<CarModelOut[]>("/catalog")
      .then((list) => {
        cachedCatalog = list;
        return list;
      })
      .catch(() => {
        catalogPromise = null;
        return [];
      });
  }
  return catalogPromise;
}

// Preload catalog in background as soon as module is imported
if (typeof window !== "undefined") {
  loadCatalogOnce();
}

function getPoolRarities(containerRarity: CarRarity, droppedRarity: CarRarity): Set<CarRarity> {
  const idx = RARITY_ORDER.indexOf(containerRarity);
  const set = new Set<CarRarity>([containerRarity, droppedRarity]);
  if (idx >= 0 && idx + 1 < RARITY_ORDER.length) {
    set.add(RARITY_ORDER[idx + 1]);
  }
  if (containerRarity === "Mythic") {
    set.add("Legendary");
    set.add("Secret");
  } else if (idx > 0 && containerRarity !== "Common") {
    set.add(RARITY_ORDER[idx - 1]);
  }
  return set;
}

function triggerHaptic(rarity: CarRarity) {
  const isRare = rarity === "Secret" || rarity === "Mythic" || rarity === "Legendary" || rarity === "Epic";
  hapticReward(isRare);
}

function triggerTickHaptic() {
  hapticTick();
}

export function ContainerOpenModal({
  containerRarity,
  result,
  onSellNpc,
  onClose,
  onOpenAgain,
  openAgainLabel,
  openAgainDisabled,
  openingAgain,
}: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"opening" | "reveal">("opening");
  const [catalog, setCatalog] = useState<CarModelOut[]>(() => cachedCatalog ?? []);
  const [rollIdx, setRollIdx] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const carInstanceId = result.user_car.id;

  // Reset slot-roll whenever a new container drop arrives via "Открыть ещё"
  useEffect(() => {
    setPhase("opening");
    setRollIdx(0);
  }, [carInstanceId]);

  const droppedModel = result.user_car.model;
  const droppedRarity = droppedModel.rarity;
  const finalCv = effectiveCarCv(result.user_car);
  const npcPrice = effectiveNpcPrice(result.user_car);

  useEffect(() => {
    if (catalog.length > 0) return;
    let active = true;
    loadCatalogOnce().then((list) => {
      if (active && list.length > 0) setCatalog(list);
    });
    return () => {
      active = false;
    };
  }, [catalog.length]);

  // Build deterministic-length reel of cars that can drop from this case
  const reel = useMemo<CarModelOut[]>(() => {
    const allowed = getPoolRarities(containerRarity, droppedRarity);
    let pool = catalog.filter((m) => allowed.has(m.rarity) && m.id !== droppedModel.id);
    if (pool.length < 4) {
      pool = catalog.filter((m) => m.id !== droppedModel.id);
    }
    const stepsCount = ROLL_SCHEDULE_MS.length;
    if (pool.length === 0) {
      return Array.from({ length: stepsCount }, (_, i) => ({
        ...droppedModel,
        cv: Math.max(
          500,
          Math.round(droppedModel.cv * (0.65 + ((i * 37) % 80) / 100))
        ),
      }));
    }

    const picked: CarModelOut[] = [];
    let prevId = -1;
    for (let i = 0; i < stepsCount; i++) {
      let candidate = pool[Math.floor(Math.random() * pool.length)];
      if (pool.length > 1 && candidate.id === prevId) {
        candidate = pool[(pool.indexOf(candidate) + 1) % pool.length];
      }
      prevId = candidate.id;
      picked.push(candidate);
    }
    return picked;
  }, [catalog, containerRarity, droppedRarity, droppedModel, carInstanceId]);

  // Drive fast decelerating reel ticks (~1.65s total)
  useEffect(() => {
    if (phase !== "opening") return;
    const timers: number[] = [];

    ROLL_SCHEDULE_MS.forEach((delay, idx) => {
      const id = window.setTimeout(() => {
        setRollIdx(idx);
        playWheelTick();
        if (idx >= ROLL_SCHEDULE_MS.length - 5) {
          triggerTickHaptic();
        }
      }, delay);
      timers.push(id);
    });

    const finishId = window.setTimeout(() => {
      setPhase("reveal");
    }, ROLL_SCHEDULE_MS[ROLL_SCHEDULE_MS.length - 1] + 180);
    timers.push(finishId);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [phase, carInstanceId]);

  // Reveal sound, haptic & confetti burst
  useEffect(() => {
    if (phase !== "reveal") return;
    playContainerReveal(droppedRarity);
    triggerHaptic(droppedRarity);

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = CONFETTI_COLORS[droppedRarity];

    const isHighTier =
      droppedRarity === "Secret" ||
      droppedRarity === "Mythic" ||
      droppedRarity === "Legendary";

    const count =
      droppedRarity === "Secret" ? 160 : isHighTier ? 120 : 75;

    type Piece = {
      x: number;
      y: number;
      vx: number;
      vy: number;
      w: number;
      h: number;
      color: string;
      rot: number;
      rotSpeed: number;
      tilt: number;
      tiltSpeed: number;
      alpha: number;
      decay: number;
    };

    const spawnBurst = (ox: number, oy: number, n: number, spreadUp: boolean): Piece[] =>
      Array.from({ length: n }, () => {
        const angle = spreadUp
          ? -Math.PI / 2 + (Math.random() - 0.5) * 1.4
          : Math.random() * Math.PI * 2;
        const speed = 4 + Math.random() * (isHighTier ? 11 : 8);
        return {
          x: ox,
          y: oy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (spreadUp ? 2 : 3.5),
          w: 6 + Math.random() * 6,
          h: 3.5 + Math.random() * 4,
          color: colors[Math.floor(Math.random() * colors.length)],
          rot: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.28,
          tilt: Math.random() * Math.PI * 2,
          tiltSpeed: 0.08 + Math.random() * 0.14,
          alpha: 1,
          decay: 0.006 + Math.random() * 0.007,
        };
      });

    const pieces: Piece[] = [
      ...spawnBurst(canvas.width / 2, canvas.height * 0.45, Math.round(count * 0.6), false),
      ...spawnBurst(canvas.width * 0.12, canvas.height * 0.72, Math.round(count * 0.2), true),
      ...spawnBurst(canvas.width * 0.88, canvas.height * 0.72, Math.round(count * 0.2), true),
    ];

    let rafId = 0;
    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of pieces) {
        if (p.alpha <= 0 || p.y > canvas.height + 30) continue;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16;
        p.vx *= 0.985;
        p.rot += p.rotSpeed;
        p.tilt += p.tiltSpeed;
        p.alpha = Math.max(0, p.alpha - p.decay);

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.cos(p.tilt));
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (alive) rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [phase, droppedRarity]);

  const isRevealed = phase === "reveal";
  const activeModel = isRevealed ? droppedModel : (reel[rollIdx] ?? droppedModel);
  const activeRarity = activeModel.rarity;
  const activeStyle = RARITY_STYLE[activeRarity];
  const activePrice = isRevealed ? finalCv : activeModel.cv;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={() => {
        if (!isRevealed) setPhase("reveal");
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
    >
      {isRevealed && (
        <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-40" />
      )}

      <motion.div
        animate={isRevealed ? { scale: [1.05, 1] } : { scale: 1 }}
        transition={{ type: "spring", stiffness: 360, damping: 22 }}
        onClick={(e) => {
          if (isRevealed) e.stopPropagation();
        }}
        className={`relative z-50 w-full max-w-sm overflow-hidden rounded-3xl border-2 ${activeStyle.border} bg-[#121216] p-5 text-center shadow-2xl transition-colors duration-100`}
      >
        {/* Brief rarity flash on reveal */}
        <AnimatePresence>
          {isRevealed && (
            <motion.div
              initial={{ opacity: 0.65 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: "easeOut" }}
              className={`pointer-events-none absolute inset-0 z-20 bg-gradient-to-b ${activeStyle.glow}`}
            />
          )}
        </AnimatePresence>

        {/* Top header / rarity badge */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            {isRevealed ? `${containerRarity}-кейс` : t("open.opening", { rarity: containerRarity })}
          </span>
          <span className={`rounded-lg px-2.5 py-0.5 text-xs font-extrabold ${activeStyle.badge}`}>
            {activeRarity}
          </span>
        </div>

        {isRevealed && result.is_secret_from_mythic && (
          <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-yellow-500/20 px-3 py-1 text-xs font-bold text-yellow-300">
            <Sparkles className="h-3.5 w-3.5" /> SECRET!
          </div>
        )}

        {/* Fast car slot viewport */}
        <div className="relative overflow-hidden rounded-2xl bg-black/40">
          <motion.div
            key={isRevealed ? `final_${droppedModel.id}` : `roll_${rollIdx}_${activeModel.id}`}
            initial={isRevealed ? { scale: 0.92, opacity: 0.7 } : { y: -14, opacity: 0.55 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            transition={{ duration: isRevealed ? 0.25 : 0.07, ease: "easeOut" }}
          >
            <CarArtwork
              slug={activeModel.image_slug}
              rarity={activeRarity}
              bodyType={activeModel.body_type}
              alt={activeModel.model}
              className="aspect-[16/10] w-full"
            />
          </motion.div>

          {/* Subtle center focus lines while rolling */}
          {!isRevealed && (
            <div className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-amber-400/35" />
          )}
        </div>

        {/* Rapidly changing car name */}
        <h3 className="mt-3.5 truncate text-lg font-extrabold text-white">
          {activeModel.brand} {activeModel.model}
        </h3>

        {/* Rapidly changing price */}
        <div className="mt-1.5 flex items-baseline justify-center gap-2">
          <span className="text-xs text-zinc-400">{t("open.value")}:</span>
          <motion.span
            key={isRevealed ? `cv_final` : `cv_${rollIdx}`}
            initial={isRevealed ? { scale: 1.25 } : { y: -4, opacity: 0.7 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            transition={{ duration: isRevealed ? 0.25 : 0.06 }}
            className="text-base font-black tabular-nums text-emerald-400"
          >
            {fmtMoney(activePrice)}
          </motion.span>
          {isRevealed && finalCv !== droppedModel.cv && (
            <span className="text-[11px] text-zinc-500 line-through">
              {fmtMoney(droppedModel.cv)}
            </span>
          )}
        </div>

        {isRevealed ? (
          <>
            <div className="mt-1 flex justify-center">
              <CarStatsBadges car={result.user_car} />
            </div>

            <div className="mt-5 space-y-2.5">
              {onOpenAgain && (
                <button
                  disabled={openAgainDisabled || openingAgain}
                  onClick={onOpenAgain}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-400 py-3.5 text-sm font-black text-black shadow-[0_0_24px_rgba(245,183,39,0.3)] transition hover:brightness-105 active:scale-[0.98] disabled:bg-zinc-800 disabled:from-zinc-800 disabled:via-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500 disabled:shadow-none"
                >
                  <RotateCw className={`h-4 w-4 ${openingAgain ? "animate-spin" : ""}`} />
                  <span>{openingAgain ? "Открываем..." : openAgainLabel || "Открыть ещё"}</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  disabled={openingAgain}
                  onClick={onSellNpc}
                  className="rounded-xl border border-rose-500/40 bg-rose-950/40 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-900/50 active:scale-[0.98] disabled:opacity-40"
                >
                  {t("open.sell_npc", { amount: fmtMoney(npcPrice) })}
                </button>
                <button
                  disabled={openingAgain}
                  onClick={onClose}
                  className={
                    onOpenAgain
                      ? "rounded-xl border border-white/15 bg-zinc-800/90 py-2.5 text-xs font-bold text-white hover:bg-zinc-700 active:scale-[0.98] disabled:opacity-40"
                      : "rounded-xl bg-amber-400 py-2.5 text-xs font-extrabold text-black hover:bg-amber-300 active:scale-[0.98] disabled:opacity-40"
                  }
                >
                  {t("open.to_garage")}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="mt-4">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <motion.div
                initial={{ width: "0%" }}
                animate={{ width: "100%" }}
                transition={{ duration: 1.75, ease: [0.22, 1, 0.36, 1] }}
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300"
              />
            </div>
            <button
              onClick={() => setPhase("reveal")}
              className="mt-3 text-xs font-medium text-zinc-400 underline hover:text-white"
            >
              {t("common.skip")}
            </button>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
