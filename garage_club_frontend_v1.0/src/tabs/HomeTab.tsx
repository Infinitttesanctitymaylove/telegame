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
} from "lucide-react";
import { apiRequest } from "../api";
import { CONTAINERS, fmtMoney, RARITY_STYLE } from "../constants";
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

interface Props {
  dashboard: DashboardResponse | null;
  onRefresh: () => void;
  onGoTab: (tab: TabKey) => void;
  onToast: (msg: string) => void;
}

function fmtExactMoney(val: number): string {
  if (val < 100) {
    return "$" + val.toFixed(2);
  }
  return fmtMoney(val);
}

export function HomeTab({ dashboard, onRefresh, onGoTab, onToast }: Props) {
  const [opening, setOpening] = useState<CarRarity | null>(null);
  const [openedFrom, setOpenedFrom] = useState<CarRarity>("Common");
  const [dropResult, setDropResult] = useState<OpenContainerResponse | null>(null);
  const [showNotif, setShowNotif] = useState(false);
  const [showWheel, setShowWheel] = useState(false);
  const [wheelStatus, setWheelStatus] = useState<WheelStatusResponse | null>(null);
  const [liveAccrued, setLiveAccrued] = useState(0);
  const [muted, setMuted] = useState<boolean>(() => isSoundMuted());

  useEffect(() => {
    apiRequest<WheelStatusResponse>("/wheel").then(setWheelStatus).catch(() => {});
  }, [dashboard?.user_id]);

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
    onToast(next ? "Звук выключен" : "Звук включён");
  };

  const claimPassive = async () => {
    try {
      const res = await apiRequest<{ claimed_amount: number }>("/me/passive-income/claim", {
        method: "POST",
      });
      playCoin();
      onToast(`Получено ${fmtMoney(res.claimed_amount)} пассивного дохода`);
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const openContainer = async (rarity: CarRarity) => {
    setOpening(rarity);
    setOpenedFrom(rarity);
    try {
      const res = await apiRequest<OpenContainerResponse>("/containers/open", {
        method: "POST",
        body: JSON.stringify({ rarity }),
      });
      setDropResult(res);
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setOpening(null);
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
      onToast(`Продано NPC за ${fmtMoney(res.sold_for)}`);
      setDropResult(null);
      onRefresh();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  if (!dashboard) {
    return <div className="py-12 text-center text-sm text-slate-500">Загрузка...</div>;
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
          <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-amber-400">
            <Zap className="h-4 w-4 fill-amber-400" />
            {dashboard.energy}/{dashboard.energy_max}
          </div>
          <button
            onClick={handleToggleMute}
            title={muted ? "Включить звук" : "Выключить звук"}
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
            <div className="text-xs text-slate-400">Пассивный доход (0,3%/ч · макс 6ч)</div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
              <span className="text-lg font-bold tabular-nums text-emerald-400">
                {fmtExactMoney(liveAccrued)}
              </span>
              <span className="text-xs text-slate-500">
                +{fmtExactMoney(dashboard.passive_per_hour)}/ч · гараж {fmtMoney(dashboard.total_cv)}
              </span>
            </div>
            {dashboard.total_cv > 0 && !canClaim && (
              <div className="mt-0.5 text-[10px] text-slate-500">
                Сбор доступен от $1.00 (доход капает в реальном времени)
              </div>
            )}
          </div>
          <button
            disabled={!canClaim}
            onClick={claimPassive}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500"
          >
            <Coins className="h-4 w-4" /> Забрать
          </button>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-500"
            style={{ width: `${passivePct}%` }}
          />
        </div>
      </div>

      {/* Reward Wheel banner */}
      <button
        onClick={() => {
          playSubTabSwitch();
          setShowWheel(true);
        }}
        className="flex w-full items-center justify-between rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-950/40 via-slate-900 to-slate-900 p-3.5 text-left transition hover:border-amber-400/70 active:scale-[0.99]"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
            <Gift className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-white">
              Колесо наград
              {wheelStatus?.is_newbie_week && (
                <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                  <Sparkles className="h-2.5 w-2.5" /> ×1.5 СТАРТ
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {wheelStatus
                ? wheelStatus.spins_left > 0
                  ? `Доступно попыток: ${wheelStatus.spins_left}/${wheelStatus.daily_limit}`
                  : "Все попытки на сегодня использованы"
                : "Бесплатные награды каждый день"}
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
          {wheelStatus && wheelStatus.spins_left > 0 ? "Крутить" : "Открыть"}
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
              Season Pass · Уровень {dashboard.season_level}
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
        <div className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Package className="h-4 w-4 text-blue-400" />
          Контейнеры
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {CONTAINERS.map((c) => {
            const st = RARITY_STYLE[c.rarity];
            const canAfford = dashboard.balance >= c.price;
            return (
              <button
                key={c.rarity}
                disabled={opening !== null || !canAfford}
                onClick={() => openContainer(c.rarity)}
                className={`flex flex-col justify-between rounded-2xl border ${st.border} bg-gradient-to-br ${st.glow} p-3 text-left transition active:scale-[0.98] disabled:opacity-50`}
              >
                <div>
                  <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${st.badge}`}>
                    {c.rarity}
                  </span>
                  <div className="mt-2 text-[11px] leading-tight text-slate-400">{c.subtitle}</div>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-sm font-bold text-white">{fmtMoney(c.price)}</span>
                  <span className="text-[11px] font-medium text-blue-400">
                    {opening === c.rarity ? "..." : "Открыть"}
                  </span>
                </div>
              </button>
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

      {showWheel && (
        <WheelModal
          initialStatus={wheelStatus}
          onClose={() => setShowWheel(false)}
          onSpun={(next) => {
            setWheelStatus(next);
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
