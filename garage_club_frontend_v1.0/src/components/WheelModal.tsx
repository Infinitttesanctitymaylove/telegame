import { useEffect, useRef, useState } from "react";
import { X, Sparkles, Gift } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { playWheelTick, playWheelWin } from "../sound";
import { WheelSpinResponse, WheelStatusResponse } from "../types";
import { CarArtwork } from "./CarArtwork";

interface Props {
  initialStatus: WheelStatusResponse | null;
  onClose: () => void;
  onSpun: (nextStatus: WheelStatusResponse) => void;
  onToast: (msg: string) => void;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function sectorPath(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

export function WheelModal({ initialStatus, onClose, onSpun, onToast }: Props) {
  const [status, setStatus] = useState<WheelStatusResponse | null>(initialStatus);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [lastWin, setLastWin] = useState<WheelSpinResponse | null>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    if (!status) {
      apiRequest<WheelStatusResponse>("/wheel")
        .then(setStatus)
        .catch((e) => onToast((e as Error).message));
    }
  }, [status, onToast]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const spin = async () => {
    if (!status || spinning || status.spins_left <= 0) return;
    setSpinning(true);
    setLastWin(null);

    try {
      const res = await apiRequest<WheelSpinResponse>("/wheel/spin", { method: "POST" });
      const count = status.sectors.length || 8;
      const sliceDeg = 360 / count;
      const sectorCenter = res.sector_index * sliceDeg + sliceDeg / 2;
      const jitter = (Math.random() - 0.5) * (sliceDeg * 0.45);
      const targetMod = (360 - ((sectorCenter + jitter + 360) % 360)) % 360;
      const curMod = ((rotation % 360) + 360) % 360;
      const delta = (targetMod - curMod + 360) % 360;
      const nextRotation = rotation + 360 * 5 + delta;

      setRotation(nextRotation);

      // Schedule decelerating ticks across 4.2s spin
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      const totalTicks = 28;
      for (let i = 0; i < totalTicks; i++) {
        const progress = i / totalTicks;
        const delayMs = Math.round(Math.pow(progress, 1.9) * 3950);
        const tid = window.setTimeout(() => playWheelTick(), delayMs);
        timersRef.current.push(tid);
      }

      const endTimer = window.setTimeout(() => {
        setSpinning(false);
        setLastWin(res);
        playWheelWin(Boolean(res.dropped_car));
        const updated: WheelStatusResponse = {
          ...status,
          spins_left: res.spins_left,
          spins_used: status.daily_limit - res.spins_left,
        };
        setStatus(updated);
        onSpun(updated);
      }, 4200);
      timersRef.current.push(endTimer);
    } catch (e) {
      setSpinning(false);
      onToast((e as Error).message);
    }
  };

  const sectors = status?.sectors ?? [];
  const sliceDeg = sectors.length > 0 ? 360 / sectors.length : 45;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="flex items-center gap-1.5 text-base font-bold text-white">
              <Gift className="h-4 w-4 text-amber-400" /> Колесо наград
            </h3>
            {status && (
              <div className="mt-0.5 text-[11px] text-slate-400">
                Осталось попыток сегодня: <b className="text-white">{status.spins_left}/{status.daily_limit}</b>
              </div>
            )}
          </div>
          <button
            disabled={spinning}
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {status?.is_newbie_week && (
          <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            <span className="flex items-center gap-1.5 font-semibold">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Неделя новичка: 3 спина/день и ×1.5 к наградам!
            </span>
            <span className="shrink-0 font-bold text-amber-300">
              {status.newbie_days_left} дн.
            </span>
          </div>
        )}

        {/* Wheel SVG */}
        <div className="relative mx-auto mt-4 flex h-72 w-72 items-center justify-center">
          {/* Top Pointer */}
          <div className="pointer-events-none absolute -top-2 left-1/2 z-20 -translate-x-1/2">
            <div className="h-0 w-0 border-l-[11px] border-r-[11px] border-t-[20px] border-l-transparent border-r-transparent border-t-amber-400 drop-shadow-[0_2px_6px_rgba(251,191,36,0.7)]" />
          </div>

          <div
            className="h-full w-full rounded-full p-1 ring-4 ring-slate-700/80 shadow-[0_0_35px_rgba(37,99,235,0.25)]"
            style={{
              transform: `rotate(${rotation}deg)`,
              transition: spinning
                ? "transform 4.2s cubic-bezier(0.15, 0.85, 0.12, 1)"
                : "none",
            }}
          >
            <svg viewBox="0 0 240 240" className="h-full w-full">
              {sectors.map((s, i) => {
                const start = i * sliceDeg;
                const end = (i + 1) * sliceDeg;
                const mid = start + sliceDeg / 2;
                const textPos = polarToCartesian(120, 120, 78, mid);
                return (
                  <g key={s.id}>
                    <path
                      d={sectorPath(120, 120, 118, start, end)}
                      fill={s.color}
                      stroke="#0f172a"
                      strokeWidth="2"
                    />
                    <text
                      x={textPos.x}
                      y={textPos.y}
                      fill="#f8fafc"
                      fontSize="10"
                      fontWeight="700"
                      textAnchor="middle"
                      dominantBaseline="middle"
                      transform={`rotate(${mid}, ${textPos.x}, ${textPos.y})`}
                    >
                      {s.type === "CONTAINER" ? `📦 ${s.label}` : s.label}
                    </text>
                  </g>
                );
              })}
              <circle cx="120" cy="120" r="22" fill="#0f172a" stroke="#38bdf8" strokeWidth="3" />
              <text
                x="120"
                y="121"
                fill="#e2e8f0"
                fontSize="9"
                fontWeight="800"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                CLUB
              </text>
            </svg>
          </div>
        </div>

        {/* Reward Result */}
        {lastWin && (
          <div className="mt-4 rounded-2xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-center">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Выигрыш получен!
            </div>
            {lastWin.dropped_car ? (
              <div className="mt-2">
                <span
                  className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold ${
                    RARITY_STYLE[lastWin.dropped_car.rarity].badge
                  }`}
                >
                  {lastWin.dropped_car.rarity}
                </span>
                <CarArtwork
                  slug={lastWin.dropped_car.image_slug}
                  rarity={lastWin.dropped_car.rarity}
                  bodyType={lastWin.dropped_car.body_type}
                  alt={lastWin.dropped_car.model}
                  className="mx-auto mt-2 aspect-[16/10] w-full max-w-[240px]"
                />
                <div className="mt-2 text-sm font-bold text-white">
                  {lastWin.dropped_car.brand} {lastWin.dropped_car.model}
                </div>
                <div className="text-xs text-emerald-400">
                  Стоимость: {fmtMoney(lastWin.dropped_car.cv)}
                </div>
              </div>
            ) : (
              <div className="mt-1 text-xl font-extrabold text-white">
                {lastWin.sector.label}
              </div>
            )}
          </div>
        )}

        <button
          disabled={spinning || !status || status.spins_left <= 0}
          onClick={spin}
          className="mt-4 w-full rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 py-3 text-sm font-bold text-slate-950 shadow-lg transition hover:brightness-110 active:scale-[0.99] disabled:from-slate-800 disabled:to-slate-800 disabled:text-slate-500"
        >
          {spinning
            ? "Крутим колесо..."
            : status && status.spins_left > 0
            ? `Крутить (${status.spins_left} ост.)`
            : "Попытки на сегодня закончились"}
        </button>
      </div>
    </div>
  );
}
