import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import {
  Star,
  Lock,
  X,
  Store,
  Trash2,
  Sparkles,
  Check,
  ArrowRight,
  Clock,
  Handshake,
  ArrowDown,
  Coins,
  Wallet,
} from "lucide-react";
import { apiRequest } from "../api";
import { BODY_TYPES, CRAFT_RECIPES, fmtMoney, RARITIES, RARITY_STYLE } from "../constants";
import { getIntlLocale, useI18n } from "../i18n";
import { playCoin, playSubTabSwitch } from "../sound";
import {
  BodyType,
  CarRarity,
  DashboardResponse,
  OpenContainerResponse,
  UserCarDetailOut,
  UserCarOut,
  VasyaOrderOut,
  VasyaOrdersResponse,
} from "../types";
import { CarArtwork } from "../components/CarArtwork";
import { ContainerOpenModal } from "../components/ContainerOpenModal";
import {
  CarStatsBadges,
  effectiveCarCv,
  effectiveNpcPrice,
  formatDocsLabel,
} from "../components/CarStatsBadges";
import { MarketTab } from "./MarketTab";
import { TabIntroHint } from "../components/TabIntroHint";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { emitFloatingReward } from "../components/FloatingRewards";
import { hapticReward, hapticTap } from "../haptics";

interface Props {
  dashboard: DashboardResponse | null;
  currentUserId: number | null;
  scrollToMarketTick?: number;
  onOpenProfile: (userId: number) => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

function fmtExactMoney(val: number): string {
  if (val < 100) {
    return "$" + val.toFixed(2);
  }
  return fmtMoney(val);
}

function fmtCompactBalance(val: number): string {
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(1)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  return fmtMoney(val);
}

function formatCountdown(iso: string): string {
  const diff = Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function GarageTab({
  dashboard,
  currentUserId,
  scrollToMarketTick,
  onOpenProfile,
  onRefreshDashboard,
  onToast,
}: Props) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"collection" | "craft" | "vasya">("collection");
  const [cars, setCars] = useState<UserCarOut[]>([]);
  const [rarity, setRarity] = useState<CarRarity | "">("");
  const [bodyType, setBodyType] = useState<BodyType | "">("");
  const [sort, setSort] = useState<"date_desc" | "cv_desc">("cv_desc");
  const [selected, setSelected] = useState<UserCarDetailOut | null>(null);
  const [listPrice, setListPrice] = useState("");
  const [showListForm, setShowListForm] = useState(false);
  const [liveAccrued, setLiveAccrued] = useState(0);

  const marketRef = useRef<HTMLDivElement | null>(null);

  // Craft state
  const [craftSource, setCraftSource] = useState<CarRarity>("Common");
  const [craftSelectedIds, setCraftSelectedIds] = useState<string[]>([]);
  const [crafting, setCrafting] = useState(false);
  const [craftResult, setCraftResult] = useState<{
    targetRarity: CarRarity;
    res: OpenContainerResponse;
  } | null>(null);

  // Vasya state
  const [vasyaData, setVasyaData] = useState<VasyaOrdersResponse | null>(null);
  const [vasyaCountdown, setVasyaCountdown] = useState("");
  const [sellingVasyaKey, setSellingVasyaKey] = useState<string | null>(null);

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

  const claimPassive = async () => {
    try {
      const res = await apiRequest<{ claimed_amount: number }>("/me/passive-income/claim", {
        method: "POST",
      });
      playCoin();
      hapticReward(false);
      emitFloatingReward(`+${fmtMoney(res.claimed_amount)}`, "cash");
      onToast(t("home.passive_claimed", { amount: fmtMoney(res.claimed_amount) }));
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const scrollToMarket = () => {
    playSubTabSwitch(); hapticTap();
    marketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useEffect(() => {
    if (scrollToMarketTick && scrollToMarketTick > 0) {
      setTimeout(() => {
        marketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 150);
    }
  }, [scrollToMarketTick]);

  const loadGarage = () => {
    const params = new URLSearchParams({ sort: mode === "craft" ? "cv_desc" : sort });
    if (mode === "collection") {
      if (rarity) params.set("rarity", rarity);
      if (bodyType) params.set("body_type", bodyType);
    }
    apiRequest<UserCarOut[]>(`/garage?${params.toString()}`)
      .then(setCars)
      .catch((e) => onToast(e.message));
  };

  const loadVasya = () => {
    apiRequest<VasyaOrdersResponse>("/vasya/orders")
      .then(setVasyaData)
      .catch((e) => onToast(e.message));
  };

  useEffect(() => {
    apiRequest("/onboarding/event", {
      method: "POST",
      body: JSON.stringify({ event: "visit_garage" }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    loadGarage();
  }, [rarity, bodyType, sort, mode]);

  useEffect(() => {
    loadVasya();
  }, [mode]);

  useEffect(() => {
    if (!vasyaData?.next_reset_at) return;
    setVasyaCountdown(formatCountdown(vasyaData.next_reset_at));
    const id = setInterval(() => {
      setVasyaCountdown(formatCountdown(vasyaData.next_reset_at));
    }, 1000);
    return () => clearInterval(id);
  }, [vasyaData?.next_reset_at]);

  useEffect(() => {
    setCraftSelectedIds([]);
  }, [craftSource, mode]);

  const vasyaMatchCount = useMemo(() => {
    if (!vasyaData) return 0;
    return vasyaData.orders.filter((o) => !o.claimed && o.matching_cars.length > 0).length;
  }, [vasyaData]);

  const activeRecipe = useMemo(
    () => CRAFT_RECIPES.find((r) => r.from === craftSource) ?? CRAFT_RECIPES[0],
    [craftSource]
  );

  const craftableCars = useMemo(() => {
    return cars
      .filter((c) => c.model.rarity === craftSource && c.lock_type === "NONE")
      .sort((a, b) => effectiveCarCv(a) - effectiveCarCv(b));
  }, [cars, craftSource]);

  const countByRarity = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of cars) {
      if (c.lock_type === "NONE") {
        map[c.model.rarity] = (map[c.model.rarity] || 0) + 1;
      }
    }
    return map;
  }, [cars]);

  const toggleCraftCar = (id: string) => {
    playSubTabSwitch(); hapticTap();
    setCraftSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= activeRecipe.required) return prev;
      return [...prev, id];
    });
  };

  const autoPickCraft = () => {
    playSubTabSwitch(); hapticTap();
    const ids = craftableCars.slice(0, activeRecipe.required).map((c) => c.id);
    setCraftSelectedIds(ids);
  };

  const submitCraft = async () => {
    if (crafting || craftSelectedIds.length !== activeRecipe.required) return;
    setCrafting(true);
    try {
      const res = await apiRequest<OpenContainerResponse>("/garage/craft", {
        method: "POST",
        body: JSON.stringify({ car_ids: craftSelectedIds }),
      });
      setCraftSelectedIds([]);
      setCraftResult({ targetRarity: activeRecipe.to, res });
      onToast(
        t("craft.success_toast", {
          car: `${res.user_car.model.brand} ${res.user_car.model.model}`,
        })
      );
      loadGarage();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setCrafting(false);
    }
  };

  const sellCraftedNpc = async () => {
    if (!craftResult) return;
    try {
      const res = await apiRequest<{ sold_for: number }>(
        `/garage/${craftResult.res.user_car.id}/sell-npc`,
        { method: "POST" }
      );
      playCoin();
      hapticReward(false);
      emitFloatingReward(`+${fmtMoney(res.sold_for)}`, "cash");
      onToast(t("home.sold_npc", { amount: fmtMoney(res.sold_for) }));
      setCraftResult(null);
      loadGarage();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const sellToVasya = async (slotIndex: number, carId: string) => {
    const key = `${slotIndex}_${carId}`;
    setSellingVasyaKey(key);
    try {
      const res = await apiRequest<{ sold_for: number; xp_bonus: number }>("/vasya/sell", {
        method: "POST",
        body: JSON.stringify({ slot_index: slotIndex, car_id: carId }),
      });
      playCoin();
      hapticReward(true);
      emitFloatingReward(`+${fmtMoney(res.sold_for)}`, "cash");
      if (res.xp_bonus > 0) {
        window.setTimeout(() => emitFloatingReward(`+${res.xp_bonus} XP`, "xp"), 180);
      }
      if (res.xp_bonus > 0) {
        onToast(
          t("vasya.sold_toast_xp", { amount: fmtMoney(res.sold_for), xp: res.xp_bonus })
        );
      } else {
        onToast(t("vasya.sold_toast", { amount: fmtMoney(res.sold_for) }));
      }
      loadVasya();
      loadGarage();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setSellingVasyaKey(null);
    }
  };

  const openCar = async (carId: string) => {
    playSubTabSwitch(); hapticTap();
    try {
      const detail = await apiRequest<UserCarDetailOut>(`/garage/${carId}`);
      setSelected(detail);
      setListPrice(String(effectiveCarCv(detail)));
      setShowListForm(false);
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const sellNpc = async (carId: string) => {
    try {
      const res = await apiRequest<{ sold_for: number }>(`/garage/${carId}/sell-npc`, {
        method: "POST",
      });
      playCoin();
      hapticReward(false);
      emitFloatingReward(`+${fmtMoney(res.sold_for)}`, "cash");
      onToast(t("home.sold_npc", { amount: fmtMoney(res.sold_for) }));
      setSelected(null);
      loadGarage();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const toggleShowcase = async (car: UserCarDetailOut) => {
    try {
      const updated = await apiRequest<UserCarOut>(`/garage/${car.id}/showcase`, {
        method: "PATCH",
        body: JSON.stringify({ is_showcased: !car.is_showcased }),
      });
      playSubTabSwitch(); hapticTap();
      setSelected({ ...car, is_showcased: updated.is_showcased });
      loadGarage();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const putOnMarket = async () => {
    if (!selected) return;
    try {
      await apiRequest("/market/listings", {
        method: "POST",
        body: JSON.stringify({ car_ids: [selected.id], price: Number(listPrice) }),
      });
      playCoin();
      onToast(t("garage.listed_toast"));
      setSelected(null);
      loadGarage();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const renderVasyaCondition = (order: VasyaOrderOut) => {
    let targetLabel = "";
    if (order.model_name) {
      targetLabel = t("vasya.cond_model", { model: order.model_name });
    } else if (order.brand) {
      targetLabel = t("vasya.cond_brand", { brand: order.brand });
    } else if (order.body_type) {
      targetLabel = t("vasya.cond_body", { body: order.body_type });
    } else if (order.allowed_rarities) {
      targetLabel = t("vasya.cond_any_rarities", {
        rarities: order.allowed_rarities.join(" / "),
      });
    }

    const qualityLabel =
      order.quality_kind === "DOCS"
        ? t(`car.docs_${order.quality_value}`)
        : t(`car.mileage_${order.quality_value}`);

    return { targetLabel, qualityLabel };
  };

  const selectedCv = selected ? effectiveCarCv(selected) : 0;
  const selectedNpc = selected ? effectiveNpcPrice(selected) : 0;

  const passivePct =
    dashboard && dashboard.passive_cap > 0
      ? Math.min(100, (liveAccrued / dashboard.passive_cap) * 100)
      : 0;
  const canClaimPassive = Math.floor(liveAccrued) >= 1;

  return (
    <div className="space-y-3">
      {/* Header with current balance and quick jump to Market */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold text-white">Гараж</h2>
        <div className="flex items-center gap-1.5">
          {dashboard && (
            <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-[#141417] px-3 py-1.5 text-xs font-extrabold text-white">
              <Wallet className="h-3.5 w-3.5 text-amber-400" />
              <AnimatedNumber
                value={dashboard.balance}
                format={fmtCompactBalance}
                className="text-amber-400"
                upClassName="text-emerald-400 scale-[1.08]"
                downClassName="text-rose-400 scale-[0.95]"
              />
            </div>
          )}
          <button
            onClick={scrollToMarket}
            className="flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-[11px] font-bold text-amber-300 hover:bg-amber-400/20"
          >
            <Store className="h-3.5 w-3.5" />
            Рынок
            <ArrowDown className="h-3 w-3" />
          </button>
        </div>
      </div>

      <TabIntroHint
        storageKey="garage"
        text="Машины приносят пассивный доход каждый час. Лишние можно скрафтить, сдать Васе или продать на рынке внизу."
      />

      {/* PASSIVE INCOME CARD AT THE TOP OF GARAGE */}
      {dashboard && (
        <div className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-950/20 via-[#141417] to-[#141417] p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-zinc-400">{t("home.passive_title")}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                <span className="text-lg font-bold tabular-nums text-emerald-400">
                  {fmtExactMoney(liveAccrued)}
                </span>
                <span className="text-xs text-zinc-500">
                  +{fmtExactMoney(dashboard.passive_per_hour)}/h ·{" "}
                  {t("home.passive_garage", { amount: fmtMoney(dashboard.total_cv) })}
                </span>
              </div>
              {dashboard.total_cv > 0 && !canClaimPassive && (
                <div className="mt-0.5 text-[10px] text-zinc-500">
                  {t("home.passive_min_hint")}
                </div>
              )}
            </div>
            <button
              disabled={!canClaimPassive}
              onClick={claimPassive}
              className="flex shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-extrabold text-black transition hover:bg-amber-300 disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              <Coins className="h-4 w-4" /> {t("home.claim")}
            </button>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-amber-400 transition-all duration-500"
              style={{ width: `${passivePct}%` }}
            />
          </div>
        </div>
      )}

      {/* Mode switcher: Collection | Craft | Vasya */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-1">
        <button
          onClick={() => {
            if (mode !== "collection") playSubTabSwitch(); hapticTap();
            setMode("collection");
          }}
          className={`rounded-xl py-2 text-xs font-semibold transition ${
            mode === "collection"
              ? "bg-amber-400 text-black font-bold"
              : "text-slate-400 hover:text-white"
          }`}
        >
          {t("garage.tab_collection", { count: cars.length })}
        </button>
        <button
          onClick={() => {
            if (mode !== "craft") playSubTabSwitch(); hapticTap();
            setMode("craft");
          }}
          className={`flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition ${
            mode === "craft"
              ? "bg-amber-400 text-black font-bold"
              : "text-amber-300/80 hover:text-amber-200"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {t("garage.tab_craft")}
        </button>
        <button
          onClick={() => {
            if (mode !== "vasya") playSubTabSwitch(); hapticTap();
            setMode("vasya");
          }}
          className={`relative flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition ${
            mode === "vasya"
              ? "bg-emerald-500 text-black font-bold"
              : "text-emerald-300/85 hover:text-emerald-200"
          }`}
        >
          <Handshake className="h-3.5 w-3.5" />
          {t("garage.tab_vasya")}
          {vasyaMatchCount > 0 && mode !== "vasya" && (
            <span className="ml-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-slate-950">
              {vasyaMatchCount}
            </span>
          )}
        </button>
      </div>

      {mode === "collection" && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              <select
                value={rarity}
                onChange={(e) => setRarity(e.target.value as CarRarity | "")}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="">{t("garage.all_rarities")}</option>
                {RARITIES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <select
                value={bodyType}
                onChange={(e) => setBodyType(e.target.value as BodyType | "")}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="">{t("garage.all_bodies")}</option>
                {BODY_TYPES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as "date_desc" | "cv_desc")}
              className="shrink-0 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="cv_desc">{t("garage.sort_cv")}</option>
              <option value="date_desc">{t("garage.sort_date")}</option>
            </select>
          </div>

          {cars.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 py-12 text-center text-sm text-slate-500">
              {t("garage.empty")}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {cars.map((car) => {
                const st = RARITY_STYLE[car.model.rarity];
                return (
                  <button
                    key={car.id}
                    onClick={() => openCar(car.id)}
                    className={`rounded-2xl border ${st.border} bg-slate-900 p-2.5 text-left transition active:scale-[0.98]`}
                  >
                    <div className="relative">
                      <CarArtwork
                        slug={car.model.image_slug}
                        rarity={car.model.rarity}
                        bodyType={car.model.body_type}
                        alt={car.model.model}
                        className="aspect-[16/10] w-full"
                      />
                      <span
                        className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold ${st.badge}`}
                      >
                        {car.model.rarity}
                      </span>
                      {car.is_showcased && (
                        <Star className="absolute right-1.5 top-1.5 h-4 w-4 fill-amber-400 text-amber-400" />
                      )}
                      {car.lock_type !== "NONE" && (
                        <Lock className="absolute bottom-1.5 right-1.5 h-3.5 w-3.5 text-rose-400" />
                      )}
                    </div>
                    <div className="mt-2 truncate text-xs font-semibold text-white">
                      {car.model.brand} {car.model.model}
                    </div>
                    <CarStatsBadges car={car} compact />
                    <div className="mt-1 text-[11px] font-bold text-emerald-400">
                      {fmtMoney(effectiveCarCv(car))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {mode === "craft" && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-amber-500/40 bg-slate-900 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-300">{t("craft.title")}</span>
              <span className="text-[11px] font-semibold text-slate-300">
                {t("craft.selected", {
                  cur: craftSelectedIds.length,
                  req: activeRecipe.required,
                })}
              </span>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-1.5">
              {CRAFT_RECIPES.map((r) => {
                const avail = countByRarity[r.from] || 0;
                const active = r.from === craftSource;
                const ready = avail >= r.required;
                return (
                  <button
                    key={r.from}
                    onClick={() => {
                      playSubTabSwitch(); hapticTap();
                      setCraftSource(r.from);
                    }}
                    className={`rounded-xl border px-2 py-1.5 text-left transition ${
                      active
                        ? "border-amber-400 bg-amber-500/20 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center gap-0.5 text-[10px] font-bold">
                      <span className={RARITY_STYLE[r.from].text}>{r.from.slice(0, 4)}</span>
                      <ArrowRight className="h-2.5 w-2.5 text-slate-500" />
                      <span className={RARITY_STYLE[r.to].text}>{r.to.slice(0, 4)}</span>
                    </div>
                    <div
                      className={`mt-0.5 text-[10px] ${
                        ready ? "font-bold text-emerald-400" : "text-slate-500"
                      }`}
                    >
                      {avail}/{r.required}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 text-[11px] text-slate-400">
              {t("craft.rule", {
                count: activeRecipe.required,
                from: activeRecipe.from,
                to: activeRecipe.to,
              })}
            </div>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={craftableCars.length < activeRecipe.required}
                onClick={autoPickCraft}
                className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                {t("craft.auto_pick", { count: activeRecipe.required })}
              </button>
              {craftSelectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCraftSelectedIds([])}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-400 hover:text-white"
                >
                  {t("craft.clear")}
                </button>
              )}
              <button
                type="button"
                disabled={crafting || craftSelectedIds.length !== activeRecipe.required}
                onClick={submitCraft}
                className="flex-1 rounded-xl bg-amber-500 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500"
              >
                {crafting ? "..." : t("craft.submit", { to: activeRecipe.to })}
              </button>
            </div>
          </div>

          {craftableCars.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 py-10 text-center text-xs text-slate-500">
              {t("craft.empty_tier", { from: craftSource })}
            </div>
          ) : (
            <>
              {craftableCars.length < activeRecipe.required && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-center text-[11px] text-slate-400">
                  {t("craft.not_enough", {
                    need: activeRecipe.required - craftableCars.length,
                    from: craftSource,
                  })}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                {craftableCars.map((car) => {
                  const isPicked = craftSelectedIds.includes(car.id);
                  const st = RARITY_STYLE[car.model.rarity];
                  return (
                    <button
                      key={car.id}
                      onClick={() => toggleCraftCar(car.id)}
                      className={`rounded-2xl border p-2.5 text-left transition active:scale-[0.98] ${
                        isPicked
                          ? "border-amber-400 bg-amber-950/30 ring-1 ring-amber-400/50"
                          : `${st.border} bg-slate-900`
                      }`}
                    >
                      <div className="relative">
                        <CarArtwork
                          slug={car.model.image_slug}
                          rarity={car.model.rarity}
                          bodyType={car.model.body_type}
                          alt={car.model.model}
                          className="aspect-[16/10] w-full"
                        />
                        {isPicked && (
                          <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-slate-950">
                            <Check className="h-3.5 w-3.5 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <div className="mt-2 truncate text-xs font-semibold text-white">
                        {car.model.brand} {car.model.model}
                      </div>
                      <CarStatsBadges car={car} compact />
                      <div className="mt-1 text-[11px] font-medium text-emerald-400">
                        {fmtMoney(effectiveCarCv(car))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {mode === "vasya" && (
        <div className="space-y-3">
          {/* Vasya Hero Card */}
          <div className="flex items-stretch gap-3 overflow-hidden rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-950/40 via-slate-900 to-slate-950 p-3">
            <img
              src="/vasya.jpg"
              alt={t("vasya.name")}
              className="w-24 shrink-0 rounded-xl border border-amber-500/30 object-cover object-top shadow-lg"
              style={{ aspectRatio: "2 / 3" }}
            />
            <div className="flex flex-1 flex-col justify-between py-0.5">
              <div>
                <div className="text-sm font-extrabold text-amber-300">{t("vasya.name")}</div>
                <p className="mt-1 text-[11px] leading-snug text-slate-300 italic">
                  {t("vasya.quote")}
                </p>
              </div>
              {vasyaCountdown && (
                <div className="mt-2 inline-flex w-fit items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/90 px-2 py-1 text-[10px] font-semibold text-slate-300">
                  <Clock className="h-3 w-3 text-amber-400" />
                  {t("vasya.reset_in", { time: vasyaCountdown })}
                </div>
              )}
            </div>
          </div>

          {!vasyaData ? (
            <div className="py-10 text-center text-xs text-slate-500">{t("common.loading")}</div>
          ) : (
            <div className="space-y-2.5">
              {vasyaData.orders.map((order) => {
                const { targetLabel, qualityLabel } = renderVasyaCondition(order);
                const tierColor =
                  order.tier === "SPECIAL"
                    ? "border-amber-500/60 bg-gradient-to-br from-amber-950/30 to-slate-900"
                    : order.tier === "MEDIUM"
                    ? "border-blue-500/40 bg-slate-900"
                    : "border-slate-800 bg-slate-900";

                return (
                  <div key={order.slot_index} className={`rounded-2xl border p-3.5 ${tierColor}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-white">
                            {t(`vasya.tier_${order.tier}`)}
                          </span>
                          <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                            {t("vasya.payout_badge", { pct: order.payout_pct })}
                          </span>
                          {order.xp_bonus > 0 && (
                            <span className="rounded-md bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-bold text-blue-300">
                              +{order.xp_bonus} XP
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="rounded-lg bg-slate-950 px-2 py-0.5 font-semibold text-slate-200">
                            {targetLabel}
                          </span>
                          <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300">
                            {qualityLabel}
                          </span>
                        </div>
                      </div>
                      {order.claimed && (
                        <span className="shrink-0 rounded-lg bg-emerald-900/50 px-2 py-1 text-[10px] font-bold text-emerald-300">
                          {t("vasya.claimed_badge")}
                        </span>
                      )}
                    </div>

                    {!order.claimed && (
                      <div className="mt-3">
                        {order.matching_cars.length === 0 ? (
                          <div className="rounded-xl bg-slate-950/70 px-3 py-2 text-[11px] text-slate-500">
                            {t("vasya.no_match")}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {order.matching_cars.map((car) => {
                              const payout =
                                car.vasya_payout ?? Math.round(effectiveCarCv(car) * order.multiplier);
                              const busy = sellingVasyaKey === `${order.slot_index}_${car.id}`;
                              return (
                                <div
                                  key={car.id}
                                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-2"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-semibold text-white">
                                      {car.model.brand} {car.model.model}
                                    </div>
                                    <CarStatsBadges car={car} compact />
                                  </div>
                                  <button
                                    disabled={sellingVasyaKey !== null}
                                    onClick={() => sellToVasya(order.slot_index, car.id)}
                                    className="shrink-0 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                                  >
                                    {busy ? "..." : t("vasya.sell_btn", { amount: fmtMoney(payout) })}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MARKET SECTION BELOW ALL CARS */}
      <div ref={marketRef} className="mt-6 border-t border-white/10 pt-5">
        <div className="mb-3 flex items-center gap-2 text-base font-extrabold text-white">
          <Store className="h-5 w-5 text-amber-400" />
          Рынок и обмены
        </div>
        <MarketTab
          currentUserId={currentUserId}
          onOpenProfile={onOpenProfile}
          onRefreshDashboard={() => {
            loadGarage();
            onRefreshDashboard();
          }}
          onToast={onToast}
        />
      </div>

      {/* Car detail modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-start justify-between">
              <div>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    RARITY_STYLE[selected.model.rarity].badge
                  }`}
                >
                  {selected.model.rarity} · {selected.model.body_type}
                </span>
                <h3 className="mt-1.5 text-base font-bold text-white">
                  {selected.model.brand} {selected.model.model}
                </h3>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <CarArtwork
              slug={selected.model.image_slug}
              rarity={selected.model.rarity}
              bodyType={selected.model.body_type}
              alt={selected.model.model}
              className="mt-2 aspect-[16/10] w-full"
            />

            {(selected.year || selected.mileage_km != null || selected.docs_tier) && (
              <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px]">
                {selected.year && (
                  <div className="rounded-xl bg-slate-950 px-2.5 py-2">
                    <div className="text-[10px] text-slate-500">{t("car.stat_year")}</div>
                    <div className="font-semibold text-white">{selected.year}</div>
                  </div>
                )}
                {selected.mileage_km != null && (
                  <div className="rounded-xl bg-slate-950 px-2.5 py-2">
                    <div className="text-[10px] text-slate-500">{t("car.stat_mileage")}</div>
                    <div className="font-semibold text-white">
                      {t("car.km_short", {
                        km: Math.round(selected.mileage_km).toLocaleString(getIntlLocale()),
                      })}
                      {selected.mileage_tier && (
                        <span className="ml-1 text-[10px] text-slate-400">
                          ({t(`car.mileage_${selected.mileage_tier}`)})
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {selected.docs_tier && (
                  <div className="rounded-xl bg-slate-950 px-2.5 py-2">
                    <div className="text-[10px] text-slate-500">{t("car.stat_docs")}</div>
                    <div className="font-semibold text-white">
                      {formatDocsLabel(t, selected.docs_tier, selected.mileage_tier)}
                    </div>
                  </div>
                )}
                <div className="rounded-xl bg-slate-950 px-2.5 py-2">
                  <div className="text-[10px] text-slate-500">{t("car.stat_mult")}</div>
                  <div
                    className={`font-bold ${
                      (selected.cv_multiplier ?? 1) >= 1 ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    ×{(selected.cv_multiplier ?? 1).toFixed(2)} ({t("car.base_cv")}{" "}
                    {fmtMoney(selected.model.cv)})
                  </div>
                </div>
              </div>
            )}

            <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-slate-950 p-2.5">
                <div className="text-slate-400">{t("garage.cv_label")}</div>
                <div className="mt-0.5 font-bold text-white">{fmtMoney(selectedCv)}</div>
              </div>
              <div className="rounded-xl bg-slate-950 p-2.5">
                <div className="text-slate-400">{t("garage.npc_label")}</div>
                <div className="mt-0.5 font-bold text-emerald-400">{fmtMoney(selectedNpc)}</div>
              </div>
            </div>

            {showListForm ? (
              <div className="mt-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="text-xs text-slate-400">
                  {t("garage.list_corridor", {
                    min: fmtMoney(selectedCv * 0.7),
                    max: fmtMoney(selectedCv * 3),
                  })}
                </div>
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={listPrice}
                    onChange={(e) => setListPrice(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <button
                    onClick={putOnMarket}
                    className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-extrabold text-black"
                  >
                    {t("garage.list_btn")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-3 gap-2">
                <button
                  onClick={() => toggleShowcase(selected)}
                  className="flex items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-medium text-slate-200"
                >
                  <Star
                    className={`h-3.5 w-3.5 ${
                      selected.is_showcased ? "fill-amber-400 text-amber-400" : ""
                    }`}
                  />
                  {selected.is_showcased ? t("garage.unshowcase") : t("garage.showcase_btn")}
                </button>
                <button
                  disabled={selected.lock_type !== "NONE"}
                  onClick={() => setShowListForm(true)}
                  className="flex items-center justify-center gap-1 rounded-xl bg-amber-400 py-2.5 text-xs font-extrabold text-black disabled:opacity-40"
                >
                  <Store className="h-3.5 w-3.5" /> {t("garage.to_market")}
                </button>
                <button
                  disabled={selected.lock_type !== "NONE"}
                  onClick={() => sellNpc(selected.id)}
                  className="flex items-center justify-center gap-1 rounded-xl bg-rose-900/70 py-2.5 text-xs font-semibold text-rose-200 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> NPC
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <AnimatePresence>
        {craftResult && (
          <ContainerOpenModal
            containerRarity={craftResult.targetRarity}
            result={craftResult.res}
            onSellNpc={sellCraftedNpc}
            onClose={() => setCraftResult(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
