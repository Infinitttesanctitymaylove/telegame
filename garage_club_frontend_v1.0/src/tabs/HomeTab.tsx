import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import {
  Bell,
  Zap,
  Wallet,
  Coins,
  Package,
  ChevronRight,
  Gift,
  Sparkles,
  Volume2,
  VolumeX,
  Star,
  Plus,
} from "lucide-react";
import { apiRequest } from "../api";
import { containerImageUrl, CONTAINERS, fmtMoney, RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { isSoundMuted, playCoin, playSubTabSwitch, toggleSoundMuted } from "../sound";
import {
  CarRarity,
  DashboardResponse,
  OpenContainerResponse,
  TabKey,
  WheelStatusResponse,
} from "../types";
import { ContainerOpenModal } from "../components/ContainerOpenModal";
import { NotificationsModal } from "../components/NotificationsModal";
import { WheelModal } from "../components/WheelModal";
import { StarsShopModal } from "../components/StarsShopModal";
import { LanguageMenuButton } from "../components/LanguageMenuButton";

interface Props {
  dashboard: DashboardResponse | null;
  onRefresh: () => void;
  onGoTab: (tab: TabKey) => void;
  onToast: (msg: string) => void;
  onWheelStatusChange?: (status: WheelStatusResponse) => void;
}

function fmtExactMoney(val: number): string {
  if (val < 100) {
    return "$" + val.toFixed(2);
  }
  return fmtMoney(val);
}

function ContainerThumb({ rarity }: { rarity: CarRarity }) {
  const [failed, setFailed] = useState(false);
  const st = RARITY_STYLE[rarity];

  if (failed) {
    return (
      <div className="my-2 flex h-20 w-full items-center justify-center rounded-xl bg-slate-950/40">
        <Package className={`h-9 w-9 ${st.text}`} />
      </div>
    );
  }

  return (
    <div className="my-2 flex h-20 w-full items-center justify-center overflow-hidden rounded-xl bg-slate-950/30 p-1">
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
  onRefresh,
  onGoTab,
  onToast,
  onWheelStatusChange,
}: Props) {
  const { t } = useI18n();
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [openedFrom, setOpenedFrom] = useState<CarRarity>("Common");
  const [dropResult, setDropResult] = useState<OpenContainerResponse | null>(null);
  const [showNotif, setShowNotif] = useState(false);
  const [showWheel, setShowWheel] = useState(false);
  const [showStarsShop, setShowStarsShop] = useState(false);
  const [wheelStatus, setWheelStatus] = useState<WheelStatusResponse | null>(null);
  const [liveAccrued, setLiveAccrued] = useState(0);
  const [muted, setMuted] = useState<boolean>(() => isSoundMuted());

  useEffect(() => {
    apiRequest<WheelStatusResponse>("/wheel")
      .then((res) => {
        setWheelStatus(res);
        onWheelStatusChange?.(res);
      })
      .catch(() => {});
  }, [dashboard?.user_id, onWheelStatusChange]);

  useEffect(() => {
    if (!dashboard) return;
    setLiveAccrued(dashboard.passive_accrued);
    if (dashboard.passive_per_hour <= 0) return;

    const perSecond = dashboard.passive_per_hour / 3600;
    const id = setInterval(() => {
      setLiveAccrued((prev) => Math.min(dashboard.passive_cap, prev + perSecond));
    }, 1000);
    return () => clearInterval(id);
  }, [dashboard]);

  const handleToggleMute = () => {
    const next = toggleSoundMuted();
    setMuted(next);
    onToast(next ? t("home.sound_off") : t("home.sound_on"));
  };

  const claimPassive = async () => {
    try {
      const res = await apiRequest<{ claimed_amount: number }>("/me/passive-income/claim", {
        method: "POST",
      });
      playCoin();
      onToast(t("home.passive_claimed", { amount: fmtMoney(res.claimed_amount) }));
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const openContainer = async (rarity: CarRarity, paymentMethod: "CASH" | "ENERGY") => {
    const key = `${rarity}_${paymentMethod}`;
    setOpeningKey(key);
    setOpenedFrom(rarity);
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
      onToast(t("home.sold_npc", { amount: fmtMoney(res.sold_for) }));
      setDropResult(null);
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  if (!dashboard) {
    return <div className="py-12 text-center text-sm text-slate-500">{t("common.loading")}</div>;
  }

  const passivePct =
    dashboard.passive_cap > 0
      ? Math.min(100, (liveAccrued / dashboard.passive_cap) * 100)
      : 0;
  const levelProgress = (dashboard.season_xp % 1000) / 10;
  const canClaim = Math.floor(liveAccrued) >= 1;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-medium tracking-wider text-slate-400">GARAGE CLUB</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-2xl font-bold text-white">
            <Wallet className="h-5 w-5 text-emerald-400" />
            {fmtMoney(dashboard.balance)}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              playSubTabSwitch();
              setShowStarsShop(true);
            }}
            title={t("home.energy_hint")}
            className="flex items-center gap-1 rounded-xl border border-amber-500/40 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-amber-400 transition hover:bg-slate-800"
          >
            <Zap className="h-4 w-4 fill-amber-400" />
            <span>{dashboard.energy}</span>
            <Plus className="h-3 w-3 text-amber-300/80" />
          </button>
          <LanguageMenuButton />
          <button
            onClick={handleToggleMute}
            title={muted ? t("home.sound_enable") : t("home.sound_disable")}
            className={`rounded-xl border border-slate-800 bg-slate-900 p-2 transition hover:bg-slate-800 ${
              muted ? "text-slate-500" : "text-slate-300"
            }`}
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>
          <button
            onClick={() => {
              playSubTabSwitch();
              setShowNotif(true);
            }}
            className="relative rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-300 hover:bg-slate-800"
          >
            <Bell className="h-5 w-5" />
            {dashboard.unread_notifications > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                {dashboard.unread_notifications}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Passive income card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-slate-400">{t("home.passive_title")}</div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
              <span className="text-lg font-bold tabular-nums text-emerald-400">
                {fmtExactMoney(liveAccrued)}
              </span>
              <span className="text-xs text-slate-500">
                +{fmtExactMoney(dashboard.passive_per_hour)}/h ·{" "}
                {t("home.passive_garage", { amount: fmtMoney(dashboard.total_cv) })}
              </span>
            </div>
            {dashboard.total_cv > 0 && !canClaim && (
              <div className="mt-0.5 text-[10px] text-slate-500">{t("home.passive_min_hint")}</div>
            )}
          </div>
          <button
            disabled={!canClaim}
            onClick={claimPassive}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500"
          >
            <Coins className="h-4 w-4" /> {t("home.claim")}
          </button>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-500"
            style={{ width: `${passivePct}%` }}
          />
        </div>
      </div>

      {/* Telegram Stars Shop Banner */}
      <button
        onClick={() => {
          playSubTabSwitch();
          setShowStarsShop(true);
        }}
        className="flex w-full items-center justify-between rounded-2xl border border-yellow-400/40 bg-gradient-to-r from-indigo-950/60 via-slate-900 to-amber-950/40 p-3.5 text-left transition hover:border-yellow-400/70 active:scale-[0.99]"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-yellow-400/20 text-yellow-300">
            <Star className="h-5 w-5 fill-yellow-300" />
          </div>
          <div>
            <div className="text-xs font-bold text-white">{t("home.stars_shop_title")}</div>
            <div className="mt-0.5 text-[11px] text-slate-400">{t("home.stars_shop_sub")}</div>
          </div>
        </div>
        <span className="rounded-xl bg-yellow-400 px-3 py-1.5 text-xs font-bold text-slate-950">
          {t("home.stars_shop_btn")}
        </span>
      </button>

      {/* Reward Wheel banner */}
      <button
        onClick={() => {
          playSubTabSwitch();
          setShowWheel(true);
        }}
        className="relative flex w-full items-center justify-between rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-950/40 via-slate-900 to-slate-900 p-3.5 text-left transition hover:border-amber-400/70 active:scale-[0.99]"
      >
        {wheelStatus && wheelStatus.spins_left > 0 && (
          <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-slate-950" />
        )}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
            <Gift className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-white">
              {t("home.wheel_title")}
              {wheelStatus?.is_newbie_week && (
                <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                  <Sparkles className="h-2.5 w-2.5" /> {t("home.wheel_newbie")}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {wheelStatus
                ? wheelStatus.spins_left > 0
                  ? t("home.wheel_spins_left", {
                      left: wheelStatus.spins_left,
                      limit: wheelStatus.daily_limit,
                    })
                  : t("home.wheel_spins_empty")
                : t("home.wheel_default")}
            </div>
          </div>
        </div>
        <span
          className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
            wheelStatus && wheelStatus.spins_left > 0
              ? "bg-amber-500 text-slate-950"
              : "bg-slate-800 text-slate-400"
          }`}
        >
          {wheelStatus && wheelStatus.spins_left > 0 ? t("home.wheel_spin") : t("home.wheel_open")}
        </span>
      </button>

      {/* Compact Season Pass bar */}
      <button
        onClick={() => {
          playSubTabSwitch();
          onGoTab("activities");
        }}
        className="flex w-full items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/90 p-3.5 text-left transition hover:border-slate-700"
      >
        <div className="flex-1 pr-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">
              {t("home.pass_level", { level: dashboard.season_level })}
            </span>
            <span className="text-slate-400">{dashboard.season_xp % 1000} / 1000 XP</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-blue-500"
              style={{ width: `${levelProgress}%` }}
            />
          </div>
        </div>
        <ChevronRight className="h-5 w-5 text-slate-500" />
      </button>

      {/* Containers */}
      <div>
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Package className="h-4 w-4 text-blue-400" />
            {t("home.containers")}
          </div>
          <span className="text-[11px] text-slate-400">{t("home.energy_hint")}</span>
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
                  <div className="text-[10px] leading-tight text-slate-400">{c.subtitle}</div>
                </div>
                <div className="mt-2.5 space-y-1.5">
                  <button
                    disabled={openingKey !== null || !canCash}
                    onClick={() => openContainer(c.rarity, "CASH")}
                    className="flex w-full items-center justify-between rounded-xl bg-slate-950/80 px-2.5 py-1.5 text-xs font-bold text-white ring-1 ring-slate-700/70 transition hover:bg-slate-900 active:scale-[0.98] disabled:opacity-45"
                  >
                    <span>{busyCash ? "..." : fmtMoney(c.price)}</span>
                    <Wallet className="h-3.5 w-3.5 text-emerald-400" />
                  </button>
                  <button
                    disabled={openingKey !== null || !canEnergy}
                    onClick={() => openContainer(c.rarity, "ENERGY")}
                    className="flex w-full items-center justify-between rounded-xl bg-amber-500/15 px-2.5 py-1.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40 transition hover:bg-amber-500/25 active:scale-[0.98] disabled:opacity-40"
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

      <AnimatePresence>
        {dropResult && (
          <ContainerOpenModal
            containerRarity={openedFrom}
            result={dropResult}
            onSellNpc={sellDroppedNpc}
            onClose={() => setDropResult(null)}
          />
        )}
      </AnimatePresence>

      {showStarsShop && (
        <StarsShopModal
          onClose={() => setShowStarsShop(false)}
          onPurchased={onRefresh}
          onContainerOpened={(rarity, res) => {
            setOpenedFrom(rarity);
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
