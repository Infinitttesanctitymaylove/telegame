import { useCallback, useEffect, useState } from "react";
import {
  Award,
  Copy,
  Gift,
  Search,
  Send,
  Shield,
  Ticket,
  Trophy,
  UserCheck,
  Users,
} from "lucide-react";
import { apiRequest, getDevTelegramId, setDevTelegramId } from "../api";
import { ClanPanel } from "../components/ClanPanel";
import { fmtMoney } from "../constants";
import { getIntlLocale, useI18n } from "../i18n";
import { playCoin, playSubTabSwitch } from "../sound";
import { AchievementItem, DashboardResponse, LeaderboardEntry, UserSearchItem } from "../types";

interface ReferralFriendItem {
  user_id: number;
  display_name: string;
  profile_level: number;
  lvl5_ready: boolean;
  lvl5_claimed: boolean;
  mythic_today_ready: boolean;
  mythic_today_claimed: boolean;
}

interface ReferralsResponse {
  bot_username: string;
  referral_link: string;
  total_invited: number;
  claimable_count: number;
  referrals: ReferralFriendItem[];
}

interface Props {
  dashboard: DashboardResponse | null;
  onOpenProfile: (userId: number) => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

export function ProfileTab({ dashboard, onOpenProfile, onRefreshDashboard, onToast }: Props) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<"me" | "clans" | "top" | "ach">("me");
  const [boardType, setBoardType] = useState<"cv" | "likes">("cv");
  const [leaders, setLeaders] = useState<LeaderboardEntry[]>([]);
  const [achievements, setAchievements] = useState<AchievementItem[]>([]);
  const [referrals, setReferrals] = useState<ReferralsResponse | null>(null);
  const [clanBadge, setClanBadge] = useState(0);
  const [promoCode, setPromoCode] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [claimingKey, setClaimingKey] = useState<string | null>(null);
  const [devIdInput, setDevIdInput] = useState(String(getDevTelegramId()));
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<UserSearchItem[]>([]);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const loadReferrals = useCallback(() => {
    apiRequest<ReferralsResponse>("/referrals/me")
      .then(setReferrals)
      .catch(() => {});
  }, []);

  const loadAchievements = useCallback(() => {
    apiRequest<AchievementItem[]>("/achievements")
      .then(setAchievements)
      .catch(() => {});
  }, []);

  const loadClanBadge = useCallback(() => {
    apiRequest<{ badge_count?: number }>("/clans/me")
      .then((r) => setClanBadge(r.badge_count || 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setAvatarFailed(false);
  }, [dashboard?.avatar_url]);

  useEffect(() => {
    loadReferrals();
    loadAchievements();
    loadClanBadge();
  }, [dashboard?.user_id, loadReferrals, loadAchievements, loadClanBadge]);

  useEffect(() => {
    if (subTab === "top") {
      apiRequest<{ top: LeaderboardEntry[] }>(`/leaderboards/${boardType}`)
        .then((r) => setLeaders(r.top))
        .catch(() => {});
    }
    if (subTab === "ach") {
      loadAchievements();
    }
  }, [subTab, boardType, loadAchievements]);

  const runSearch = async () => {
    try {
      const res = await apiRequest<UserSearchItem[]>(
        `/users/search?q=${encodeURIComponent(searchQ.trim())}`
      );
      setSearchResults(res);
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const switchDevAccount = () => {
    const num = Number(devIdInput);
    if (!num || num <= 0) return;
    setDevTelegramId(num);
    onToast(t("ptab.dev_switched", { id: num }));
    onRefreshDashboard();
  };

  const redeemPromo = async () => {
    const code = promoCode.trim();
    if (!code || promoBusy) return;
    setPromoBusy(true);
    try {
      const res = await apiRequest<{
        code: string;
        reward_cash: number;
        reward_energy: number;
      }>("/promo/redeem", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      playCoin();
      setPromoCode("");
      const parts: string[] = [];
      if (res.reward_cash > 0) parts.push(`+${fmtMoney(res.reward_cash)}`);
      if (res.reward_energy > 0) parts.push(`+${res.reward_energy} ⚡`);
      onToast(`Промокод ${res.code}: ${parts.join(" и ") || "активирован!"}`);
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setPromoBusy(false);
    }
  };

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

  const profLvl = dashboard?.profile_level ?? 1;
  const profCur = dashboard?.profile_xp_current ?? 0;
  const profNext = dashboard?.profile_xp_next ?? 60;
  const profPct =
    profLvl >= 100 ? 100 : profNext > 0 ? Math.min(100, Math.round((profCur / profNext) * 100)) : 0;

  const achClaimableCount = achievements.filter((a) => a.unlocked && !a.claimed).length;
  const refClaimableCount = referrals?.claimable_count ?? 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-800 bg-slate-900 p-1">
        {(
          [
            ["me", t("ptab.me"), refClaimableCount > 0],
            ["clans", "Клан", clanBadge > 0],
            ["top", t("ptab.top"), false],
            ["ach", t("ptab.ach"), achClaimableCount > 0],
          ] as const
        ).map(([k, lbl, hasDot]) => (
          <button
            key={k}
            onClick={() => {
              if (subTab !== k) playSubTabSwitch();
              setSubTab(k);
            }}
            className={`relative truncate rounded-xl px-1 py-2 text-[11px] font-semibold transition ${
              subTab === k ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            {lbl}
            {hasDot && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-slate-900" />
            )}
          </button>
        ))}
      </div>

      {subTab === "me" && dashboard && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-center gap-3">
              {dashboard.avatar_url && !avatarFailed ? (
                <img
                  src={dashboard.avatar_url}
                  alt={dashboard.display_name}
                  onError={() => setAvatarFailed(true)}
                  className="h-12 w-12 rounded-2xl border border-slate-700 object-cover"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600/20 text-blue-400">
                  <UserCheck className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-base font-bold text-white">
                    {dashboard.display_name}
                  </span>
                  <span className="shrink-0 rounded-md border border-indigo-500/40 bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-300">
                    LVL {profLvl}
                  </span>
                </div>
                <div className="text-xs text-slate-400">
                  {t("ptab.pass_info", {
                    level: dashboard.season_level,
                    xp: dashboard.season_xp,
                  })}
                </div>
              </div>
            </div>

            {/* Profile Level 1-100 Progress */}
            <div className="mt-4 rounded-xl border border-indigo-500/30 bg-slate-950 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-bold text-indigo-300">
                  <Shield className="h-3.5 w-3.5" />
                  {t("ptab.profile_lvl_title")} · {profLvl}/100
                </span>
                <span className="text-[11px] font-semibold text-slate-400">
                  {profLvl >= 100
                    ? "MAX"
                    : `${profCur.toLocaleString(getIntlLocale())} / ${profNext.toLocaleString(getIntlLocale())} XP`}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-blue-400 transition-all duration-500"
                  style={{ width: `${profPct}%` }}
                />
              </div>
              <div className="mt-1.5 text-[10px] text-slate-500">
                {profLvl >= 100 ? t("ptab.profile_lvl_max") : t("ptab.profile_lvl_hint")}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-slate-950 p-3">
                <div className="text-slate-400">{t("ptab.garage_cv")}</div>
                <div className="mt-0.5 text-sm font-bold text-white">
                  {fmtMoney(dashboard.total_cv)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-950 p-3">
                <div className="text-slate-400">{t("ptab.balance")}</div>
                <div className="mt-0.5 text-sm font-bold text-emerald-400">
                  {fmtMoney(dashboard.balance)}
                </div>
              </div>
            </div>
          </div>

          {/* Promo codes card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Ticket className="h-4 w-4 text-amber-400" />
              Промокод
            </div>
            <div className="mt-2.5 flex gap-2">
              <input
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === "Enter" && redeemPromo()}
                placeholder="ВВЕДИТЕ КОД"
                maxLength={32}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-white placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
              />
              <button
                disabled={promoBusy || !promoCode.trim()}
                onClick={redeemPromo}
                className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-45"
              >
                {promoBusy ? "..." : "Активировать"}
              </button>
            </div>
          </div>

          {/* Telegram Referrals card */}
          <div className="rounded-2xl border border-blue-500/30 bg-gradient-to-br from-blue-950/30 via-slate-900 to-slate-900 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <Users className="h-4 w-4 text-blue-400" />
                Пригласи друзей в Telegram
              </div>
              <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                Друзей: {referrals?.total_invited ?? 0}
              </span>
            </div>

            <div className="mt-2.5 space-y-1 text-[11px] text-slate-300">
              <div className="flex items-center gap-1.5">
                <Gift className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>
                  Другу сразу <b className="text-emerald-400">+$5 000</b> при входе по ссылке
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Gift className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  Тебе <b className="text-amber-300">+$25 000 и +50 ⚡</b>, когда друг апнет 5 LVL
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Gift className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>
                  Каждый день <b className="text-rose-300">+$30 000</b>, если друг открыл Mythic-кейс
                </span>
              </div>
            </div>

            <div className="mt-3 flex gap-2">
              <button
                onClick={shareToTelegram}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white transition hover:bg-blue-500 active:scale-[0.98]"
              >
                <Send className="h-3.5 w-3.5" />
                Отправить другу в Telegram
              </button>
              <button
                onClick={copyReferralLink}
                title="Копировать ссылку"
                className="flex items-center justify-center rounded-xl border border-slate-700 bg-slate-950 px-3 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>

            {referrals && referrals.referrals.length > 0 && (
              <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3">
                {referrals.referrals.map((f) => (
                  <div
                    key={f.user_id}
                    className="rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        onClick={() => onOpenProfile(f.user_id)}
                        className="truncate font-semibold text-blue-300 hover:underline"
                      >
                        {f.display_name}
                      </button>
                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
                        LVL {f.profile_level}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {f.lvl5_ready ? (
                        <button
                          disabled={claimingKey === `lvl5_${f.user_id}`}
                          onClick={() => claimLvl5(f.user_id)}
                          className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                        >
                          Забрать $25 000 + 50 ⚡
                        </button>
                      ) : f.lvl5_claimed ? (
                        <span className="rounded-lg bg-emerald-950/60 px-2 py-1 text-[10px] font-semibold text-emerald-400">
                          5 LVL получен ✓
                        </span>
                      ) : (
                        <span className="rounded-lg bg-slate-900 px-2 py-1 text-[10px] text-slate-400">
                          До награды: {f.profile_level}/5 LVL
                        </span>
                      )}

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
                  </div>
                ))}
              </div>
            )}
          </div>

          {!import.meta.env.PROD && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs font-semibold text-slate-300">{t("ptab.dev_title")}</div>
              <p className="mt-1 text-[11px] text-slate-500">{t("ptab.dev_desc")}</p>
              <div className="mt-2.5 flex gap-2">
                <input
                  type="number"
                  value={devIdInput}
                  onChange={(e) => setDevIdInput(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
                <button
                  onClick={switchDevAccount}
                  className="rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                >
                  {t("ptab.dev_btn")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === "clans" && (
        <ClanPanel
          currentUserId={dashboard?.user_id ?? null}
          onOpenProfile={onOpenProfile}
          onRefreshDashboard={onRefreshDashboard}
          onToast={onToast}
          onBadgeChange={setClanBadge}
        />
      )}

      {subTab === "top" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && runSearch()}
              placeholder={t("ptab.search_placeholder")}
              className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
            />
            <button
              onClick={runSearch}
              className="flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700"
            >
              <Search className="h-3.5 w-3.5" /> {t("ptab.search_btn")}
            </button>
          </div>

          {searchResults.length > 0 && (
            <div className="space-y-1.5 rounded-2xl border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-[11px] font-semibold text-slate-400">
                {t("ptab.search_results")}
              </div>
              {searchResults.map((u) => (
                <button
                  key={u.user_id}
                  onClick={() => onOpenProfile(u.user_id)}
                  className="flex w-full items-center justify-between rounded-xl bg-slate-950 px-3 py-2 text-xs hover:bg-slate-800"
                >
                  <span className="font-semibold text-blue-300">{u.display_name}</span>
                  <span className="text-slate-400">
                    {t("ptab.lvl_short", { level: u.season_level })} · {fmtMoney(u.total_cv)}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={() => {
                if (boardType !== "cv") playSubTabSwitch();
                setBoardType("cv");
              }}
              className={`flex-1 rounded-xl py-2 text-xs font-semibold ${
                boardType === "cv" ? "bg-slate-800 text-white" : "bg-slate-900 text-slate-400"
              }`}
            >
              {t("ptab.board_cv")}
            </button>
            <button
              onClick={() => {
                if (boardType !== "likes") playSubTabSwitch();
                setBoardType("likes");
              }}
              className={`flex-1 rounded-xl py-2 text-xs font-semibold ${
                boardType === "likes" ? "bg-slate-800 text-white" : "bg-slate-900 text-slate-400"
              }`}
            >
              {t("ptab.board_likes")}
            </button>
          </div>

          <div className="space-y-1.5">
            {leaders.map((item) => (
              <button
                key={item.user_id}
                onClick={() => onOpenProfile(item.user_id)}
                className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-left text-xs transition hover:border-slate-700"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-800 font-bold text-amber-400">
                    {item.rank}
                  </span>
                  {item.avatar_url ? (
                    <img
                      src={item.avatar_url}
                      alt={item.display_name}
                      className="h-6 w-6 rounded-full object-cover"
                    />
                  ) : null}
                  <span className="font-semibold text-white">{item.display_name}</span>
                </div>
                <span className="flex items-center gap-1 font-bold text-emerald-400">
                  <Trophy className="h-3.5 w-3.5" />
                  {boardType === "cv" ? fmtMoney(item.value) : item.value}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {subTab === "ach" && (
        <div className="space-y-2">
          {achievements.map((a) => {
            const pct = Math.min(100, Math.round((a.progress / a.target) * 100));
            return (
              <div
                key={a.code}
                className={`rounded-xl border p-3 ${
                  a.claimed
                    ? "border-emerald-900/60 bg-emerald-950/20"
                    : a.unlocked
                    ? "border-amber-500/60 bg-slate-900"
                    : "border-slate-800 bg-slate-900"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                      <Award
                        className={`h-3.5 w-3.5 ${a.unlocked ? "text-amber-400" : "text-slate-500"}`}
                      />
                      {a.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{a.description}</div>
                  </div>
                  {a.claimed ? (
                    <span className="rounded-md bg-emerald-900/50 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      {t("ptab.ach_claimed")}
                    </span>
                  ) : a.unlocked ? (
                    <button
                      onClick={async () => {
                        try {
                          await apiRequest(`/achievements/${a.code}/claim`, { method: "POST" });
                          playCoin();
                          onToast(t("ptab.ach_claimed_toast", { title: a.title }));
                          loadAchievements();
                          onRefreshDashboard();
                        } catch (e) {
                          onToast((e as Error).message);
                        }
                      }}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
                    >
                      {t("ptab.ach_claim")}
                    </button>
                  ) : (
                    <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                      {a.progress}/{a.target}
                    </span>
                  )}
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full ${a.unlocked ? "bg-amber-400" : "bg-blue-500"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
