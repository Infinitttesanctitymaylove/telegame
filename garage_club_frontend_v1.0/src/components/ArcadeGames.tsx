import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Flame,
  Gauge,
  Navigation,
  ShieldAlert,
  Siren,
  Timer,
  Trophy,
  Zap,
} from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import {
  playCoin,
  playQuizCorrect,
  playQuizWrong,
  playSubTabSwitch,
  playWheelWin,
} from "../sound";
import { CarRarity, UserCarOut } from "../types";
import { CarArtwork } from "./CarArtwork";
import { CarStatsBadges, effectiveCarCv } from "./CarStatsBadges";

interface GameProps {
  onBack: () => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

function GameHeader({
  title,
  subtitle,
  onBack,
  disabled,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <button
        disabled={disabled}
        onClick={() => {
          playSubTabSwitch();
          onBack();
        }}
        className="flex items-center gap-1.5 rounded-full border border-white/10 bg-[#141417] px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-zinc-800 disabled:opacity-40"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Все игры
      </button>
      <div className="text-right">
        <div className="text-sm font-extrabold text-white">{title}</div>
        {subtitle && <div className="text-[10px] text-zinc-400">{subtitle}</div>}
      </div>
    </div>
  );
}

// ==================== 1. DRAG SHIFT ====================

type ShiftGrade = "PERFECT" | "GOOD" | "MISS";

export function DragShiftGame({ onBack, onRefreshDashboard, onToast }: GameProps) {
  const [cars, setCars] = useState<UserCarOut[]>([]);
  const [selectedCarId, setSelectedCarId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"pick" | "racing" | "result">("pick");
  const [busy, setBusy] = useState(false);

  const [raceCarLabel, setRaceCarLabel] = useState("");
  const [gear, setGear] = useState(1);
  const [rpm, setRpm] = useState(12);
  const [grades, setGrades] = useState<ShiftGrade[]>([]);
  const [lastGrade, setLastGrade] = useState<ShiftGrade | null>(null);
  const [result, setResult] = useState<{
    won: boolean;
    score: number;
    cash_reward: number;
    xp_gained: number;
  } | null>(null);

  const rafRef = useRef<number | null>(null);
  const rpmRef = useRef(12);
  const lastTsRef = useRef(0);
  const gearRef = useRef(1);
  const gradesRef = useRef<ShiftGrade[]>([]);
  const sessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    apiRequest<UserCarOut[]>("/garage?sort=cv_desc")
      .then((list) => {
        setCars(list.slice(0, 12));
        if (list.length > 0) setSelectedCarId(list[0].id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const finishRace = async (finalGrades: ShiftGrade[]) => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const sid = sessionIdRef.current;
    if (!sid) return;
    setBusy(true);
    try {
      const perfects = finalGrades.filter((g) => g === "PERFECT").length;
      const goods = finalGrades.filter((g) => g === "GOOD").length;
      const misses = finalGrades.filter((g) => g === "MISS").length;
      const res = await apiRequest<{
        won: boolean;
        score: number;
        cash_reward: number;
        xp_gained: number;
      }>(`/games/drag/${sid}/finish`, {
        method: "POST",
        body: JSON.stringify({ perfects, goods, misses }),
      });
      setResult(res);
      setPhase("result");
      if (res.won) {
        playWheelWin(true);
      } else {
        playCoin();
      }
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
      setPhase("pick");
    } finally {
      setBusy(false);
    }
  };

  const startLoop = () => {
    lastTsRef.current = performance.now();
    const step = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;
      const speed = 38 + gearRef.current * 8.5;
      rpmRef.current += speed * dt;

      if (rpmRef.current >= 100) {
        playQuizWrong();
        const nextGrades: ShiftGrade[] = [...gradesRef.current, "MISS"];
        gradesRef.current = nextGrades;
        setGrades(nextGrades);
        setLastGrade("MISS");
        if (nextGrades.length >= 5) {
          finishRace(nextGrades);
          return;
        }
        gearRef.current += 1;
        setGear(gearRef.current);
        rpmRef.current = 18;
      }

      setRpm(rpmRef.current);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  };

  const startRace = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        session_id: string;
        car_label: string;
      }>("/games/drag/start", {
        method: "POST",
        body: JSON.stringify({ car_id: selectedCarId }),
      });
      playSubTabSwitch();
      sessionIdRef.current = res.session_id;
      setRaceCarLabel(res.car_label);
      gearRef.current = 1;
      rpmRef.current = 12;
      gradesRef.current = [];
      setGear(1);
      setRpm(12);
      setGrades([]);
      setLastGrade(null);
      setResult(null);
      setPhase("racing");
      onRefreshDashboard();
      startLoop();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleShift = () => {
    if (phase !== "racing" || busy) return;
    const cur = rpmRef.current;
    let grade: ShiftGrade = "MISS";
    if (cur >= 76 && cur <= 89) {
      grade = "PERFECT";
      playQuizCorrect();
    } else if (cur >= 63 && cur <= 96) {
      grade = "GOOD";
      playSubTabSwitch();
    } else {
      grade = "MISS";
      playQuizWrong();
    }

    const nextGrades = [...gradesRef.current, grade];
    gradesRef.current = nextGrades;
    setGrades(nextGrades);
    setLastGrade(grade);

    if (nextGrades.length >= 5) {
      finishRace(nextGrades);
      return;
    }

    gearRef.current += 1;
    setGear(gearRef.current);
    rpmRef.current = 16;
    setRpm(16);
  };

  return (
    <div className="space-y-3">
      <GameHeader
        title="Дрэг-шифт"
        subtitle="5 передач · 10 ⚡"
        onBack={onBack}
        disabled={phase === "racing"}
      />

      {phase === "pick" && (
        <div className="space-y-3">
          <div className="rounded-3xl border border-amber-500/30 bg-[#141417] p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Gauge className="h-4 w-4 text-amber-400" />
              Выбери авто для заезда
            </div>
            <p className="mt-1 text-[11px] text-zinc-400">
              Чем выше редкость машины и точнее переключения в золотой зоне, тем больше приз и XP.
            </p>

            {cars.length === 0 ? (
              <div className="mt-3 rounded-2xl border border-white/10 bg-[#09090b] p-3 text-xs text-zinc-300">
                Гараж пока пуст — поедешь на <b className="text-amber-300">Учебном корче</b> (Common).
              </div>
            ) : (
              <div className="mt-3 grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-0.5">
                {cars.map((car) => {
                  const active = selectedCarId === car.id;
                  const st = RARITY_STYLE[car.model.rarity];
                  return (
                    <button
                      key={car.id}
                      onClick={() => {
                        playSubTabSwitch();
                        setSelectedCarId(car.id);
                      }}
                      className={`rounded-2xl border p-2 text-left transition ${
                        active
                          ? "border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/50"
                          : "border-white/10 bg-[#09090b] hover:border-white/20"
                      }`}
                    >
                      <CarArtwork
                        slug={car.model.image_slug}
                        rarity={car.model.rarity}
                        bodyType={car.model.body_type}
                        alt={car.model.model}
                        className="aspect-[16/10] w-full"
                      />
                      <div className="mt-1.5 truncate text-[11px] font-bold text-white">
                        {car.model.brand} {car.model.model}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px]">
                        <span className={st.text}>{car.model.rarity}</span>
                        <span className="font-semibold text-emerald-400">
                          {fmtMoney(effectiveCarCv(car))}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <button
              disabled={busy}
              onClick={startRace}
              className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-2xl bg-amber-400 py-3 text-xs font-extrabold text-black transition hover:bg-amber-300 active:scale-[0.98] disabled:opacity-50"
            >
              <Zap className="h-4 w-4 fill-black" />
              {busy ? "Запуск..." : "Старт заезда (10 ⚡)"}
            </button>
          </div>
        </div>
      )}

      {phase === "racing" && (
        <div className="rounded-3xl border border-amber-400/40 bg-[#141417] p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="truncate font-bold text-white">{raceCarLabel}</span>
            <span className="rounded-lg bg-amber-400/20 px-2 py-0.5 font-extrabold text-amber-300">
              Передача {gear} / 5
            </span>
          </div>

          <div className="mt-3 grid grid-cols-5 gap-1.5">
            {Array.from({ length: 5 }, (_, i) => {
              const g = grades[i];
              return (
                <div
                  key={i}
                  className={`rounded-lg py-1 text-center text-[10px] font-extrabold ${
                    g === "PERFECT"
                      ? "bg-amber-400 text-black"
                      : g === "GOOD"
                      ? "bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/40"
                      : g === "MISS"
                      ? "bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40"
                      : "bg-zinc-900 text-zinc-600"
                  }`}
                >
                  {g === "PERFECT" ? "ИДЕАЛ" : g === "GOOD" ? "НОРМ" : g === "MISS" ? "МИМО" : `${i + 1}`}
                </div>
              );
            })}
          </div>

          <div className="mt-5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
              <span className="text-zinc-400">Обороты (RPM)</span>
              <span className="tabular-nums text-amber-300">{Math.round(rpm * 85)} RPM</span>
            </div>

            <div className="relative h-10 w-full overflow-hidden rounded-2xl border border-white/15 bg-[#09090b]">
              <div
                className="absolute bottom-0 top-0 bg-emerald-500/20"
                style={{ left: "63%", width: "33%" }}
              />
              <div
                className="absolute bottom-0 top-0 border-x border-amber-400/80 bg-amber-400/35"
                style={{ left: "76%", width: "13%" }}
              />
              <div
                className="absolute bottom-0 top-0 bg-rose-600/45"
                style={{ left: "96%", width: "4%" }}
              />
              <div
                className="absolute bottom-0 left-0 top-0 bg-gradient-to-r from-zinc-500 via-amber-400 to-amber-300 opacity-75"
                style={{ width: `${Math.min(100, rpm)}%` }}
              />
              <div
                className="absolute bottom-0 top-0 w-1 bg-white shadow-[0_0_12px_#fff]"
                style={{ left: `calc(${Math.min(99, rpm)}% - 2px)` }}
              />
            </div>

            <div className="mt-2 h-5 text-center text-xs font-extrabold">
              {lastGrade === "PERFECT" && <span className="text-amber-300">ИДЕАЛЬНОЕ ПЕРЕКЛЮЧЕНИЕ!</span>}
              {lastGrade === "GOOD" && <span className="text-emerald-400">ХОРОШО!</span>}
              {lastGrade === "MISS" && <span className="text-rose-400">ПРОМАХ / ОТСЕЧКА!</span>}
            </div>
          </div>

          <button
            onPointerDown={handleShift}
            className="mt-4 w-full rounded-2xl bg-amber-400 py-5 text-base font-black uppercase tracking-wider text-black shadow-[0_0_24px_rgba(245,183,39,0.3)] active:scale-[0.97]"
          >
            ПЕРЕКЛЮЧИТЬ!
          </button>
        </div>
      )}

      {phase === "result" && result && (
        <div className="rounded-3xl border border-amber-400/40 bg-[#141417] p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-400">
            <Trophy className="h-6 w-6" />
          </div>
          <h3 className="mt-2 text-lg font-extrabold text-white">
            {result.won ? "Победа в заезде!" : "Финиш!"}
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            Точность переключений: <b className="text-amber-300">{result.score}%</b>
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-[#09090b] p-3">
              <div className="text-[11px] text-zinc-400">Награда</div>
              <div className="mt-0.5 text-base font-extrabold text-emerald-400">
                +{fmtMoney(result.cash_reward)}
              </div>
            </div>
            <div className="rounded-2xl bg-[#09090b] p-3">
              <div className="text-[11px] text-zinc-400">Опыт сезона</div>
              <div className="mt-0.5 text-base font-extrabold text-amber-300">
                +{result.xp_gained} XP
              </div>
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <button
              onClick={() => setPhase("pick")}
              className="flex-1 rounded-2xl border border-white/10 bg-[#09090b] py-3 text-xs font-bold text-white hover:bg-zinc-800"
            >
              Сменить авто
            </button>
            <button
              disabled={busy}
              onClick={startRace}
              className="flex-1 rounded-2xl bg-amber-400 py-3 text-xs font-extrabold text-black hover:bg-amber-300"
            >
              Ещё раз (10 ⚡)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== 2. TURBO CRASH ====================

const CRASH_PRESETS = [1_000, 5_000, 10_000, 25_000, 50_000];

export function TurboCrashGame({ onBack, onRefreshDashboard, onToast }: GameProps) {
  const [betInput, setBetInput] = useState("5000");
  const [status, setStatus] = useState<"idle" | "running" | "won" | "crashed">("idle");
  const [busy, setBusy] = useState(false);

  const [mult, setMult] = useState(1.0);
  const [activeBet, setActiveBet] = useState(0);
  const [crashPoint, setCrashPoint] = useState<number | null>(null);
  const [payout, setPayout] = useState(0);

  const sessionIdRef = useRef<string | null>(null);
  const startMsRef = useRef(0);
  const rateRef = useRef(0.14);
  const maxMultRef = useRef(25.0);
  const rafRef = useRef<number | null>(null);
  const pollRef = useRef<number | null>(null);

  const stopTimers = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopTimers();
  }, []);

  const startCrash = async () => {
    const bet = Math.floor(Number(betInput) || 0);
    if (bet < 1_000) {
      onToast("Минимальная ставка: $1 000");
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        session_id: string;
        bet_amount: number;
        rate: number;
        max_mult: number;
      }>("/games/crash/start", {
        method: "POST",
        body: JSON.stringify({ bet_amount: bet }),
      });

      playSubTabSwitch();
      sessionIdRef.current = res.session_id;
      rateRef.current = res.rate;
      maxMultRef.current = res.max_mult;
      startMsRef.current = performance.now();
      setActiveBet(res.bet_amount);
      setMult(1.0);
      setCrashPoint(null);
      setPayout(0);
      setStatus("running");
      onRefreshDashboard();

      const animate = (now: number) => {
        const elapsed = Math.max(0, (now - startMsRef.current) / 1000);
        const cur = Math.min(maxMultRef.current, Math.exp(rateRef.current * elapsed));
        setMult(Number(cur.toFixed(2)));
        rafRef.current = requestAnimationFrame(animate);
      };
      rafRef.current = requestAnimationFrame(animate);

      pollRef.current = window.setInterval(async () => {
        const sid = sessionIdRef.current;
        if (!sid) return;
        try {
          const st = await apiRequest<{
            crashed: boolean;
            crash_point?: number;
          }>(`/games/crash/${sid}/status`);
          if (st.crashed) {
            stopTimers();
            playQuizWrong();
            setCrashPoint(st.crash_point ?? 1.0);
            setMult(st.crash_point ?? 1.0);
            setStatus("crashed");
          }
        } catch {
          // ignore transient poll error
        }
      }, 450);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCashout = async () => {
    const sid = sessionIdRef.current;
    if (!sid || status !== "running" || busy) return;
    setBusy(true);
    stopTimers();
    try {
      const res = await apiRequest<{
        crashed: boolean;
        multiplier: number;
        crash_point: number;
        payout: number;
      }>(`/games/crash/${sid}/cashout`, { method: "POST" });

      if (res.crashed) {
        playQuizWrong();
        setCrashPoint(res.crash_point);
        setMult(res.crash_point);
        setStatus("crashed");
        onToast(`Мотор взорвался на ×${res.crash_point.toFixed(2)}!`);
      } else {
        playCoin();
        setMult(res.multiplier);
        setCrashPoint(res.crash_point);
        setPayout(res.payout);
        setStatus("won");
        onToast(`Забрано ${fmtMoney(res.payout)} (×${res.multiplier.toFixed(2)})!`);
        onRefreshDashboard();
      }
    } catch (e) {
      onToast((e as Error).message);
      setStatus("idle");
    } finally {
      setBusy(false);
    }
  };

  const betNum = Math.floor(Number(betInput) || 0);
  const heatPct = Math.min(100, ((mult - 1) / 6) * 100);

  return (
    <div className="space-y-3">
      <GameHeader
        title="Разгон до отсечки"
        subtitle="Успей забрать до взрыва"
        onBack={onBack}
        disabled={status === "running"}
      />

      <div
        className={`rounded-3xl border p-5 text-center transition ${
          status === "crashed"
            ? "border-rose-500/60 bg-gradient-to-b from-rose-950/40 via-[#141417] to-[#141417]"
            : status === "won"
            ? "border-emerald-500/60 bg-gradient-to-b from-emerald-950/35 via-[#141417] to-[#141417]"
            : "border-amber-400/40 bg-gradient-to-b from-amber-950/25 via-[#141417] to-[#141417]"
        }`}
      >
        <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-zinc-400">
          <Flame
            className={`h-4 w-4 ${
              status === "crashed"
                ? "text-rose-500"
                : status === "running"
                ? "animate-pulse text-amber-400"
                : "text-zinc-500"
            }`}
          />
          {status === "idle"
            ? "Диностенд готов"
            : status === "running"
            ? "Двигатель на разгоне..."
            : status === "won"
            ? `Успел! Отсечка была на ×${crashPoint?.toFixed(2)}`
            : "ДВИГАТЕЛЬ ВЗОРВАЛСЯ!"}
        </div>

        <div
          className={`mt-2 text-5xl font-black tabular-nums tracking-tight ${
            status === "crashed"
              ? "text-rose-400"
              : status === "won"
              ? "text-emerald-400"
              : "text-amber-300"
          }`}
        >
          ×{mult.toFixed(2)}
        </div>

        {status === "won" && (
          <div className="mt-2 text-sm font-extrabold text-emerald-400">
            Выигрыш: +{fmtMoney(payout)}
          </div>
        )}

        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-zinc-900">
          <div
            className={`h-full transition-all duration-100 ${
              status === "crashed"
                ? "bg-rose-500"
                : "bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500"
            }`}
            style={{ width: `${status === "idle" ? 0 : Math.max(8, heatPct)}%` }}
          />
        </div>
      </div>

      {status === "running" ? (
        <button
          disabled={busy}
          onClick={handleCashout}
          className="w-full rounded-2xl bg-emerald-500 py-5 text-base font-black text-black shadow-[0_0_24px_rgba(16,185,129,0.35)] active:scale-[0.98] disabled:opacity-60"
        >
          ЗАБРАТЬ {fmtMoney(Math.round(activeBet * mult))}
        </button>
      ) : (
        <div className="space-y-3 rounded-3xl border border-white/10 bg-[#141417] p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-zinc-300">Ставка ($)</span>
            <span className="text-[11px] text-zinc-500">$1 000 – $250 000</span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {CRASH_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setBetInput(String(p))}
                className={`rounded-xl py-2 text-[11px] font-bold transition ${
                  betNum === p
                    ? "bg-amber-400 text-black"
                    : "bg-[#09090b] text-zinc-300 ring-1 ring-white/10 hover:bg-zinc-800"
                }`}
              >
                ${p / 1000}k
              </button>
            ))}
          </div>

          <input
            type="number"
            min={1000}
            max={250000}
            step={500}
            value={betInput}
            onChange={(e) => setBetInput(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-[#09090b] px-3 py-2.5 text-sm font-bold text-white focus:border-amber-400 focus:outline-none"
          />

          <button
            disabled={busy || betNum < 1_000}
            onClick={startCrash}
            className="w-full rounded-2xl bg-amber-400 py-3.5 text-sm font-extrabold text-black hover:bg-amber-300 active:scale-[0.98] disabled:opacity-45"
          >
            {busy ? "Старт..." : `Поставить ${fmtMoney(betNum)} и разогнать`}
          </button>
        </div>
      )}
    </div>
  );
}

// ==================== 3. NIGHT CHASE (НОЧНАЯ ПОГОНЯ) ====================

interface ChaseRouteOption {
  id: string;
  title: string;
  hint: string;
  chance: number;
  tag: string;
  bonus_mult: number;
}

interface ChaseCarInfo {
  label: string;
  rarity: CarRarity;
  body_type: string;
  year: number;
  mileage_tier: string;
  docs_tier: string;
  image_slug: string;
  cv: number;
}

export function NightChaseGame({ onBack, onRefreshDashboard, onToast }: GameProps) {
  const [cars, setCars] = useState<UserCarOut[]>([]);
  const [selectedCarId, setSelectedCarId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"pick" | "chasing" | "escaped" | "caught">("pick");
  const [busy, setBusy] = useState(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [activeCar, setActiveCar] = useState<ChaseCarInfo | null>(null);
  const [stage, setStage] = useState(1);
  const [maxStages, setMaxStages] = useState(5);
  const [bank, setBank] = useState(0);
  const [canClaim, setCanClaim] = useState(false);
  const [routes, setRoutes] = useState<ChaseRouteOption[]>([]);
  const [lastEvent, setLastEvent] = useState<string | null>(null);
  const [finalReward, setFinalReward] = useState<{ cash: number; xp: number; full: boolean } | null>(
    null
  );

  useEffect(() => {
    apiRequest<UserCarOut[]>("/garage?sort=cv_desc")
      .then((list) => {
        setCars(list.slice(0, 16));
        if (list.length > 0) setSelectedCarId(list[0].id);
      })
      .catch(() => {});
  }, []);

  const startChase = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        session_id: string;
        car: ChaseCarInfo;
        stage: number;
        max_stages: number;
        bank: number;
        can_claim: boolean;
        routes: ChaseRouteOption[];
      }>("/games/chase/start", {
        method: "POST",
        body: JSON.stringify({ car_id: selectedCarId }),
      });
      playSubTabSwitch();
      setSessionId(res.session_id);
      setActiveCar(res.car);
      setStage(res.stage);
      setMaxStages(res.max_stages);
      setBank(res.bank);
      setCanClaim(res.can_claim);
      setRoutes(res.routes);
      setLastEvent(null);
      setFinalReward(null);
      setPhase("chasing");
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chooseRoute = async (routeId: string) => {
    if (!sessionId || busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        escaped: boolean;
        finished: boolean;
        full_escape?: boolean;
        route_title: string;
        stage_cleared: number;
        next_stage?: number;
        bank: number;
        xp_gained?: number;
        can_claim: boolean;
        next_routes: ChaseRouteOption[];
      }>(`/games/chase/${sessionId}/choose`, {
        method: "POST",
        body: JSON.stringify({ route_id: routeId }),
      });

      if (!res.escaped) {
        playQuizWrong();
        setBank(0);
        setCanClaim(false);
        setLastEvent(`Попался на маршруте «${res.route_title}»! Машина цела, но куш сгорел.`);
        setFinalReward({ cash: 0, xp: res.xp_gained ?? 25, full: false });
        setPhase("caught");
        onRefreshDashboard();
        return;
      }

      if (res.finished && res.full_escape) {
        playWheelWin(true);
        setBank(res.bank);
        setFinalReward({ cash: res.bank, xp: res.xp_gained ?? 150, full: true });
        setLastEvent(`Оторвался через «${res.route_title}» — полный уход 5/5!`);
        setPhase("escaped");
        onRefreshDashboard();
        return;
      }

      playQuizCorrect();
      setBank(res.bank);
      setStage(res.next_stage ?? stage + 1);
      setCanClaim(res.can_claim);
      setRoutes(res.next_routes);
      setLastEvent(`Проскочил «${res.route_title}»! Куш вырос до ${fmtMoney(res.bank)}`);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const claimAndEscape = async () => {
    if (!sessionId || busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ cash_reward: number; xp_gained: number }>(
        `/games/chase/${sessionId}/claim`,
        { method: "POST" }
      );
      playCoin();
      setFinalReward({ cash: res.cash_reward, xp: res.xp_gained, full: false });
      setLastEvent("Ты вовремя свернул в гараж и сохранил весь куш!");
      setPhase("escaped");
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <GameHeader
        title="Ночная погоня"
        subtitle="5 развилок · 5 ⚡"
        onBack={onBack}
        disabled={phase === "chasing" && busy}
      />

      {phase === "pick" && (
        <div className="rounded-3xl border border-amber-500/30 bg-[#141417] p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Siren className="h-4 w-4 text-rose-400" />
            Выбери авто для ночной погони
          </div>
          <p className="mt-1 text-[11px] leading-snug text-zinc-400">
            Пройди до 5 развилок, уходя от погони. Кузов, пробег и документы влияют на шанс ухода на
            каждом маршруте. Машина в безопасности — рискуешь только накопленным кушем!
          </p>

          {cars.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-white/10 bg-[#09090b] p-3 text-xs text-zinc-300">
              Гараж пуст — выезжаем на <b className="text-amber-300">Учебном корче</b> (Sedan).
            </div>
          ) : (
            <div className="mt-3 grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-0.5">
              {cars.map((car) => {
                const active = selectedCarId === car.id;
                return (
                  <button
                    key={car.id}
                    onClick={() => {
                      playSubTabSwitch();
                      setSelectedCarId(car.id);
                    }}
                    className={`rounded-2xl border p-2 text-left transition ${
                      active
                        ? "border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/50"
                        : "border-white/10 bg-[#09090b] hover:border-white/20"
                    }`}
                  >
                    <CarArtwork
                      slug={car.model.image_slug}
                      rarity={car.model.rarity}
                      bodyType={car.model.body_type}
                      alt={car.model.model}
                      className="aspect-[16/10] w-full"
                    />
                    <div className="mt-1.5 truncate text-[11px] font-bold text-white">
                      {car.model.brand} {car.model.model}
                    </div>
                    <div className="text-[10px] text-amber-300/90">{car.model.body_type}</div>
                    <CarStatsBadges car={car} compact />
                  </button>
                );
              })}
            </div>
          )}

          <button
            disabled={busy}
            onClick={startChase}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-2xl bg-amber-400 py-3 text-xs font-extrabold text-black transition hover:bg-amber-300 active:scale-[0.98] disabled:opacity-50"
          >
            <Zap className="h-4 w-4 fill-black" />
            {busy ? "Выезжаем..." : "Начать погоню (5 ⚡)"}
          </button>
        </div>
      )}

      {phase === "chasing" && activeCar && (
        <div className="space-y-3">
          {/* Status + Progress */}
          <div className="rounded-3xl border border-amber-400/35 bg-[#141417] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-extrabold text-white">{activeCar.label}</div>
                <div className="text-[10px] text-zinc-400">
                  {activeCar.body_type} · {activeCar.year} · {activeCar.rarity}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[10px] text-zinc-400">Куш на кону</div>
                <div className="text-base font-black text-emerald-400">{fmtMoney(bank)}</div>
              </div>
            </div>

            {/* 5 Stage Progress Pills */}
            <div className="mt-3 grid grid-cols-5 gap-1.5">
              {Array.from({ length: maxStages }, (_, idx) => {
                const sNum = idx + 1;
                const done = sNum < stage;
                const cur = sNum === stage;
                return (
                  <div
                    key={sNum}
                    className={`rounded-lg py-1 text-center text-[10px] font-extrabold ${
                      done
                        ? "bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/40"
                        : cur
                        ? "bg-amber-400 text-black"
                        : "bg-[#09090b] text-zinc-600"
                    }`}
                  >
                    {done ? "✓" : `${sNum}/${maxStages}`}
                  </div>
                );
              })}
            </div>

            {lastEvent && (
              <div className="mt-2.5 rounded-xl bg-emerald-950/40 px-3 py-1.5 text-[11px] font-semibold text-emerald-300">
                {lastEvent}
              </div>
            )}
          </div>

          {/* 3 Route Cards */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 px-1 text-xs font-bold text-zinc-300">
              <Navigation className="h-3.5 w-3.5 text-amber-400" />
              Развилка {stage} из {maxStages} — куда сворачиваем?
            </div>

            {routes.map((r) => {
              const chanceCls =
                r.chance >= 78
                  ? "bg-emerald-500/20 text-emerald-300 ring-emerald-500/40"
                  : r.chance >= 58
                  ? "bg-amber-400/20 text-amber-300 ring-amber-400/40"
                  : "bg-rose-500/20 text-rose-300 ring-rose-500/40";

              return (
                <button
                  key={r.id}
                  disabled={busy}
                  onClick={() => chooseRoute(r.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#141417] p-3.5 text-left transition hover:border-amber-400/60 active:scale-[0.98] disabled:opacity-50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-extrabold text-white">{r.title}</span>
                      {r.bonus_mult > 1.05 && (
                        <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-black text-amber-300">
                          +{Math.round((r.bonus_mult - 1) * 100)}%
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">{r.hint}</div>
                    <div className="mt-1 text-[10px] font-semibold text-amber-200/90">{r.tag}</div>
                  </div>

                  <div
                    className={`shrink-0 rounded-xl px-2.5 py-2 text-center ring-1 ${chanceCls}`}
                  >
                    <div className="text-sm font-black tabular-nums">{r.chance}%</div>
                    <div className="text-[9px] font-semibold opacity-80">шанс</div>
                  </div>
                </button>
              );
            })}
          </div>

          {canClaim && bank > 0 && (
            <button
              disabled={busy}
              onClick={claimAndEscape}
              className="w-full rounded-2xl bg-emerald-500 py-3.5 text-xs font-extrabold text-black shadow-[0_0_20px_rgba(16,185,129,0.25)] hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-50"
            >
              Свернуть в гараж и забрать {fmtMoney(bank)} + 80 XP
            </button>
          )}
        </div>
      )}

      {(phase === "escaped" || phase === "caught") && finalReward && (
        <div
          className={`rounded-3xl border p-5 text-center ${
            phase === "escaped"
              ? "border-emerald-500/50 bg-[#141417]"
              : "border-rose-500/50 bg-[#141417]"
          }`}
        >
          <div
            className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${
              phase === "escaped"
                ? "bg-emerald-500/20 text-emerald-400"
                : "bg-rose-500/20 text-rose-400"
            }`}
          >
            {phase === "escaped" ? (
              <Trophy className="h-6 w-6" />
            ) : (
              <ShieldAlert className="h-6 w-6" />
            )}
          </div>
          <h3 className="mt-2 text-lg font-extrabold text-white">
            {phase === "escaped"
              ? finalReward.full
                ? "Чистый уход 5/5!"
                : "Успешно скрылся!"
              : "Перехвачен!"}
          </h3>
          {lastEvent && <p className="mt-1 text-xs text-zinc-400">{lastEvent}</p>}

          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-[#09090b] p-3">
              <div className="text-[11px] text-zinc-400">Куш</div>
              <div
                className={`mt-0.5 text-base font-extrabold ${
                  finalReward.cash > 0 ? "text-emerald-400" : "text-zinc-500"
                }`}
              >
                {finalReward.cash > 0 ? `+${fmtMoney(finalReward.cash)}` : "$0"}
              </div>
            </div>
            <div className="rounded-2xl bg-[#09090b] p-3">
              <div className="text-[11px] text-zinc-400">Опыт сезона</div>
              <div className="mt-0.5 text-base font-extrabold text-amber-300">
                +{finalReward.xp} XP
              </div>
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <button
              onClick={() => setPhase("pick")}
              className="flex-1 rounded-2xl border border-white/10 bg-[#09090b] py-3 text-xs font-bold text-white hover:bg-zinc-800"
            >
              Сменить авто
            </button>
            <button
              disabled={busy}
              onClick={startChase}
              className="flex-1 rounded-2xl bg-amber-400 py-3 text-xs font-extrabold text-black hover:bg-amber-300"
            >
              Ещё раз (5 ⚡)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== 4. REACTION TEST (FREE) ====================

interface ReactionFriendRecord {
  rank: number;
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  best_ms: number;
  is_self: boolean;
}

export function ReactionTestGame({ onBack }: { onBack: () => void }) {
  const [stage, setStage] = useState<"idle" | "lights" | "go" | "done" | "false_start">("idle");
  const [litCount, setLitCount] = useState(0);
  const [ms, setMs] = useState<number | null>(null);
  const [bestMs, setBestMs] = useState<number | null>(() => {
    const saved = Number(localStorage.getItem("gc_reaction_best_ms") || "0");
    return saved > 0 ? saved : null;
  });
  const [history, setHistory] = useState<number[]>([]);
  const [friendsBoard, setFriendsBoard] = useState<ReactionFriendRecord[]>([]);
  const [friendsCount, setFriendsCount] = useState(0);

  const goTimeRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  const loadFriendsBoard = () => {
    apiRequest<{
      my_best_ms: number | null;
      friends_count: number;
      leaderboard: ReactionFriendRecord[];
    }>("/games/reaction/friends")
      .then((res) => {
        setFriendsBoard(res.leaderboard);
        setFriendsCount(res.friends_count);
        if (res.my_best_ms !== null) {
          setBestMs((prev) => {
            const next = prev === null ? res.my_best_ms! : Math.min(prev, res.my_best_ms!);
            localStorage.setItem("gc_reaction_best_ms", String(next));
            return next;
          });
        }
      })
      .catch(() => {});
  };

  const clearAllTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  };

  useEffect(() => {
    loadFriendsBoard();
    return () => clearAllTimers();
  }, []);

  const startTest = () => {
    clearAllTimers();
    playSubTabSwitch();
    setStage("lights");
    setLitCount(0);
    setMs(null);

    for (let i = 1; i <= 5; i++) {
      const tid = window.setTimeout(() => {
        setLitCount(i);
      }, i * 500);
      timersRef.current.push(tid);
    }

    const randomDelay = 2500 + 1100 + Math.floor(Math.random() * 2500);
    const goTid = window.setTimeout(() => {
      setLitCount(0);
      setStage("go");
      goTimeRef.current = performance.now();
    }, randomDelay);
    timersRef.current.push(goTid);
  };

  const handleTap = () => {
    if (stage === "idle" || stage === "done" || stage === "false_start") {
      startTest();
      return;
    }
    if (stage === "lights") {
      clearAllTimers();
      playQuizWrong();
      setStage("false_start");
      return;
    }
    if (stage === "go") {
      const delta = Math.max(50, Math.round(performance.now() - goTimeRef.current));
      playQuizCorrect();
      setMs(delta);
      setStage("done");
      setHistory((prev) => [delta, ...prev].slice(0, 5));
      if (bestMs === null || delta < bestMs) {
        setBestMs(delta);
        localStorage.setItem("gc_reaction_best_ms", String(delta));
      }
      apiRequest<{ best_ms: number }>("/games/reaction/record", {
        method: "POST",
        body: JSON.stringify({ ms: delta }),
      })
        .then(() => loadFriendsBoard())
        .catch(() => {});
    }
  };

  const ratingLabel = (val: number) => {
    if (val < 190) return "Пилот Формулы-1 🏆";
    if (val < 245) return "Профи дрэга 🔥";
    if (val < 320) return "Хороший старт ⚡";
    return "Прогрей резину 🚗";
  };

  return (
    <div className="space-y-3">
      <GameHeader title="Проверь свою реакцию" subtitle="Бесплатно · Светофор F1" onBack={onBack} />

      <div className="rounded-3xl border border-white/10 bg-[#141417] p-4">
        <div className="grid grid-cols-5 gap-2 rounded-2xl border border-white/10 bg-[#09090b] p-3">
          {Array.from({ length: 5 }, (_, idx) => {
            const isOn = idx < litCount;
            return (
              <div key={idx} className="flex flex-col items-center gap-1.5 py-1">
                <div
                  className={`h-9 w-9 rounded-full border transition-all duration-100 ${
                    isOn
                      ? "border-rose-400 bg-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.85)]"
                      : stage === "go"
                      ? "border-emerald-400/60 bg-emerald-500/20"
                      : "border-zinc-800 bg-zinc-900"
                  }`}
                />
              </div>
            );
          })}
        </div>

        <button
          onPointerDown={handleTap}
          className={`mt-4 flex h-44 w-full flex-col items-center justify-center rounded-2xl border text-center transition active:scale-[0.98] ${
            stage === "go"
              ? "border-emerald-400 bg-emerald-500 text-black shadow-[0_0_30px_rgba(16,185,129,0.4)]"
              : stage === "false_start"
              ? "border-rose-500/60 bg-rose-950/50 text-rose-300"
              : stage === "lights"
              ? "border-amber-400/40 bg-[#09090b] text-amber-300"
              : "border-amber-400/50 bg-gradient-to-b from-amber-500/15 to-[#09090b] text-white"
          }`}
        >
          {stage === "idle" && (
            <>
              <Timer className="h-8 w-8 text-amber-400" />
              <div className="mt-2 text-base font-extrabold">Нажми, чтобы начать</div>
              <div className="mt-1 text-xs text-zinc-400">
                Жми мгновенно, как только погаснут 5 красных огней
              </div>
            </>
          )}
          {stage === "lights" && (
            <>
              <div className="text-lg font-black uppercase tracking-wider">ЖДИ...</div>
              <div className="mt-1 text-xs text-zinc-400">Не жми раньше времени!</div>
            </>
          )}
          {stage === "go" && (
            <div className="text-3xl font-black uppercase tracking-wider">ГАЗ! ЖМИ!</div>
          )}
          {stage === "false_start" && (
            <>
              <div className="text-xl font-black uppercase">Фальстарт!</div>
              <div className="mt-1 text-xs text-rose-200/80">Нажми ещё раз, чтобы повторить</div>
            </>
          )}
          {stage === "done" && ms !== null && (
            <>
              <div className="text-4xl font-black tabular-nums text-amber-300">{ms} мс</div>
              <div className="mt-1 text-xs font-bold text-white">{ratingLabel(ms)}</div>
              <div className="mt-2 text-[11px] text-zinc-400">Нажми ещё раз для новой попытки</div>
            </>
          )}
        </button>

        <div className="mt-3 flex items-center justify-between rounded-2xl bg-[#09090b] px-3.5 py-2.5 text-xs">
          <span className="text-zinc-400">Личный рекорд</span>
          <span className="font-extrabold text-amber-300">
            {bestMs !== null ? `${bestMs} мс` : "—"}
          </span>
        </div>

        {history.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {history.map((val, i) => (
              <span
                key={i}
                className="rounded-lg border border-white/10 bg-[#09090b] px-2 py-1 text-[11px] font-semibold tabular-nums text-zinc-300"
              >
                {val} мс
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Friends Reaction Records */}
      <div className="rounded-3xl border border-white/10 bg-[#141417] p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Trophy className="h-4 w-4 text-amber-400" />
            Рекорды друзей
          </div>
          <span className="text-[10px] text-zinc-500">
            {friendsCount > 0 ? `Друзей: ${friendsCount}` : "Ты + друзья"}
          </span>
        </div>

        {friendsBoard.length === 0 ? (
          <div className="rounded-2xl bg-[#09090b] py-5 text-center text-xs text-zinc-500">
            Сделай первый замер, чтобы попасть в таблицу рекордов!
          </div>
        ) : (
          <div className="space-y-1.5">
            {friendsBoard.map((item) => (
              <div
                key={item.user_id}
                className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs ${
                  item.is_self
                    ? "border-amber-400/50 bg-amber-500/10"
                    : "border-white/5 bg-[#09090b]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-extrabold ${
                      item.rank === 1
                        ? "bg-amber-400 text-black"
                        : item.rank === 2
                        ? "bg-zinc-300 text-black"
                        : item.rank === 3
                        ? "bg-amber-700 text-white"
                        : "bg-zinc-800 text-amber-400"
                    }`}
                  >
                    {item.rank}
                  </span>
                  {item.avatar_url ? (
                    <img
                      src={item.avatar_url}
                      alt={item.display_name}
                      className="h-7 w-7 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[11px] font-bold text-zinc-300">
                      {(item.display_name[0] || "?").toUpperCase()}
                    </div>
                  )}
                  <span className="truncate font-bold text-white">
                    {item.display_name}
                    {item.is_self && (
                      <span className="ml-1 text-[10px] font-semibold text-amber-300">(Ты)</span>
                    )}
                  </span>
                </div>

                <span className="shrink-0 font-extrabold tabular-nums text-amber-300">
                  {item.best_ms} мс
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
