import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import {
  Bell,
  Zap,
  Wallet,
  Package,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Gift,
  Sparkles,
  Volume2,
  VolumeX,
  Star,
  MessageSquare,
  User,
  ClipboardCheck,
  Crown,
  CalendarDays,
  Compass,
  Check,
} from "lucide-react";
import { apiRequest } from "../api";
import { containerImageUrl, CONTAINERS, fmtMoney, RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { isSoundMuted, playCoin, playSubTabSwitch, playWheelWin, toggleSoundMuted } from "../sound";
import {
  CarModelOut,
  CarRarity,
  ChatMessageItem,
  DashboardResponse,
  OpenContainerResponse,
  QuestsResponse,
  TabKey,
  WheelStatusResponse,
} from "../types";
import { ContainerOpenModal } from "../components/ContainerOpenModal";
import { NotificationsModal } from "../components/NotificationsModal";
import { WheelModal } from "../components/WheelModal";
import { StarsShopModal } from "../components/StarsShopModal";
import { LanguageMenuButton } from "../components/LanguageMenuButton";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { emitFloatingReward } from "../components/FloatingRewards";
import { hapticImpact, hapticReward, hapticTap } from "../haptics";
import {
  WeeklyCalendarModal,
  WeeklyCalendarStatus,
} from "../components/WeeklyCalendarModal";

interface OnboardingStep {
  code: string;
  title: string;
  description: string;
  action_label: string;
  reward_label: string;
  completed: boolean;
  claimed: boolean;
  can_claim: boolean;
}

interface OnboardingStatus {
  completed_all: boolean;
  completed_count: number;
  total_steps: number;
  final_claimed: boolean;
  can_claim_final: boolean;
  final_reward_label: string;
  claimable_count: number;
  steps: OnboardingStep[];
}

interface Props {
  dashboard: DashboardResponse | null;
  achClaimableCount: number;
  onRefresh: () => void;
  onGoTab: (tab: TabKey) => void;
  onGoGames: () => void;
  onGoQuests: () => void;
  onGoPass: () => void;
  onOpenSelfProfile: () => void;
  onOpenChat: () => void;
  onToast: (msg: string) => void;
  onWheelStatusChange?: (status: WheelStatusResponse) => void;
}

function fmtCompactBalance(val: number): string {
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(1)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  return fmtMoney(val);
}

function ContainerThumb({ rarity }: { rarity: CarRarity }) {
  const [failed, setFailed] = useState(false);
  const st = RARITY_STYLE[rarity];

  if (failed) {
    return (
      <div className="my-1.5 flex h-24 w-full items-center justify-center rounded-xl bg-black/30">
        <Package className={`h-10 w-10 ${st.text}`} />
      </div>
    );
  }

  return (
    <div className="my-1.5 flex h-24 w-full items-center justify-center overflow-hidden rounded-xl bg-black/25 p-1">
      <img
        src={containerImageUrl(rarity)}
        alt={rarity}
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-contain drop-shadow-md"
      />
    </div>
  );
}

export function HomeTab({
  dashboard,
  achClaimableCount,
  onRefresh,
  onGoTab,
  onGoGames,
  onGoQuests,
  onGoPass,
  onOpenSelfProfile,
  onOpenChat,
  onToast,
  onWheelStatusChange,
}: Props) {
  const { t } = useI18n();
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [openedFrom, setOpenedFrom] = useState<CarRarity>("Common");
  const [openedPaymentMethod, setOpenedPaymentMethod] = useState<"CASH" | "ENERGY" | null>(null);
  const [dropResult, setDropResult] = useState<OpenContainerResponse | null>(null);
  const [showNotif, setShowNotif] = useState(false);
  const [showWheel, setShowWheel] = useState(false);
  const [showStarsShop, setShowStarsShop] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [wheelStatus, setWheelStatus] = useState<WheelStatusResponse | null>(null);
  const [calendarStatus, setCalendarStatus] = useState<WeeklyCalendarStatus | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingStatus | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(true);
  const [claimingStep, setClaimingStep] = useState<string | null>(null);
  const [questsData, setQuestsData] = useState<QuestsResponse | null>(null);
  const [muted, setMuted] = useState<boolean>(() => isSoundMuted());
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [recentMessages, setRecentMessages] = useState<ChatMessageItem[]>([]);

  const containersRef = useRef<HTMLDivElement | null>(null);
  const autoOpenedCalendarRef = useRef(false);

  const loadOnboarding = () => {
    apiRequest<OnboardingStatus>("/onboarding/status")
      .then(setOnboarding)
      .catch(() => {});
  };

  useEffect(() => {
    setAvatarFailed(false);
  }, [dashboard?.avatar_url]);

  useEffect(() => {
    apiRequest<WheelStatusResponse>("/wheel")
      .then((res) => {
        setWheelStatus(res);
        onWheelStatusChange?.(res);
      })
      .catch(() => {});
  }, [dashboard?.user_id, onWheelStatusChange]);

  useEffect(() => {
    apiRequest<WeeklyCalendarStatus>("/calendar/weekly")
      .then((res) => {
        setCalendarStatus(res);
        if (res.can_claim_today && !autoOpenedCalendarRef.current) {
          const seenKey = `gc_cal_auto_${res.week_key}_${res.today_day_number}`;
          try {
            if (sessionStorage.getItem(seenKey) !== "1") {
              sessionStorage.setItem(seenKey, "1");
              autoOpenedCalendarRef.current = true;
              setShowCalendar(true);
            }
          } catch {
            autoOpenedCalendarRef.current = true;
            setShowCalendar(true);
          }
        }
      })
      .catch(() => {});
  }, [dashboard?.user_id]);

  useEffect(() => {
    loadOnboarding();
  }, [dashboard?.user_id, dashboard?.balance, dashboard?.energy, dashboard?.season_xp]);

  useEffect(() => {
    apiRequest<QuestsResponse>("/quests")
      .then(setQuestsData)
      .catch(() => {});
  }, [dashboard?.user_id, dashboard?.season_xp, dashboard?.balance]);

  useEffect(() => {
    const loadPreviewChat = () => {
      apiRequest<ChatMessageItem[]>("/chat/messages?limit=10")
        .then((list) => {
          const now = Date.now();
          const valid = list.filter((m) => !m.expires_at || new Date(m.expires_at).getTime() > now);
          setRecentMessages(valid.slice(-5));
        })
        .catch(() => {});
    };
    loadPreviewChat();
    const id = setInterval(loadPreviewChat, 8000);
    return () => clearInterval(id);
  }, []);

  const handleToggleMute = () => {
    const next = toggleSoundMuted();
    setMuted(next);
    onToast(next ? t("home.sound_off") : t("home.sound_on"));
  };

  const openContainer = async (rarity: CarRarity, paymentMethod: "CASH" | "ENERGY") => {
    hapticImpact("light");
    const key = `${rarity}_${paymentMethod}`;
    setOpeningKey(key);
    setOpenedFrom(rarity);
    setOpenedPaymentMethod(paymentMethod);
    try {
      const res = await apiRequest<OpenContainerResponse>("/containers/open", {
        method: "POST",
        body: JSON.stringify({ rarity, payment_method: paymentMethod }),
      });
      setDropResult(res);
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setOpeningKey(null);
    }
  };

  const sellDroppedNpc = async () => {
    if (!dropResult) return;
    try {
      const res = await apiRequest<{ sold_for: number }>(
        `/garage/${dropResult.user_car.id}/sell-npc`,
        { method: "POST" }
      );
      playCoin();
      hapticReward(false);
      emitFloatingReward(`+${fmtMoney(res.sold_for)}`, "cash");
      onToast(t("home.sold_npc", { amount: fmtMoney(res.sold_for) }));
      setDropResult(null);
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const handleOnboardingGo = (stepCode: string) => {
    playSubTabSwitch();
            hapticTap();
    if (stepCode === "open_container") {
      containersRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (stepCode === "visit_garage") {
      onGoTab("garage");
    } else if (stepCode === "play_game") {
      onGoGames();
    } else if (stepCode === "spin_wheel") {
      setShowWheel(true);
    } else if (stepCode === "claim_quest") {
      onGoQuests();
    }
  };

  const claimOnboardingStep = async (stepCode: string) => {
    if (claimingStep) return;
    setClaimingStep(stepCode);
    try {
      const res = await apiRequest<{
        cash: number;
        energy: number;
        dropped_car: CarModelOut | null;
      }>(`/onboarding/${stepCode}/claim`, { method: "POST" });

      if (res.dropped_car) {
        playWheelWin(true);
        hapticReward(true);
        emitFloatingReward(`🚗 ${res.dropped_car.brand} ${res.dropped_car.model}`, "car");
        if (res.energy > 0) {
          window.setTimeout(() => emitFloatingReward(`+${res.energy} ⚡`, "energy"), 180);
        }
        onToast(
          `Путь новичка пройден! ${res.dropped_car.brand} ${res.dropped_car.model} (${res.dropped_car.rarity}) + ${res.energy} ⚡!`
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
          emitFloatingReward(`+${res.energy} ⚡`, "energy");
        }
        onToast(`Награда получена: ${parts.join(" и ")}!`);
      }
      loadOnboarding();
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setClaimingStep(null);
    }
  };

  if (!dashboard) {
    return <div className="py-12 text-center text-sm text-zinc-500">{t("common.loading")}</div>;
  }

  const levelProgress = (dashboard.season_xp % 1000) / 10;
  const profLvl = dashboard.profile_level ?? 1;
  const profCur = dashboard.profile_xp_current ?? 0;
  const profNext = dashboard.profile_xp_next ?? 60;
  const profPct =
    profLvl >= 100 ? 100 : profNext > 0 ? Math.min(100, Math.round((profCur / profNext) * 100)) : 0;

  const allQuests = questsData ? [...questsData.daily, ...questsData.weekly] : [];
  const totalQuests = allQuests.length;
  const doneQuests = allQuests.filter((q) => q.claimed || q.progress >= q.target).length;
  const claimableQuests = allQuests.filter((q) => !q.claimed && q.progress >= q.target).length;
  const questsPct = totalQuests > 0 ? Math.round((doneQuests / totalQuests) * 100) : 0;

  return (
    <div className="space-y-3.5">
      {/* Top Header Row 1: Avatar + Level | Bell / Sound / Language icons */}
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => {
            playSubTabSwitch();
            hapticTap();
            onOpenSelfProfile();
          }}
          className="flex min-w-0 items-center gap-2.5 text-left active:scale-[0.98]"
        >
          <div className="relative shrink-0">
            {dashboard.avatar_url && !avatarFailed ? (
              <img
                src={dashboard.avatar_url}
                alt={dashboard.display_name}
                onError={() => setAvatarFailed(true)}
                className="h-11 w-11 rounded-full border-2 border-white/20 object-cover"
              />
            ) : (
              <div className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-amber-400/50 bg-[#1a1a1f] text-amber-400">
                <User className="h-5 w-5" />
              </div>
            )}
            <span className="absolute -bottom-1 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-md bg-amber-400 px-1 text-[10px] font-black text-black shadow">
              {profLvl}
            </span>
            {achClaimableCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[#09090b]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-extrabold text-white">Уровень {profLvl}</div>
            <div className="mt-1 h-1 w-16 overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-amber-400 transition-all duration-500"
                style={{ width: `${profPct}%` }}
              />
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            onClick={() => {
              playSubTabSwitch();
            hapticTap();
              setShowNotif(true);
            }}
            title="Уведомления"
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-[#141417] text-zinc-300 hover:bg-zinc-800"
          >
            <Bell className="h-4 w-4" />
            {dashboard.unread_notifications > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                {dashboard.unread_notifications}
              </span>
            )}
          </button>

          <button
            onClick={handleToggleMute}
            title={muted ? t("home.sound_enable") : t("home.sound_disable")}
            className={`flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-[#141417] transition hover:bg-zinc-800 ${
              muted ? "text-zinc-500" : "text-amber-400"
            }`}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <LanguageMenuButton />
        </div>
      </div>

      {/* Top Header Row 2: Energy (+ regen hint) & Balance */}
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => {
            playSubTabSwitch();
            hapticTap();
            setShowStarsShop(true);
          }}
          className="flex min-w-0 items-center gap-2 rounded-full border border-white/10 bg-[#141417] px-3 py-2 text-left transition hover:border-amber-400/50 active:scale-[0.98]"
        >
          <span className="flex shrink-0 items-center gap-1 text-xs font-extrabold text-white">
            <Zap className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            <AnimatedNumber
              value={dashboard.energy}
              format={(n) => String(n)}
              upClassName="text-amber-300 scale-[1.12]"
              downClassName="text-rose-400 scale-[0.95]"
            />
          </span>
          <span className="truncate text-[10px] font-medium text-zinc-400">
            {t("home.energy_hint")
              .replace(/\s*·\s*без лимита/gi, "")
              .replace(/\s*·\s*unlimited/gi, "")}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-[#141417] px-3.5 py-2 text-xs font-extrabold text-white">
          <AnimatedNumber
            value={dashboard.balance}
            format={fmtCompactBalance}
            className="text-amber-400"
            upClassName="text-emerald-400 scale-[1.1]"
            downClassName="text-rose-400 scale-[0.95]"
          />
        </div>
      </div>

      {/* NEWBIE ONBOARDING PATH (auto-hides once final reward is claimed) */}
      {onboarding && !onboarding.completed_all && (
        <div className="rounded-3xl border border-amber-400/45 bg-gradient-to-b from-amber-500/12 via-[#141417] to-[#111114] p-3.5 shadow-[0_0_24px_rgba(245,183,39,0.1)]">
          <button
            onClick={() => {
              playSubTabSwitch();
            hapticTap();
              setOnboardingOpen((v) => !v);
            }}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
                <Compass className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                  <span>
                    Путь новичка · {onboarding.completed_count}/{onboarding.total_steps}
                  </span>
                  {onboarding.claimable_count > 0 && (
                    <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[9px] font-black text-white">
                      {onboarding.claimable_count}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-amber-200/80">
                  Финал: {onboarding.final_reward_label}
                </div>
              </div>
            </div>
            {onboardingOpen ? (
              <ChevronUp className="h-4 w-4 text-zinc-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-zinc-400" />
            )}
          </button>

          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-500"
              style={{
                width: `${Math.round((onboarding.completed_count / Math.max(1, onboarding.total_steps)) * 100)}%`,
              }}
            />
          </div>

          {onboardingOpen && (
            <div className="mt-3 space-y-2">
              {onboarding.steps.map((step) => (
                <div
                  key={step.code}
                  className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs ${
                    step.claimed
                      ? "border-emerald-900/50 bg-emerald-950/20"
                      : step.can_claim
                      ? "border-amber-400/70 bg-amber-500/15"
                      : "border-white/10 bg-[#09090b]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {step.claimed ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : null}
                      <span
                        className={`truncate font-bold ${
                          step.claimed ? "text-zinc-400 line-through" : "text-white"
                        }`}
                      >
                        {step.title}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">{step.description}</div>
                  </div>

                  <div className="shrink-0">
                    {step.claimed ? (
                      <span className="rounded-lg bg-emerald-950/70 px-2 py-1 text-[10px] font-bold text-emerald-400">
                        Готово
                      </span>
                    ) : step.can_claim ? (
                      <button
                        disabled={claimingStep !== null}
                        onClick={() => claimOnboardingStep(step.code)}
                        className="rounded-xl bg-amber-400 px-2.5 py-1.5 text-[11px] font-extrabold text-black hover:bg-amber-300 disabled:opacity-50"
                      >
                        {claimingStep === step.code ? "..." : step.reward_label}
                      </button>
                    ) : (
                      <button
                        onClick={() => handleOnboardingGo(step.code)}
                        className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-400/20"
                      >
                        {step.action_label} →
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {onboarding.can_claim_final && (
                <button
                  disabled={claimingStep !== null}
                  onClick={() => claimOnboardingStep("final_bonus")}
                  className="w-full rounded-2xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-300 py-3 text-xs font-black text-black shadow-[0_0_20px_rgba(245,183,39,0.3)] hover:brightness-105 active:scale-[0.98] disabled:opacity-50"
                >
                  {claimingStep === "final_bonus"
                    ? "Забираем..."
                    : `Забрать финальную награду: ${onboarding.final_reward_label}`}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* CONTAINERS RIGHT AT THE TOP */}
      <div ref={containersRef}>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-300">
            <Package className="h-4 w-4 text-amber-400" />
            {t("home.containers")}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {CONTAINERS.map((c) => {
            const st = RARITY_STYLE[c.rarity];
            const canCash = dashboard.balance >= c.price;
            const canEnergy = dashboard.energy >= c.energyPrice;
            const busyCash = openingKey === `${c.rarity}_CASH`;
            const busyEnergy = openingKey === `${c.rarity}_ENERGY`;
            return (
              <div
                key={c.rarity}
                className={`flex flex-col justify-between rounded-2xl border ${st.border} bg-gradient-to-br ${st.glow} p-3 text-left`}
              >
                <div>
                  <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${st.badge}`}>
                    {c.rarity}
                  </span>
                  <ContainerThumb rarity={c.rarity} />
                  <div className="text-[10px] leading-tight text-zinc-400">{c.subtitle}</div>
                </div>
                <div className="mt-2.5 space-y-1.5">
                  <button
                    disabled={openingKey !== null || !canCash}
                    onClick={() => openContainer(c.rarity, "CASH")}
                    className="flex w-full items-center justify-between rounded-xl bg-black/75 px-2.5 py-1.5 text-xs font-bold text-white ring-1 ring-white/10 transition hover:bg-black active:scale-[0.98] disabled:opacity-40"
                  >
                    <span>{busyCash ? "..." : fmtMoney(c.price)}</span>
                    <Wallet className="h-3.5 w-3.5 text-emerald-400" />
                  </button>
                  <button
                    disabled={openingKey !== null || !canEnergy}
                    onClick={() => openContainer(c.rarity, "ENERGY")}
                    className="flex w-full items-center justify-between rounded-xl bg-amber-400/15 px-2.5 py-1.5 text-xs font-bold text-amber-300 ring-1 ring-amber-400/40 transition hover:bg-amber-400/25 active:scale-[0.98] disabled:opacity-35"
                  >
                    <span>{busyEnergy ? "..." : `${c.energyPrice} ⚡`}</span>
                    <Zap className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* GOLDEN MINI-CHAT WIDGET (Last 5 messages, click to open full chat) */}
      <button
        onClick={() => {
          playSubTabSwitch();
            hapticTap();
          onOpenChat();
        }}
        className="w-full rounded-2xl border border-amber-400/60 bg-gradient-to-b from-amber-500/10 via-[#141417] to-[#111114] p-3.5 text-left shadow-[0_0_24px_rgba(245,183,39,0.12)] transition hover:border-amber-400 active:scale-[0.99]"
      >
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
            <MessageSquare className="h-4 w-4 text-amber-400" />
            <span>Общий чат и дуэли</span>
          </div>
          <span className="flex items-center gap-0.5 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
            Открыть <ChevronRight className="h-3 w-3" />
          </span>
        </div>

        <div className="space-y-1.5">
          {recentMessages.length === 0 ? (
            <div className="py-2 text-center text-[11px] text-zinc-500">
              Сообщений пока нет — нажми, чтобы написать первым
            </div>
          ) : (
            recentMessages.map((m) => (
              <div
                key={m.id}
                className="flex items-baseline gap-1.5 truncate rounded-lg bg-black/45 px-2.5 py-1 text-[11px]"
              >
                <span
                  className={`shrink-0 font-bold ${
                    m.is_system ? "text-amber-400" : "text-amber-200"
                  }`}
                >
                  {m.is_system ? "GARAGE:" : `${m.display_name}:`}
                </span>
                <span className="truncate text-zinc-300">{m.content}</span>
              </div>
            ))
          )}
        </div>
      </button>

      {/* WEEKLY LOGIN CALENDAR BANNER */}
      <button
        onClick={() => {
          playSubTabSwitch();
            hapticTap();
          setShowCalendar(true);
        }}
        className="relative flex w-full items-center justify-between rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-950/30 via-[#141417] to-[#141417] p-3.5 text-left transition hover:border-amber-400/70 active:scale-[0.99]"
      >
        {calendarStatus?.can_claim_today && (
          <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-[#09090b]" />
        )}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 text-amber-400">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div>
            <div className="text-xs font-bold text-white">
              Недельный календарь · {calendarStatus ? `${calendarStatus.claimed_days}/7` : "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              {calendarStatus?.can_claim_today
                ? `Доступна награда Дня ${calendarStatus.today_day_number}!`
                : "На 7-й день — Legendary-кейс + 100 ⚡"}
            </div>
          </div>
        </div>
        <span
          className={`rounded-xl px-3 py-1.5 text-xs font-extrabold ${
            calendarStatus?.can_claim_today
              ? "bg-amber-400 text-black"
              : "bg-zinc-800 text-zinc-400"
          }`}
        >
          {calendarStatus?.can_claim_today ? "Забрать" : "Открыть"}
        </span>
      </button>

      {/* Reward Wheel banner */}
      <button
        onClick={() => {
          playSubTabSwitch();
            hapticTap();
          setShowWheel(true);
        }}
        className="relative flex w-full items-center justify-between rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-950/35 via-[#141417] to-[#141417] p-3.5 text-left transition hover:border-amber-400/70 active:scale-[0.99]"
      >
        {wheelStatus && wheelStatus.spins_left > 0 && (
          <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-[#09090b]" />
        )}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 text-amber-400">
            <Gift className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-white">
              {t("home.wheel_title")}
              {wheelStatus?.is_newbie_week && (
                <span className="inline-flex items-center gap-0.5 rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                  <Sparkles className="h-2.5 w-2.5" /> {t("home.wheel_newbie")}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              {wheelStatus
                ? wheelStatus.spins_left > 0
                  ? `Попыток: ${wheelStatus.spins_left}/${wheelStatus.daily_limit} · сброс каждые 12 ч`
                  : "Попытки закончились · обновление каждые 12 ч"
                : t("home.wheel_default")}
            </div>
          </div>
        </div>
        <span
          className={`rounded-xl px-3 py-1.5 text-xs font-extrabold ${
            wheelStatus && wheelStatus.spins_left > 0
              ? "bg-amber-400 text-black"
              : "bg-zinc-800 text-zinc-400"
          }`}
        >
          {wheelStatus && wheelStatus.spins_left > 0 ? t("home.wheel_spin") : t("home.wheel_open")}
        </span>
      </button>

      {/* QUESTS CARD UNDER REWARD WHEEL */}
      <button
        onClick={() => {
          playSubTabSwitch();
            hapticTap();
          onGoQuests();
        }}
        className="relative w-full rounded-2xl border border-white/10 bg-[#141417] p-3.5 text-left transition hover:border-amber-400/50 active:scale-[0.99]"
      >
        {claimableQuests > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-extrabold text-white ring-2 ring-[#09090b]">
            {claimableQuests}
          </span>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                <span>
                  Задания {questsData ? `${doneQuests}/${totalQuests}` : "—"}
                </span>
                {claimableQuests > 0 && (
                  <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                    Есть награда
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-400">Справишься со всеми?</div>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500" />
        </div>
        {totalQuests > 0 && (
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-400 transition-all duration-500"
              style={{ width: `${questsPct}%` }}
            />
          </div>
        )}
      </button>

      {/* DEDICATED PREMIUM & DONATE BLOCK (Telegram Stars + Season Pass) */}
      <div className="space-y-2.5 rounded-3xl border border-amber-400/55 bg-gradient-to-b from-amber-500/15 via-[#17130b] to-[#111114] p-3.5 shadow-[0_0_28px_rgba(245,183,39,0.14)]">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-300">
            <Crown className="h-4 w-4 text-amber-400" />
            <span>Премиум и Донат</span>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-300 ring-1 ring-amber-400/40">
            <Star className="h-2.5 w-2.5 fill-amber-300" />
            Telegram Stars
          </span>
        </div>

        {/* Telegram Stars Shop */}
        <button
          onClick={() => {
            playSubTabSwitch();
            hapticTap();
            setShowStarsShop(true);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-black/55 p-3 text-left transition hover:border-amber-400 active:scale-[0.99]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
              <Star className="h-5 w-5 fill-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-extrabold text-white">
                {t("home.stars_shop_title")}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-amber-200/75">
                {t("home.stars_shop_sub")}
              </div>
            </div>
          </div>
          <span className="shrink-0 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-black shadow">
            {t("home.stars_shop_btn")}
          </span>
        </button>

        {/* Season Pass */}
        <button
          onClick={() => {
            playSubTabSwitch();
            hapticTap();
            onGoPass();
          }}
          className="w-full rounded-2xl border border-amber-400/25 bg-black/45 p-3 text-left transition hover:border-amber-400/70 active:scale-[0.99]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-white">
              <Sparkles className="h-4 w-4 text-amber-400" />
              <span>{t("home.pass_level", { level: dashboard.season_level })}</span>
            </div>
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                dashboard.has_premium_pass
                  ? "bg-amber-400/25 text-amber-300 ring-1 ring-amber-400/50"
                  : "bg-amber-400 text-black"
              }`}
            >
              {dashboard.has_premium_pass ? "PREMIUM ✓" : "PREMIUM →"}
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-400">
            <span>
              {dashboard.has_premium_pass
                ? "Все премиум-награды открыты"
                : "Открой эксклюзивные авто и награды сезона"}
            </span>
            <span className="shrink-0 font-semibold text-amber-300">
              {dashboard.season_xp % 1000}/1000 XP
            </span>
          </div>

          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300"
              style={{ width: `${levelProgress}%` }}
            />
          </div>
        </button>
      </div>

      <AnimatePresence>
        {dropResult && (() => {
          const activeCfg = CONTAINERS.find((c) => c.rarity === openedFrom);
          const canAgain = Boolean(
            activeCfg &&
              openedPaymentMethod &&
              (openedPaymentMethod === "CASH"
                ? dashboard.balance >= activeCfg.price
                : dashboard.energy >= activeCfg.energyPrice)
          );
          const againLabel =
            activeCfg && openedPaymentMethod
              ? openedPaymentMethod === "CASH"
                ? `Открыть ещё · ${fmtMoney(activeCfg.price)}`
                : `Открыть ещё · ${activeCfg.energyPrice} ⚡`
              : undefined;

          return (
            <ContainerOpenModal
              containerRarity={openedFrom}
              result={dropResult}
              onSellNpc={sellDroppedNpc}
              onClose={() => setDropResult(null)}
              onOpenAgain={
                openedPaymentMethod
                  ? () => openContainer(openedFrom, openedPaymentMethod)
                  : undefined
              }
              openAgainLabel={againLabel}
              openAgainDisabled={!canAgain}
              openingAgain={openingKey !== null}
            />
          );
        })()}
      </AnimatePresence>

      {showCalendar && (
        <WeeklyCalendarModal
          initialStatus={calendarStatus}
          onClose={() => setShowCalendar(false)}
          onClaimed={(next) => {
            setCalendarStatus(next);
            onRefresh();
          }}
          onToast={onToast}
        />
      )}

      {showStarsShop && (
        <StarsShopModal
          onClose={() => setShowStarsShop(false)}
          onPurchased={onRefresh}
          onContainerOpened={(rarity, res) => {
            setOpenedFrom(rarity);
            setOpenedPaymentMethod(null);
            setDropResult(res);
          }}
          onToast={onToast}
        />
      )}

      {showWheel && (
        <WheelModal
          initialStatus={wheelStatus}
          onClose={() => setShowWheel(false)}
          onSpun={(next) => {
            setWheelStatus(next);
            onWheelStatusChange?.(next);
            loadOnboarding();
            onRefresh();
          }}
          onToast={onToast}
        />
      )}

      {showNotif && (
        <NotificationsModal onClose={() => setShowNotif(false)} onReadAll={onRefresh} />
      )}
    </div>
  );
}
