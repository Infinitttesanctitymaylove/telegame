import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Package, Sparkles } from "lucide-react";
import { containerImageUrl, fmtMoney, RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { playContainerOpening, playContainerReveal } from "../sound";
import { CarRarity, OpenContainerResponse } from "../types";
import { CarArtwork } from "./CarArtwork";
import { CarStatsBadges, effectiveCarCv, effectiveNpcPrice } from "./CarStatsBadges";

interface Props {
  containerRarity: CarRarity;
  result: OpenContainerResponse;
  onSellNpc: () => void;
  onClose: () => void;
}

const CONFETTI_COLORS: Record<CarRarity, string[]> = {
  Common: ["#94a3b8", "#cbd5e1", "#e2e8f0", "#60a5fa"],
  Uncommon: ["#34d399", "#10b981", "#a7f3d0", "#fef08a"],
  Rare: ["#60a5fa", "#3b82f6", "#bfdbfe", "#38bdf8"],
  Epic: ["#c084fc", "#a855f7", "#e9d5ff", "#f472b6"],
  Legendary: ["#fbbf24", "#f59e0b", "#fef08a", "#fb923c", "#ffffff"],
  Mythic: ["#fb7185", "#f43f5e", "#fecdd3", "#fbbf24", "#c084fc"],
  Secret: ["#fde047", "#facc15", "#818cf8", "#f472b6", "#34d399", "#ffffff"],
};

function triggerHaptic(rarity: CarRarity) {
  const tg = (
    window as unknown as {
      Telegram?: {
        WebApp?: {
          HapticFeedback?: {
            notificationOccurred: (type: "success" | "warning" | "error") => void;
            impactOccurred: (style: "light" | "medium" | "heavy") => void;
          };
        };
      };
    }
  ).Telegram?.WebApp;

  if (!tg?.HapticFeedback) return;
  if (rarity === "Secret" || rarity === "Mythic" || rarity === "Legendary") {
    tg.HapticFeedback.notificationOccurred("success");
  } else {
    tg.HapticFeedback.impactOccurred("medium");
  }
}

export function ContainerOpenModal({ containerRarity, result, onSellNpc, onClose }: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"opening" | "reveal">("opening");
  const [imgFailed, setImgFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const droppedRarity = result.user_car.model.rarity;
  const boxStyle = RARITY_STYLE[containerRarity];
  const style = RARITY_STYLE[droppedRarity];

  useEffect(() => {
    if (phase !== "opening") return;
    const cancelSound = playContainerOpening();
    const timer = setTimeout(() => setPhase("reveal"), 1800);
    return () => {
      cancelSound();
      clearTimeout(timer);
    };
  }, [phase]);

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

  const finalCv = effectiveCarCv(result.user_car);
  const npcPrice = effectiveNpcPrice(result.user_car);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
    >
      {phase === "reveal" && (
        <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-40" />
      )}

      {phase === "opening" ? (
        <div className="relative z-50 flex w-full max-w-xs flex-col items-center text-center">
          <motion.div
            animate={{
              rotate: [0, -7, 7, -10, 10, -12, 12, 0],
              scale: [1, 1.05, 1.02, 1.1, 1.06, 1.16, 1.22],
            }}
            transition={{ duration: 1.75, ease: "easeInOut" }}
            className={`relative flex h-40 w-40 items-center justify-center overflow-hidden rounded-3xl border-2 ${boxStyle.border} bg-gradient-to-br ${boxStyle.glow} shadow-2xl`}
          >
            <motion.div
              animate={{ opacity: [0.25, 0.85, 0.4, 1] }}
              transition={{ duration: 1.75 }}
              className="absolute inset-0 rounded-3xl bg-white/10 blur-md"
            />
            {!imgFailed ? (
              <img
                src={containerImageUrl(containerRarity)}
                alt={containerRarity}
                onError={() => setImgFailed(true)}
                className="relative z-10 h-32 w-32 object-contain drop-shadow-lg"
              />
            ) : (
              <Package className={`relative z-10 h-16 w-16 ${boxStyle.text}`} />
            )}
          </motion.div>

          <div className="mt-5 text-sm font-bold text-white">
            {t("open.opening", { rarity: containerRarity })}
          </div>
          <div className="mt-3 h-1.5 w-48 overflow-hidden rounded-full bg-slate-800">
            <motion.div
              initial={{ width: "0%" }}
              animate={{ width: "100%" }}
              transition={{ duration: 1.75, ease: "easeInOut" }}
              className="h-full rounded-full bg-blue-500"
            />
          </div>

          <button
            onClick={() => setPhase("reveal")}
            className="mt-5 text-xs text-slate-400 underline hover:text-white"
          >
            {t("common.skip")}
          </button>
        </div>
      ) : (
        <motion.div
          initial={{ scale: 0.65, opacity: 0, y: 24 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 280, damping: 20 }}
          className={`relative z-50 w-full max-w-sm rounded-3xl border-2 ${style.border} bg-slate-900 p-5 text-center shadow-2xl`}
        >
          {result.is_secret_from_mythic && (
            <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-yellow-500/20 px-3 py-1 text-xs font-bold text-yellow-300">
              <Sparkles className="h-3.5 w-3.5" /> SECRET!
            </div>
          )}
          <div className="mb-3">
            <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${style.badge}`}>
              {droppedRarity}
            </span>
          </div>
          <CarArtwork
            slug={result.user_car.model.image_slug}
            rarity={droppedRarity}
            bodyType={result.user_car.model.body_type}
            alt={result.user_car.model.model}
            className="aspect-[16/10] w-full"
          />
          <h3 className="mt-4 text-lg font-bold text-white">
            {result.user_car.model.brand} {result.user_car.model.model}
          </h3>
          <div className="flex justify-center">
            <CarStatsBadges car={result.user_car} />
          </div>
          <p className="mt-2 text-xs text-slate-400">
            {t("open.value")}: <b className="text-emerald-400">{fmtMoney(finalCv)}</b>
            {finalCv !== result.user_car.model.cv && (
              <span className="ml-1.5 text-[11px] text-slate-500 line-through">
                {fmtMoney(result.user_car.model.cv)}
              </span>
            )}
          </p>

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button
              onClick={onSellNpc}
              className="rounded-xl border border-rose-500/40 bg-rose-950/40 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-900/50"
            >
              {t("open.sell_npc", { amount: fmtMoney(npcPrice) })}
            </button>
            <button
              onClick={onClose}
              className="rounded-xl bg-blue-600 py-2.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              {t("open.to_garage")}
            </button>
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
