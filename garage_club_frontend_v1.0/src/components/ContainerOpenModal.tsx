import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Package, Sparkles } from "lucide-react";
import { fmtMoney, RARITY_STYLE } from "../constants";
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

const PARTICLE_COLORS: Record<CarRarity, string[]> = {
  Common: ["#94a3b8", "#cbd5e1", "#e2e8f0"],
  Uncommon: ["#34d399", "#10b981", "#a7f3d0"],
  Rare: ["#60a5fa", "#3b82f6", "#bfdbfe"],
  Epic: ["#c084fc", "#a855f7", "#e9d5ff"],
  Legendary: ["#fbbf24", "#f59e0b", "#fef08a"],
  Mythic: ["#fb7185", "#f43f5e", "#fecdd3"],
  Secret: ["#fde047", "#facc15", "#818cf8", "#ffffff"],
};

export function ContainerOpenModal({ containerRarity, result, onSellNpc, onClose }: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"opening" | "reveal">("opening");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const droppedRarity = result.user_car.model.rarity;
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

    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const colors = PARTICLE_COLORS[droppedRarity];
    const count =
      droppedRarity === "Secret"
        ? 120
        : droppedRarity === "Mythic" || droppedRarity === "Legendary"
        ? 80
        : 45;

    const particles = Array.from({ length: count }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * 8;
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        size: 2.5 + Math.random() * 4.5,
        color: colors[Math.floor(Math.random() * colors.length)],
        alpha: 1,
        decay: 0.012 + Math.random() * 0.014,
      };
    });

    let rafId = 0;
    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of particles) {
        if (p.alpha <= 0) continue;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.14;
        p.vx *= 0.985;
        p.alpha = Math.max(0, p.alpha - p.decay);
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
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
            className={`relative flex h-36 w-36 items-center justify-center rounded-3xl border-2 ${style.border} bg-gradient-to-br ${style.glow} shadow-2xl`}
          >
            <motion.div
              animate={{ opacity: [0.25, 0.85, 0.4, 1] }}
              transition={{ duration: 1.75 }}
              className="absolute inset-0 rounded-3xl bg-white/10 blur-md"
            />
            <Package className={`relative z-10 h-16 w-16 ${style.text}`} />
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
