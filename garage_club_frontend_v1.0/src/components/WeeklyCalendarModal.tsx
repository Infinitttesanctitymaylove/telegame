import { useEffect, useState } from "react";
import { CalendarDays, Check, Clock, Package, Sparkles, X, Zap } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { playCoin, playSubTabSwitch, playWheelWin } from "../sound";
import { CarModelOut, CarRarity } from "../types";
import { emitFloatingReward } from "./FloatingRewards";
import { hapticReward, hapticTap } from "../haptics";

export interface WeeklyCalendarDay {
  day: number;
  cash: number;
  energy: number;
  container_rarity: CarRarity | null;
  claimed: boolean;
  is_today: boolean;
}

export interface WeeklyCalendarStatus {
  week_key: string;
  next_reset_at: string;
  claimed_days: number;
  can_claim_today: boolean;
  today_day_number: number | null;
  days: WeeklyCalendarDay[];
}

interface Props {
  initialStatus: WeeklyCalendarStatus | null;
  onClose: () => void;
  onClaimed: (next: WeeklyCalendarStatus) => void;
  onToast: (msg: string) => void;
}

function formatResetCountdown(iso?: string): string {
  if (!iso) return "";
  const diff = Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}д ${h}ч`;
  return `${h}ч ${m}м`;
}

export function WeeklyCalendarModal({ initialStatus, onClose, onClaimed, onToast }: Props) {
  const [status, setStatus] = useState<WeeklyCalendarStatus | null>(initialStatus);
  const [claiming, setClaiming] = useState(false);
  const [droppedCar, setDroppedCar] = useState<CarModelOut | null>(null);
  const [resetIn, setResetIn] = useState(() => formatResetCountdown(initialStatus?.next_reset_at));

  useEffect(() => {
    apiRequest<WeeklyCalendarStatus>("/calendar/weekly")
      .then((res) => {
        setStatus(res);
        setResetIn(formatResetCountdown(res.next_reset_at));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!status?.next_reset_at) return;
    setResetIn(formatResetCountdown(status.next_reset_at));
    const id = window.setInterval(() => {
      setResetIn(formatResetCountdown(status.next_reset_at));
    }, 30_000);
    return () => window.clearInterval(id);
  }, [status?.next_reset_at]);

  const handleClaim = async () => {
    if (claiming || !status?.can_claim_today) return;
    setClaiming(true);
    try {
      const res = await apiRequest<{
        day: number;
        cash: number;
        energy: number;
        container_rarity: CarRarity | null;
        dropped_car: CarModelOut | null;
        calendar: WeeklyCalendarStatus;
      }>("/calendar/weekly/claim", { method: "POST" });

      setStatus(res.calendar);
      onClaimed(res.calendar);

      if (res.dropped_car) {
        playWheelWin(true);
        hapticReward(true);
        emitFloatingReward(`🚗 ${res.dropped_car.brand} ${res.dropped_car.model}`, "car");
        if (res.energy > 0) {
          window.setTimeout(() => emitFloatingReward(`+${res.energy} ⚡`, "energy"), 180);
        }
        setDroppedCar(res.dropped_car);
        onToast(
          `День ${res.day}: ${res.dropped_car.brand} ${res.dropped_car.model} (${res.dropped_car.rarity}) + ${res.energy} ⚡!`
        );
      } else {
        playCoin();
        hapticReward(false);
        const parts: string[] = [];
        if (res.cash > 0) {
          parts.push(`+${fmtMoney(res.cash)}`);
          emitFloatingReward(`+${fmtMoney(res.cash)}`, "cash");
        }
        if (res.energy > 0) {
          parts.push(`+${res.energy} ⚡`);
          window.setTimeout(() => emitFloatingReward(`+${res.energy} ⚡`, "energy"), 160);
        }
        onToast(`День ${res.day} получен: ${parts.join(" и ")}!`);
      }
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setClaiming(false);
    }
  };

  const firstSix = (status?.days ?? []).filter((d) => d.day <= 6);
  const daySeven = (status?.days ?? []).find((d) => d.day === 7);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-3 backdrop-blur-sm sm:items-center">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border border-amber-400/40 bg-gradient-to-b from-[#17171c] to-[#0e0e11] p-4 shadow-[0_0_50px_rgba(245,183,39,0.16)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-amber-400" />
              <h3 className="text-base font-extrabold text-white">Недельный календарь</h3>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
              <span>Забирай награды каждый день — обновляется в Пн</span>
              {resetIn && (
                <span className="inline-flex items-center gap-0.5 rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                  <Clock className="h-2.5 w-2.5" /> {resetIn}
                </span>
              )}
            </p>
          </div>
          <button
            onClick={() => {
              playSubTabSwitch(); hapticTap();
              onClose();
            }}
            className="rounded-xl border border-white/10 bg-[#1c1c22] p-1.5 text-zinc-400 transition hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Days 1..6 Grid */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          {firstSix.map((item) => {
            const rarStyle = item.container_rarity ? RARITY_STYLE[item.container_rarity] : null;
            return (
              <div
                key={item.day}
                className={`relative flex flex-col justify-between rounded-2xl border p-2.5 text-center transition ${
                  item.claimed
                    ? "border-emerald-800/60 bg-emerald-950/25"
                    : item.is_today
                    ? "border-amber-400 bg-amber-500/15 shadow-[0_0_16px_rgba(245,183,39,0.2)]"
                    : "border-white/10 bg-[#09090b]"
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className={item.is_today ? "text-amber-300" : "text-zinc-400"}>
                    День {item.day}
                  </span>
                  {item.claimed && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-400">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                  )}
                </div>

                <div className="my-2 space-y-1">
                  {item.container_rarity ? (
                    <div className="flex flex-col items-center gap-0.5">
                      <Package className={`h-5 w-5 ${rarStyle?.text ?? "text-amber-400"}`} />
                      <span className={`text-[11px] font-extrabold ${rarStyle?.text ?? "text-white"}`}>
                        {item.container_rarity}
                      </span>
                    </div>
                  ) : (
                    <div className="text-xs font-black text-emerald-400">
                      {fmtMoney(item.cash)}
                    </div>
                  )}

                  {item.energy > 0 && (
                    <div className="inline-flex items-center gap-0.5 rounded-md bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      +{item.energy}
                      <Zap className="h-2.5 w-2.5 fill-amber-300" />
                    </div>
                  )}
                </div>

                <div className="text-[9px] font-bold uppercase tracking-wider">
                  {item.claimed ? (
                    <span className="text-emerald-400">Получено</span>
                  ) : item.is_today ? (
                    <span className="text-amber-300">Доступно</span>
                  ) : (
                    <span className="text-zinc-600">Скоро</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Day 7 Grand Reward */}
        {daySeven && (
          <div
            className={`mt-2.5 flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
              daySeven.claimed
                ? "border-emerald-800/60 bg-emerald-950/25"
                : daySeven.is_today
                ? "border-amber-400 bg-gradient-to-r from-amber-500/25 via-amber-950/30 to-[#141417] shadow-[0_0_24px_rgba(245,183,39,0.22)]"
                : "border-amber-500/35 bg-gradient-to-r from-amber-950/25 via-[#141417] to-[#09090b]"
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
                <Sparkles className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
                  <span>День 7 · Супернаграда</span>
                  {daySeven.claimed && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                </div>
                <div className="mt-0.5 text-sm font-black text-white">
                  {daySeven.container_rarity}-кейс + {daySeven.energy} ⚡
                </div>
              </div>
            </div>
            <span className="shrink-0 rounded-xl bg-amber-400/20 px-2.5 py-1 text-[10px] font-extrabold text-amber-300 ring-1 ring-amber-400/40">
              {daySeven.claimed ? "Забрано ✓" : daySeven.is_today ? "Сегодня!" : `${status?.claimed_days ?? 0}/7`}
            </span>
          </div>
        )}

        {/* Dropped car showcase if just claimed a case */}
        {droppedCar && (
          <div className="mt-3 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3 text-center">
            <div className="text-[11px] font-bold text-amber-300">Выпал автомобиль из кейса!</div>
            <div className="mt-0.5 text-xs font-extrabold text-white">
              {droppedCar.brand} {droppedCar.model} ({droppedCar.rarity} · {fmtMoney(droppedCar.cv)})
            </div>
          </div>
        )}

        {/* Claim CTA */}
        <button
          disabled={!status?.can_claim_today || claiming}
          onClick={handleClaim}
          className="mt-4 w-full rounded-2xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-400 py-3.5 text-sm font-black text-black shadow-[0_0_24px_rgba(245,183,39,0.28)] transition hover:brightness-105 active:scale-[0.98] disabled:bg-zinc-800 disabled:from-zinc-800 disabled:via-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500 disabled:shadow-none"
        >
          {claiming
            ? "Забираем..."
            : status?.can_claim_today && status.today_day_number
            ? `Забрать награду Дня ${status.today_day_number}`
            : status && status.claimed_days >= 7
            ? "Все 7 дней получены! Ждём понедельника"
            : "Сегодняшняя награда уже получена ✓"}
        </button>
      </div>
    </div>
  );
}
