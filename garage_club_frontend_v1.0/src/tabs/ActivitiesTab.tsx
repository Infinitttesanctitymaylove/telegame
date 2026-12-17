import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Flame,
  Gauge,
  Lock,
  Siren,
  Timer,
  Trophy,
} from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney } from "../constants";
import { playCoin, playSubTabSwitch } from "../sound";
import { PassResponse, QuestsResponse } from "../types";
import { TabIntroHint } from "../components/TabIntroHint";
import {
  DragShiftGame,
  NightChaseGame,
  ReactionTestGame,
  TurboCrashGame,
} from "../components/ArcadeGames";

interface Props {
  initialSubTab?: "games" | "quests" | "pass";
  subTabTick?: number;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

type ActiveGameKey = null | "drag" | "crash" | "chase" | "reaction";

export function ActivitiesTab({
  initialSubTab = "games",
  subTabTick = 0,
  onRefreshDashboard,
  onToast,
}: Props) {
  const [subTab, setSubTab] = useState<"games" | "quests" | "pass">(initialSubTab);
  const [activeGame, setActiveGame] = useState<ActiveGameKey>(null);

  // Quests & Pass
  const [quests, setQuests] = useState<QuestsResponse | null>(null);
  const [passData, setPassData] = useState<PassResponse | null>(null);

  const loadQuests = () => {
    apiRequest<QuestsResponse>("/quests").then(setQuests).catch(() => {});
  };

  const loadPass = () => {
    apiRequest<PassResponse>("/pass").then(setPassData).catch(() => {});
  };

  useEffect(() => {
    if (subTabTick > 0) {
      setSubTab(initialSubTab);
      setActiveGame(null);
    }
  }, [initialSubTab, subTabTick]);

  useEffect(() => {
    if (subTab === "quests") loadQuests();
    if (subTab === "pass") loadPass();
  }, [subTab]);

  const claimQuest = async (code: string) => {
    try {
      await apiRequest(`/quests/${code}/claim`, { method: "POST" });
      playCoin();
      onToast("Награда получена");
      loadQuests();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const claimPass = async (level: number, track: "FREE" | "PREMIUM") => {
    try {
      await apiRequest("/pass/claim", {
        method: "POST",
        body: JSON.stringify({ level, track }),
      });
      playCoin();
      onToast(`Награда ${level} ур. (${track}) получена`);
      loadPass();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const formatReward = (r: PassResponse["rewards"][number]) => {
    if (r.reward_type === "CASH") return fmtMoney(r.reward_amount || 0);
    if (r.reward_type === "ENERGY") return `${r.reward_amount} энергии`;
    if (r.reward_type === "CONTAINER") return `${r.container_rarity}-контейнер`;
    if (r.reward_type === "SECRET_CAR") return "Сезонный Secret";
    return "Косметика";
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-[#141417] p-1">
        {(
          [
            ["games", "Игры"],
            ["quests", "Задания"],
            ["pass", "Season Pass"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => {
              if (subTab !== key) playSubTabSwitch();
              setSubTab(key);
            }}
            className={`rounded-full py-2 text-xs font-bold transition ${
              subTab === key
                ? "bg-amber-400 text-black shadow"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* GAMES HUB & ACTIVE MINI-GAMES */}
      {subTab === "games" && (
        <div className="space-y-3">
          {activeGame === "drag" && (
            <DragShiftGame
              onBack={() => setActiveGame(null)}
              onRefreshDashboard={onRefreshDashboard}
              onToast={onToast}
            />
          )}

          {activeGame === "crash" && (
            <TurboCrashGame
              onBack={() => setActiveGame(null)}
              onRefreshDashboard={onRefreshDashboard}
              onToast={onToast}
            />
          )}

          {activeGame === "chase" && (
            <NightChaseGame
              onBack={() => setActiveGame(null)}
              onRefreshDashboard={onRefreshDashboard}
              onToast={onToast}
            />
          )}

          {activeGame === "reaction" && (
            <ReactionTestGame onBack={() => setActiveGame(null)} />
          )}

          {activeGame === null && (
            <>
              <TabIntroHint
                storageKey="games"
                text="Гоняй на своих авто в Дрэге и Ночной погоне, чтобы фармить деньги, или испытай удачу в Разгоне до отсечки."
              />
              <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => {
                  playSubTabSwitch();
                  setActiveGame("drag");
                }}
                className="flex flex-col justify-between rounded-3xl border border-amber-500/35 bg-gradient-to-br from-amber-950/30 via-[#141417] to-[#141417] p-3.5 text-left transition hover:border-amber-400 active:scale-[0.98]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/15 text-amber-400">
                      <Gauge className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      10 ⚡
                    </span>
                  </div>
                  <div className="mt-2.5 text-sm font-extrabold text-white">Дрэг-шифт</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                    Выбери своё авто и переключай передачи в золотой зоне.
                  </p>
                </div>
                <div className="mt-3 text-[11px] font-bold text-amber-300">Играть →</div>
              </button>

              <button
                onClick={() => {
                  playSubTabSwitch();
                  setActiveGame("crash");
                }}
                className="flex flex-col justify-between rounded-3xl border border-rose-500/35 bg-gradient-to-br from-rose-950/30 via-[#141417] to-[#141417] p-3.5 text-left transition hover:border-rose-400 active:scale-[0.98]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                      <Flame className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                      от $1k
                    </span>
                  </div>
                  <div className="mt-2.5 text-sm font-extrabold text-white">Разгон до отсечки</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                    Множитель растёт до ×25. Забери выигрыш до взрыва!
                  </p>
                </div>
                <div className="mt-3 text-[11px] font-bold text-rose-300">Играть →</div>
              </button>

              <button
                onClick={() => {
                  playSubTabSwitch();
                  setActiveGame("chase");
                }}
                className="flex flex-col justify-between rounded-3xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/25 via-[#141417] to-[#141417] p-3.5 text-left transition hover:border-emerald-400 active:scale-[0.98]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                      <Siren className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      5 ⚡
                    </span>
                  </div>
                  <div className="mt-2.5 text-sm font-extrabold text-white">Ночная погоня</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                    5 развилок на своём авто: выбирай маршрут и забери куш!
                  </p>
                </div>
                <div className="mt-3 text-[11px] font-bold text-emerald-300">Играть →</div>
              </button>

              <button
                onClick={() => {
                  playSubTabSwitch();
                  setActiveGame("reaction");
                }}
                className="flex flex-col justify-between rounded-3xl border border-white/10 bg-[#141417] p-3.5 text-left transition hover:border-amber-400/50 active:scale-[0.98]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-amber-300">
                      <Timer className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                      Free
                    </span>
                  </div>
                  <div className="mt-2.5 text-sm font-extrabold text-white">
                    Проверь реакцию
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                    Старт по светофору F1. Замерь время в миллисекундах!
                  </p>
                </div>
                <div className="mt-3 text-[11px] font-bold text-zinc-300">Замерить →</div>
              </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* QUESTS */}
      {subTab === "quests" && quests && (
        <div className="space-y-4">
          <TabIntroHint
            storageKey="quests"
            text="Выполняй ежедневные и еженедельные задания — за закрытие всех сразу дают бонусную энергию ⚡."
          />
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-200">Ежедневные</h3>
              <button
                disabled={quests.daily_bonus_claimed}
                onClick={() => claimQuest("daily_all_bonus")}
                className="rounded-lg bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-300 disabled:opacity-40"
              >
                {quests.daily_bonus_claimed ? "Бонус получен" : "Забрать +15 энергии"}
              </button>
            </div>
            {quests.daily.map((q) => (
              <div key={q.code} className="rounded-2xl border border-white/10 bg-[#141417] p-3">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-white">{q.title}</div>
                    {q.description && (
                      <div className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                        {q.description}
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 font-bold text-amber-300">+{q.xp} XP</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-zinc-400">
                    {q.progress}/{q.target}
                  </span>
                  <button
                    disabled={q.claimed || q.progress < q.target}
                    onClick={() => claimQuest(q.code)}
                    className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-extrabold text-black disabled:bg-zinc-800 disabled:text-zinc-500"
                  >
                    {q.claimed ? "Готово" : "Забрать"}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-200">Еженедельные</h3>
              <button
                disabled={quests.weekly_bonus_claimed}
                onClick={() => claimQuest("weekly_all_bonus")}
                className="rounded-lg bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-300 disabled:opacity-40"
              >
                {quests.weekly_bonus_claimed ? "Бонус получен" : "Забрать +40 энергии"}
              </button>
            </div>
            {quests.weekly.map((q) => (
              <div key={q.code} className="rounded-2xl border border-white/10 bg-[#141417] p-3">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-white">{q.title}</div>
                    {q.description && (
                      <div className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                        {q.description}
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 font-bold text-amber-300">+{q.xp} XP</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-zinc-400">
                    {q.progress}/{q.target}
                  </span>
                  <button
                    disabled={q.claimed || q.progress < q.target}
                    onClick={() => claimQuest(q.code)}
                    className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-extrabold text-black disabled:bg-zinc-800 disabled:text-zinc-500"
                  >
                    {q.claimed ? "Готово" : "Забрать"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SEASON PASS */}
      {subTab === "pass" && passData && (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-[#141417] p-3.5">
            <div>
              <div className="text-xs text-zinc-400">Сезон {passData.season_number}</div>
              <div className="text-base font-bold text-white">
                Уровень {passData.level} · {passData.season_xp} XP
              </div>
            </div>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                passData.has_premium_pass
                  ? "bg-amber-400/20 text-amber-300"
                  : "bg-zinc-800 text-zinc-400"
              }`}
            >
              {passData.has_premium_pass ? "PREMIUM" : "FREE"}
            </span>
          </div>

          <div className="space-y-2">
            {Array.from({ length: 30 }, (_, i) => i + 1).map((lvl) => {
              const freeR = passData.rewards.find((r) => r.level === lvl && r.track === "FREE");
              const premR = passData.rewards.find((r) => r.level === lvl && r.track === "PREMIUM");
              const unlocked = passData.level >= lvl;

              return (
                <div
                  key={lvl}
                  className="grid grid-cols-[40px_1fr_1fr] items-center gap-2 rounded-xl border border-white/10 bg-[#141417] p-2 text-xs"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 font-bold text-zinc-200">
                    {lvl}
                  </div>
                  {[freeR, premR].map((r, idx) => {
                    if (!r) return <div key={idx} />;
                    const isPrem = r.track === "PREMIUM";
                    const canClaim = unlocked && !r.claimed && (!isPrem || passData.has_premium_pass);
                    return (
                      <button
                        key={r.track}
                        disabled={!canClaim}
                        onClick={() => claimPass(lvl, r.track)}
                        className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-left text-[11px] ${
                          r.claimed
                            ? "border-emerald-800/50 bg-emerald-950/30 text-emerald-400"
                            : canClaim
                            ? "border-amber-400 bg-amber-400/15 font-semibold text-amber-200"
                            : isPrem
                            ? "border-amber-900/40 bg-[#09090b] text-zinc-400"
                            : "border-white/10 bg-[#09090b] text-zinc-400"
                        }`}
                      >
                        <span className="truncate">{formatReward(r)}</span>
                        {r.claimed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : isPrem && !passData.has_premium_pass ? (
                          <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500/70" />
                        ) : (
                          <Trophy className="h-3.5 w-3.5 shrink-0 opacity-40" />
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
