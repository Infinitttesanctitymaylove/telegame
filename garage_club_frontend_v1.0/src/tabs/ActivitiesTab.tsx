import { useEffect, useState } from "react";
import { Timer, Zap, Trophy, CheckCircle2, Lock } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney } from "../constants";
import {
  playCoin,
  playQuizCorrect,
  playQuizWrong,
  playSubTabSwitch,
  playWheelWin,
} from "../sound";
import {
  MinigameAnswerResponse,
  MinigameQuestionOut,
  MinigameStartResponse,
  PassResponse,
  QuestsResponse,
} from "../types";
import { CarArtwork } from "../components/CarArtwork";

interface Props {
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

export function ActivitiesTab({ onRefreshDashboard, onToast }: Props) {
  const [subTab, setSubTab] = useState<"games" | "quests" | "pass">("games");

  // Minigame state
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [question, setQuestion] = useState<MinigameQuestionOut | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [rewardPreview, setRewardPreview] = useState<number | null>(null);
  const [timeLeft, setTimeLeft] = useState(7);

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
    if (subTab === "quests") loadQuests();
    if (subTab === "pass") loadPass();
  }, [subTab]);

  useEffect(() => {
    if (!question) return;
    const tick = () => {
      const diff = (new Date(question.expires_at).getTime() - Date.now()) / 1000;
      setTimeLeft(Math.max(0, Number(diff.toFixed(1))));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [question]);

  const startGame = async (mode: "GUESS_CAR" | "GUESS_PRICE") => {
    try {
      const res = await apiRequest<MinigameStartResponse>("/minigames/start", {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
      playSubTabSwitch();
      setSessionId(res.session_id);
      setQuestion(res.question);
      setCorrectCount(0);
      setRewardPreview(null);
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const answer = async (idx: number) => {
    if (!sessionId) return;
    try {
      const res = await apiRequest<MinigameAnswerResponse>(`/minigames/${sessionId}/answer`, {
        method: "POST",
        body: JSON.stringify({ option_index: idx }),
      });
      if (!res.correct) {
        playQuizWrong();
        onToast("Ошибка или время вышло! Попытка сгорела.");
        setSessionId(null);
        setQuestion(null);
        return;
      }
      if (res.finished && res.won_container) {
        playWheelWin(true);
        onToast(`Победа 11/11! Выигран ${res.won_container}-контейнер + ${res.xp_gained} XP`);
        setSessionId(null);
        setQuestion(null);
        onRefreshDashboard();
        return;
      }
      playQuizCorrect();
      setCorrectCount(res.correct_answers);
      setRewardPreview(res.reward_preview);
      setQuestion(res.next_question);
    } catch (e) {
      onToast((e as Error).message);
      setSessionId(null);
      setQuestion(null);
    }
  };

  const claimGame = async () => {
    if (!sessionId) return;
    try {
      const res = await apiRequest<{ cash_reward: number; xp_gained: number }>(
        `/minigames/${sessionId}/claim`,
        { method: "POST" }
      );
      playCoin();
      onToast(`Забрано ${fmtMoney(res.cash_reward)} + ${res.xp_gained} XP`);
      setSessionId(null);
      setQuestion(null);
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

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
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-1">
        {(
          [
            ["games", "Мини-игры"],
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
            className={`rounded-xl py-2 text-xs font-semibold transition ${
              subTab === key ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* MINIGAMES */}
      {subTab === "games" && (
        <div className="space-y-3">
          {!question ? (
            <>
              <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
                <h3 className="text-base font-bold text-white">Угадай автомобиль</h3>
                <p className="mt-1 text-xs text-slate-400">
                  7 секунд на вопрос. С 5-го ответа можно забрать $2 000–$8 000 + 200 XP. На 11-м — контейнер!
                </p>
                <button
                  onClick={() => startGame("GUESS_CAR")}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 text-xs font-semibold text-white hover:bg-blue-500"
                >
                  <Zap className="h-4 w-4" /> Играть (10 энергии)
                </button>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
                <h3 className="text-base font-bold text-white">Угадай стоимость</h3>
                <p className="mt-1 text-xs text-slate-400">
                  Угадывай ценовой диапазон (CV) модели из 4 вариантов. Те же награды и 200 XP.
                </p>
                <button
                  onClick={() => startGame("GUESS_PRICE")}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Zap className="h-4 w-4" /> Играть (10 энергии)
                </button>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">
                  Вопрос {question.step} / 11 · Верно: {correctCount}
                </span>
                <span className={`flex items-center gap-1 font-bold ${timeLeft <= 2 ? "text-rose-400" : "text-amber-400"}`}>
                  <Timer className="h-4 w-4" /> {timeLeft.toFixed(1)}с
                </span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-amber-400 transition-all duration-100"
                  style={{ width: `${Math.min(100, (timeLeft / 7) * 100)}%` }}
                />
              </div>

              <CarArtwork
                slug={question.image_slug}
                rarity="Rare"
                alt="question car"
                className="mt-3 aspect-[16/10] w-full"
              />
              {question.car_label && (
                <div className="mt-2 text-center text-sm font-bold text-white">
                  {question.car_label}
                </div>
              )}

              <div className="mt-3 grid grid-cols-1 gap-2">
                {question.options.map((opt, idx) => (
                  <button
                    key={idx}
                    onClick={() => answer(idx)}
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-left text-xs font-medium text-white transition hover:border-blue-500 active:scale-[0.99]"
                  >
                    {opt}
                  </button>
                ))}
              </div>

              {rewardPreview && (
                <button
                  onClick={claimGame}
                  className="mt-3 w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  Забрать {fmtMoney(rewardPreview)} + 200 XP и выйти
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* QUESTS */}
      {subTab === "quests" && quests && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-200">Ежедневные</h3>
              <button
                disabled={quests.daily_bonus_claimed}
                onClick={() => claimQuest("daily_all_bonus")}
                className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-300 disabled:opacity-40"
              >
                {quests.daily_bonus_claimed ? "Бонус получен" : "Забрать +15 энергии"}
              </button>
            </div>
            {quests.daily.map((q) => (
              <div key={q.code} className="rounded-xl border border-slate-800 bg-slate-900 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{q.title}</span>
                  <span className="text-blue-400">+{q.xp} XP</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-blue-500"
                      style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {q.progress}/{q.target}
                  </span>
                  <button
                    disabled={q.claimed || q.progress < q.target}
                    onClick={() => claimQuest(q.code)}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white disabled:bg-slate-800 disabled:text-slate-500"
                  >
                    {q.claimed ? "Готово" : "Забрать"}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-200">Еженедельные</h3>
              <button
                disabled={quests.weekly_bonus_claimed}
                onClick={() => claimQuest("weekly_all_bonus")}
                className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-300 disabled:opacity-40"
              >
                {quests.weekly_bonus_claimed ? "Бонус получен" : "Забрать +40 энергии"}
              </button>
            </div>
            {quests.weekly.map((q) => (
              <div key={q.code} className="rounded-xl border border-slate-800 bg-slate-900 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{q.title}</span>
                  <span className="text-blue-400">+{q.xp} XP</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-indigo-500"
                      style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {q.progress}/{q.target}
                  </span>
                  <button
                    disabled={q.claimed || q.progress < q.target}
                    onClick={() => claimQuest(q.code)}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white disabled:bg-slate-800 disabled:text-slate-500"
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
          <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
            <div>
              <div className="text-xs text-slate-400">Сезон {passData.season_number}</div>
              <div className="text-base font-bold text-white">
                Уровень {passData.level} · {passData.season_xp} XP
              </div>
            </div>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                passData.has_premium_pass
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-slate-800 text-slate-400"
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
                  className="grid grid-cols-[40px_1fr_1fr] items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2 text-xs"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 font-bold text-slate-200">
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
                            ? "border-blue-500 bg-blue-950/40 text-white"
                            : isPrem
                            ? "border-amber-900/40 bg-slate-950 text-slate-400"
                            : "border-slate-800 bg-slate-950 text-slate-400"
                        }`}
                      >
                        <span className="truncate">{formatReward(r)}</span>
                        {r.claimed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : isPrem && !passData.has_premium_pass ? (
                          <Lock className="h-3 w-3 shrink-0 text-amber-500/70" />
                        ) : (
                          <Trophy className="h-3 w-3 shrink-0 opacity-40" />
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
