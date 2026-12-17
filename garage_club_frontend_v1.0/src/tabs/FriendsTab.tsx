import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Crown,
  Gift,
  Package,
  Send,
  Swords,
  Ticket,
  Trophy,
  Users,
  X,
  Zap,
} from "lucide-react";
import { apiRequest } from "../api";
import { ClanPanel } from "../components/ClanPanel";
import { TabIntroHint } from "../components/TabIntroHint";
import { emitFloatingReward } from "../components/FloatingRewards";
import { hapticError, hapticReward, hapticTap } from "../haptics";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { playCoin, playSubTabSwitch } from "../sound";
import { CarRarity } from "../types";

interface ReferralFriendItem {
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  profile_level: number;
  qualified: boolean;
  lvl5_ready: boolean;
  lvl5_claimed: boolean;
  mythic_today_ready: boolean;
  mythic_today_claimed: boolean;
}

interface LadderStepItem {
  tier: number;
  container_rarity: CarRarity;
  container_count: number;
  energy: number;
  unlocked: boolean;
  claimed: boolean;
  can_claim: boolean;
}

interface ReferralsResponse {
  bot_username: string;
  referral_link: string;
  total_invited: number;
  qualified_count: number;
  target_level: number;
  claimable_count: number;
  ladder: LadderStepItem[];
  referrals: ReferralFriendItem[];
}

interface ReferralTopItem {
  rank: number;
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  profile_level: number;
  qualified_count: number;
  total_invited: number;
}

interface Props {
  currentUserId: number | null;
  onOpenProfile: (userId: number) => void;
  onDuelCreated: () => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
  onClanBadgeChange?: (count: number) => void;
}

const DUEL_PRESETS = [5_000, 10_000, 25_000, 50_000];

export function FriendsTab({
  currentUserId,
  onOpenProfile,
  onDuelCreated,
  onRefreshDashboard,
  onToast,
  onClanBadgeChange,
}: Props) {
  const [subTab, setSubTab] = useState<"friends" | "clan">("friends");
  const [referrals, setReferrals] = useState<ReferralsResponse | null>(null);
  const [topReferrers, setTopReferrers] = useState<ReferralTopItem[]>([]);
  const [clanBadge, setClanBadge] = useState(0);
  const [claimingKey, setClaimingKey] = useState<string | null>(null);

  // Quick Duel modal state
  const [duelTarget, setDuelTarget] = useState<ReferralFriendItem | null>(null);
  const [duelBet, setDuelBet] = useState("5000");
  const [sendingDuel, setSendingDuel] = useState(false);

  // Promo code state
  const [promoCode, setPromoCode] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);

  const loadReferrals = useCallback(() => {
    apiRequest<ReferralsResponse>("/referrals/me")
      .then(setReferrals)
      .catch(() => {});
  }, []);

  const loadTopReferrers = useCallback(() => {
    apiRequest<{ top: ReferralTopItem[] }>("/referrals/top")
      .then((res) => setTopReferrers(res.top))
      .catch(() => {});
  }, []);

  const loadClanBadge = useCallback(() => {
    apiRequest<{ badge_count?: number }>("/clans/me")
      .then((r) => {
        const cnt = r.badge_count || 0;
        setClanBadge(cnt);
        onClanBadgeChange?.(cnt);
      })
      .catch(() => {});
  }, [onClanBadgeChange]);

  useEffect(() => {
    loadReferrals();
    loadTopReferrers();
    loadClanBadge();
  }, [currentUserId, loadReferrals, loadTopReferrers, loadClanBadge]);

  const shareToTelegram = () => {
    if (!referrals) return;
    const text = "Залетай в Garage Club! По моей ссылке сразу получишь +$5 000 на первые кейсы 🚗🔥";
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(
      referrals.referral_link
    )}&text=${encodeURIComponent(text)}`;

    const tg = (
      window as unknown as {
        Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } };
      }
    ).Telegram?.WebApp;

    if (tg?.openTelegramLink) {
      tg.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, "_blank");
    }
  };

  const copyReferralLink = async () => {
    if (!referrals) return;
    try {
      await navigator.clipboard.writeText(referrals.referral_link);
      onToast("Ссылка скопирована!");
    } catch {
      onToast(referrals.referral_link);
    }
  };

  const claimLadder = async (tier: number) => {
    const key = `ladder_${tier}`;
    setClaimingKey(key);
    try {
      const res = await apiRequest<{
        energy: number;
        container_rarity: string;
        container_count: number;
        dropped_cars: { brand: string; model: string; rarity: string }[];
      }>(`/referrals/ladder/${tier}/claim`, { method: "POST" });
      playCoin();
      const carsSummary =
        res.dropped_cars.length > 0
          ? res.dropped_cars
              .slice(0, 2)
              .map((c) => `${c.brand} ${c.model}`)
              .join(", ") + (res.dropped_cars.length > 2 ? ` и ещё ${res.dropped_cars.length - 2}` : "")
          : `${res.container_count}× ${res.container_rarity}`;
      onToast(`Получено +${res.energy} ⚡ и ${carsSummary}!`);
      loadReferrals();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setClaimingKey(null);
    }
  };

  const claimLvl5 = async (friendId: number) => {
    const key = `lvl5_${friendId}`;
    setClaimingKey(key);
    try {
      const res = await apiRequest<{ cash: number; energy: number }>(
        `/referrals/${friendId}/claim-lvl5`,
        { method: "POST" }
      );
      playCoin();
      onToast(`Получено +${fmtMoney(res.cash)} и +${res.energy} ⚡!`);
      loadReferrals();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setClaimingKey(null);
    }
  };

  const claimMythic = async (friendId: number) => {
    const key = `mythic_${friendId}`;
    setClaimingKey(key);
    try {
      const res = await apiRequest<{ cash: number }>(
        `/referrals/${friendId}/claim-mythic`,
        { method: "POST" }
      );
      playCoin();
      onToast(`Бонус за Mythic друга: +${fmtMoney(res.cash)}!`);
      loadReferrals();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setClaimingKey(null);
    }
  };

  const submitFriendDuel = async () => {
    if (!duelTarget || sendingDuel) return;
    const bet = Math.floor(Number(duelBet) || 0);
    if (bet < 5_000) {
      onToast(`Минимальная ставка: ${fmtMoney(5_000)}`);
      return;
    }
    setSendingDuel(true);
    try {
      await apiRequest("/duels", {
        method: "POST",
        body: JSON.stringify({ bet_amount: bet, target_id: duelTarget.user_id }),
      });
      playSubTabSwitch(); hapticTap();
      onToast(`Вызов на дуэль отправлен ${duelTarget.display_name} (${fmtMoney(bet)})!`);
      setDuelTarget(null);
      onDuelCreated();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setSendingDuel(false);
    }
  };

  const redeemPromo = async () => {
    const code = promoCode.trim();
    if (!code || promoBusy) return;
    setPromoBusy(true);
    try {
      const res = await apiRequest<{
        cash?: number;
        energy?: number;
        xp?: number;
        dropped_car?: { brand: string; model: string; rarity: string } | null;
        car?: string | null;
        message?: string;
      }>("/promo/redeem", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      playCoin();
      const isRare = Boolean(res.dropped_car || res.car);
      hapticReward(isRare);

      const parts: string[] = [];
      let delay = 0;
      if (res.cash && res.cash > 0) {
        parts.push(`+${fmtMoney(res.cash)}`);
        emitFloatingReward(`+${fmtMoney(res.cash)}`, "cash");
        delay += 160;
      }
      if (res.energy && res.energy > 0) {
        parts.push(`+${res.energy} ⚡`);
        const d = delay;
        window.setTimeout(() => emitFloatingReward(`+${res.energy} ⚡`, "energy"), d);
        delay += 160;
      }
      if (res.xp && res.xp > 0) {
        parts.push(`+${res.xp} XP`);
        const d = delay;
        window.setTimeout(() => emitFloatingReward(`+${res.xp} XP`, "xp"), d);
        delay += 160;
      }
      if (res.dropped_car) {
        const carName = `${res.dropped_car.brand} ${res.dropped_car.model}`;
        parts.push(carName);
        const d = delay;
        window.setTimeout(() => emitFloatingReward(`🚗 ${carName}`, "car"), d);
      } else if (res.car) {
        parts.push(res.car);
        const d = delay;
        window.setTimeout(() => emitFloatingReward(`🚗 ${res.car}`, "car"), d);
      }

      setPromoCode("");
      onToast(
        parts.length > 0
          ? `Промокод активирован: ${parts.join(" · ")}!`
          : res.message || "Промокод активирован!"
      );
      onRefreshDashboard();
    } catch (e) {
      hapticError();
      onToast((e as Error).message);
    } finally {
      setPromoBusy(false);
    }
  };

  const refClaimableCount = referrals?.claimable_count ?? 0;
  const qualifiedCount = referrals?.qualified_count ?? 0;
  const ladderPct = Math.min(100, Math.round((qualifiedCount / 100) * 100));
  const betNum = Math.floor(Number(duelBet) || 0);

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-extrabold text-white">
        {subTab === "clan" ? "Клан" : "Друзья"}
      </h2>

      {/* Segmented switcher: Друзья | Клан */}
      <div className="grid grid-cols-2 gap-1 rounded-full border border-white/10 bg-[#141417] p-1">
        <button
          onClick={() => {
            if (subTab !== "friends") playSubTabSwitch(); hapticTap();
            setSubTab("friends");
          }}
          className={`relative rounded-full py-2 text-xs font-bold transition ${
            subTab === "friends"
              ? "bg-zinc-800 text-white shadow"
              : "text-zinc-400 hover:text-white"
          }`}
        >
          Друзья
          {refClaimableCount > 0 && (
            <span className="absolute right-4 top-2 h-2 w-2 rounded-full bg-rose-500" />
          )}
        </button>

        <button
          onClick={() => {
            if (subTab !== "clan") playSubTabSwitch(); hapticTap();
            setSubTab("clan");
          }}
          className={`relative rounded-full py-2 text-xs font-bold transition ${
            subTab === "clan"
              ? "bg-zinc-800 text-white shadow"
              : "text-zinc-400 hover:text-white"
          }`}
        >
          Клан
          {clanBadge > 0 && (
            <span className="absolute right-4 top-2 h-2 w-2 rounded-full bg-rose-500" />
          )}
        </button>
      </div>

      {subTab === "friends" && (
        <div className="space-y-4">
          <TabIntroHint
            storageKey="friends"
            text="Приглашай друзей (зачёт с 5 LVL) ради кейсов в лестнице наград и вызывай их на дуэли прямо из списка снизу."
          />

          {/* Invite card */}
          <div className="rounded-3xl border border-amber-500/25 bg-gradient-to-b from-amber-950/20 via-[#141417] to-[#141417] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Users className="h-4 w-4 text-amber-400" />
                Пригласи друзей
              </div>
              <span className="rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/30">
                5+ LVL: {qualifiedCount} / 100
              </span>
            </div>

            <div className="mt-2.5 space-y-1.5 text-xs text-zinc-300">
              <div className="flex items-center gap-2">
                <Gift className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>
                  Другу сразу <b className="text-emerald-400">+$5 000</b> при входе по ссылке
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Gift className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  Тебе <b className="text-amber-300">+$25 000 и +50 ⚡</b> + зачёт в лестницу за{" "}
                  <b>5 LVL</b> друга
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Gift className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>
                  Каждый день <b className="text-rose-300">+$30 000</b>, если друг открыл Mythic-кейс
                </span>
              </div>
            </div>

            <div className="mt-3.5 flex gap-2">
              <button
                onClick={shareToTelegram}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-amber-400 py-3 text-xs font-extrabold text-black transition hover:bg-amber-300 active:scale-[0.98]"
              >
                <Send className="h-3.5 w-3.5" />
                Пригласить друга
              </button>
              <button
                onClick={copyReferralLink}
                title="Копировать ссылку"
                className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#09090b] px-3.5 text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* REWARD LADDER (up to 100 LVL 5+ friends) */}
          <div className="rounded-3xl border border-white/10 bg-[#141417] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Trophy className="h-4 w-4 text-amber-400" />
                Лестница наград
              </div>
              <span className="text-[11px] font-bold text-amber-300">{qualifiedCount} / 100</span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-400">
              Реферал засчитывается после достижения <b className="text-zinc-200">5 уровня</b>.
              Контейнеры Legendary и Mythic + энергия!
            </p>

            {/* Overall progress bar */}
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-500"
                style={{ width: `${ladderPct}%` }}
              />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              {(referrals?.ladder ?? []).map((step) => {
                const isMythic = step.container_rarity === "Mythic";
                const st = RARITY_STYLE[step.container_rarity];
                const busy = claimingKey === `ladder_${step.tier}`;

                return (
                  <div
                    key={step.tier}
                    className={`flex flex-col justify-between rounded-2xl border p-2.5 transition ${
                      step.claimed
                        ? "border-emerald-900/50 bg-emerald-950/20"
                        : step.can_claim
                        ? "border-amber-400 bg-amber-500/15 shadow-[0_0_16px_rgba(245,183,39,0.15)]"
                        : "border-white/10 bg-[#09090b]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                        {step.tier} {step.tier === 1 ? "друг" : step.tier < 5 ? "друга" : "друзей"}
                      </span>
                      <span className="flex items-center gap-0.5 text-[10px] font-bold text-amber-300">
                        +{step.energy}
                        <Zap className="h-2.5 w-2.5 fill-amber-300" />
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-1.5">
                      <Package
                        className={`h-4 w-4 shrink-0 ${
                          isMythic ? "text-rose-400" : "text-amber-400"
                        }`}
                      />
                      <span className={`truncate text-xs font-extrabold ${st.text}`}>
                        {step.container_count}× {step.container_rarity}
                      </span>
                    </div>

                    <div className="mt-2">
                      {step.claimed ? (
                        <div className="flex items-center justify-center gap-1 rounded-lg bg-emerald-950/60 py-1 text-[10px] font-bold text-emerald-400">
                          <Check className="h-3 w-3" /> Получено
                        </div>
                      ) : step.can_claim ? (
                        <button
                          disabled={claimingKey !== null}
                          onClick={() => claimLadder(step.tier)}
                          className="w-full rounded-lg bg-amber-400 py-1.5 text-[11px] font-extrabold text-black hover:bg-amber-300 disabled:opacity-50"
                        >
                          {busy ? "..." : "Забрать"}
                        </button>
                      ) : (
                        <div className="rounded-lg bg-zinc-900 py-1 text-center text-[10px] font-semibold text-zinc-500">
                          {qualifiedCount}/{step.tier}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* TOP REFERRERS */}
          <div className="rounded-3xl border border-white/10 bg-[#141417] p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Crown className="h-4 w-4 text-amber-400" />
                Топ рефералов
              </div>
              <span className="text-[10px] text-zinc-500">по друзьям 5+ LVL</span>
            </div>

            {topReferrers.length === 0 ? (
              <div className="rounded-2xl bg-[#09090b] py-6 text-center text-xs text-zinc-500">
                Пока никто не пригласил друзей — стань первым в топе!
              </div>
            ) : (
              <div className="space-y-1.5">
                {topReferrers.slice(0, 15).map((item) => (
                  <button
                    key={item.user_id}
                    onClick={() => onOpenProfile(item.user_id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-left text-xs transition ${
                      item.user_id === currentUserId
                        ? "border-amber-400/50 bg-amber-500/10"
                        : "border-white/5 bg-[#09090b] hover:border-white/15"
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
                      <div className="min-w-0">
                        <div className="truncate font-bold text-white">{item.display_name}</div>
                        <div className="text-[10px] text-zinc-500">
                          LVL {item.profile_level} · всего: {item.total_invited}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="font-extrabold text-amber-300">
                        {item.qualified_count} чел.
                      </div>
                      <div className="text-[9px] text-zinc-500">5+ LVL</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* FRIENDS LIST AT THE BOTTOM (Avatar, Level, Rewards + Duel button) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-sm font-bold text-white">
                Мои друзья · {referrals?.total_invited ?? 0}
              </span>
              <span className="text-[11px] text-zinc-500">Засчитано: {qualifiedCount}</span>
            </div>

            {!referrals || referrals.referrals.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#141417] py-8 text-center text-xs text-zinc-500">
                Список друзей пока пуст — отправь приглашение в Telegram!
              </div>
            ) : (
              <div className="space-y-2">
                {referrals.referrals.map((f) => (
                  <div
                    key={f.user_id}
                    className="rounded-2xl border border-white/10 bg-[#141417] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        onClick={() => onOpenProfile(f.user_id)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {f.avatar_url ? (
                          <img
                            src={f.avatar_url}
                            alt={f.display_name}
                            className="h-10 w-10 shrink-0 rounded-full border border-white/15 object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-800 text-xs font-bold text-amber-300">
                            {(f.display_name[0] || "?").toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="truncate font-bold text-white hover:text-amber-300">
                            {f.display_name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px]">
                            <span className="rounded bg-amber-400/15 px-1.5 py-0.5 font-extrabold text-amber-300">
                              LVL {f.profile_level}
                            </span>
                            {f.qualified ? (
                              <span className="font-semibold text-emerald-400">Засчитан ✓</span>
                            ) : (
                              <span className="text-zinc-500">Нужен 5 LVL</span>
                            )}
                          </div>
                        </div>
                      </button>

                      <button
                        onClick={() => {
                          playSubTabSwitch(); hapticTap();
                          setDuelTarget(f);
                          setDuelBet("5000");
                        }}
                        className="flex shrink-0 items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-400/15 px-3 py-2 text-[11px] font-extrabold text-amber-300 transition hover:bg-amber-400 hover:text-black active:scale-95"
                      >
                        <Swords className="h-3.5 w-3.5" />
                        Дуэль
                      </button>
                    </div>

                    {(f.lvl5_ready || f.mythic_today_ready || f.lvl5_claimed || f.mythic_today_claimed) && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-white/5 pt-2">
                        {f.lvl5_ready ? (
                          <button
                            disabled={claimingKey === `lvl5_${f.user_id}`}
                            onClick={() => claimLvl5(f.user_id)}
                            className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-extrabold text-black hover:bg-amber-300 disabled:opacity-50"
                          >
                            Забрать $25 000 + 50 ⚡
                          </button>
                        ) : f.lvl5_claimed ? (
                          <span className="rounded-lg bg-emerald-950/60 px-2 py-1 text-[10px] font-semibold text-emerald-400">
                            5 LVL бонус получен ✓
                          </span>
                        ) : null}

                        {f.mythic_today_ready ? (
                          <button
                            disabled={claimingKey === `mythic_${f.user_id}`}
                            onClick={() => claimMythic(f.user_id)}
                            className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-400 disabled:opacity-50"
                          >
                            Mythic сегодня: +$30 000
                          </button>
                        ) : f.mythic_today_claimed ? (
                          <span className="rounded-lg bg-rose-950/50 px-2 py-1 text-[10px] font-semibold text-rose-300">
                            Mythic сегодня получен ✓
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* PROMO CODE BLOCK */}
          <div className="rounded-3xl border border-amber-500/25 bg-gradient-to-b from-amber-950/15 via-[#141417] to-[#141417] p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Ticket className="h-4 w-4 text-amber-400" />
              Промокод
            </div>
            <p className="mt-1 text-[11px] text-zinc-400">
              Есть промокод? Введи его ниже, чтобы получить бонус на аккаунт.
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") redeemPromo();
                }}
                placeholder="Введи промокод"
                className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-[#09090b] px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white placeholder:normal-case placeholder:tracking-normal placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
              />
              <button
                type="button"
                disabled={promoBusy || !promoCode.trim()}
                onClick={redeemPromo}
                className="shrink-0 rounded-2xl bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-black transition hover:bg-amber-300 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-500"
              >
                {promoBusy ? "..." : "Активировать"}
              </button>
            </div>
          </div>
        </div>
      )}

      {subTab === "clan" && (
        <ClanPanel
          currentUserId={currentUserId}
          onOpenProfile={onOpenProfile}
          onRefreshDashboard={onRefreshDashboard}
          onToast={onToast}
          onBadgeChange={(cnt) => {
            setClanBadge(cnt);
            onClanBadgeChange?.(cnt);
          }}
        />
      )}

      {/* Quick Duel Bet Modal */}
      {duelTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center">
          <div className="w-full max-w-md rounded-3xl border border-amber-400/40 bg-[#141417] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-extrabold text-amber-300">
                <Swords className="h-4 w-4" />
                Дуэль с {duelTarget.display_name}
              </div>
              <button
                onClick={() => setDuelTarget(null)}
                className="rounded-xl bg-white/5 p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-1.5 text-xs text-zinc-400">
              Выбери ставку. Победитель заберёт{" "}
              <b className="text-emerald-400">{fmtMoney(Math.round(betNum * 2 * 0.95))}</b> (с учётом
              комиссии 5%).
            </p>

            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {DUEL_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setDuelBet(String(p))}
                  className={`rounded-xl py-2 text-xs font-bold transition ${
                    betNum === p
                      ? "bg-amber-400 text-black"
                      : "bg-[#09090b] text-zinc-300 ring-1 ring-white/10 hover:bg-zinc-800"
                  }`}
                >
                  ${p / 1000}k
                </button>
              ))}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="number"
                min={5000}
                step={500}
                value={duelBet}
                onChange={(e) => setDuelBet(e.target.value)}
                placeholder="Ставка ($)"
                className="flex-1 rounded-xl border border-white/10 bg-[#09090b] px-3 py-2.5 text-xs text-white focus:border-amber-400 focus:outline-none"
              />
              <button
                disabled={sendingDuel || betNum < 5_000}
                onClick={submitFriendDuel}
                className="rounded-xl bg-amber-400 px-5 py-2.5 text-xs font-extrabold text-black hover:bg-amber-300 disabled:opacity-45"
              >
                {sendingDuel ? "..." : "Вызвать"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
