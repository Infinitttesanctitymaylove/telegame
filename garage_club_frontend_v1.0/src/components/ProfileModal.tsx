import { useCallback, useEffect, useState } from "react";
import { Award, Shield, Ticket, UserCheck, X } from "lucide-react";
import { apiRequest, getDevTelegramId, setDevTelegramId } from "../api";
import { fmtMoney } from "../constants";
import { getIntlLocale, useI18n } from "../i18n";
import { playCoin } from "../sound";
import { AchievementItem, DashboardResponse } from "../types";

interface Props {
  dashboard: DashboardResponse;
  onClose: () => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

export function ProfileModal({ dashboard, onClose, onRefreshDashboard, onToast }: Props) {
  const { t } = useI18n();
  const [achievements, setAchievements] = useState<AchievementItem[]>([]);
  const [promoCode, setPromoCode] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [devIdInput, setDevIdInput] = useState(String(getDevTelegramId()));
  const [avatarFailed, setAvatarFailed] = useState(false);

  const loadAchievements = useCallback(() => {
    apiRequest<AchievementItem[]>("/achievements")
      .then(setAchievements)
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadAchievements();
  }, [loadAchievements]);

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

  const switchDevAccount = () => {
    const num = Number(devIdInput);
    if (!num || num <= 0) return;
    setDevTelegramId(num);
    onToast(t("ptab.dev_switched", { id: num }));
    onRefreshDashboard();
    onClose();
  };

  const profLvl = dashboard.profile_level ?? 1;
  const profCur = dashboard.profile_xp_current ?? 0;
  const profNext = dashboard.profile_xp_next ?? 60;
  const profPct =
    profLvl >= 100 ? 100 : profNext > 0 ? Math.min(100, Math.round((profCur / profNext) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center">
      <div
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#0e0e11] sm:rounded-3xl"
        style={{
          paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
          <span className="text-sm font-bold text-white">Профиль</span>
          <button
            onClick={onClose}
            className="rounded-xl bg-white/5 p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3.5 overflow-y-auto p-4">
          {/* Player card */}
          <div className="rounded-2xl border border-white/10 bg-[#141417] p-4">
            <div className="flex items-center gap-3">
              {dashboard.avatar_url && !avatarFailed ? (
                <img
                  src={dashboard.avatar_url}
                  alt={dashboard.display_name}
                  onError={() => setAvatarFailed(true)}
                  className="h-14 w-14 rounded-full border-2 border-amber-400/70 object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-amber-400/70 bg-amber-500/15 text-amber-400">
                  <UserCheck className="h-7 w-7" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-base font-bold text-white">
                    {dashboard.display_name}
                  </span>
                  <span className="shrink-0 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300 ring-1 ring-amber-400/40">
                    LVL {profLvl}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-zinc-400">
                  {t("ptab.pass_info", {
                    level: dashboard.season_level,
                    xp: dashboard.season_xp,
                  })}
                </div>
              </div>
            </div>

            {/* Profile Level 1-100 Progress */}
            <div className="mt-4 rounded-xl border border-amber-500/25 bg-[#09090b] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-bold text-amber-300">
                  <Shield className="h-3.5 w-3.5" />
                  {t("ptab.profile_lvl_title")} · {profLvl}/100
                </span>
                <span className="text-[11px] font-semibold text-zinc-400">
                  {profLvl >= 100
                    ? "MAX"
                    : `${profCur.toLocaleString(getIntlLocale())} / ${profNext.toLocaleString(getIntlLocale())} XP`}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-500"
                  style={{ width: `${profPct}%` }}
                />
              </div>
              <div className="mt-1.5 text-[10px] text-zinc-500">
                {profLvl >= 100 ? t("ptab.profile_lvl_max") : t("ptab.profile_lvl_hint")}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-[#09090b] p-3">
                <div className="text-zinc-400">{t("ptab.garage_cv")}</div>
                <div className="mt-0.5 text-sm font-bold text-white">
                  {fmtMoney(dashboard.total_cv)}
                </div>
              </div>
              <div className="rounded-xl bg-[#09090b] p-3">
                <div className="text-zinc-400">{t("ptab.balance")}</div>
                <div className="mt-0.5 text-sm font-bold text-amber-400">
                  {fmtMoney(dashboard.balance)}
                </div>
              </div>
            </div>
          </div>

          {/* Promo codes card */}
          <div className="rounded-2xl border border-white/10 bg-[#141417] p-4">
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
                className="flex-1 rounded-xl border border-white/10 bg-[#09090b] px-3 py-2 text-xs font-semibold uppercase tracking-wider text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
              <button
                disabled={promoBusy || !promoCode.trim()}
                onClick={redeemPromo}
                className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-black transition hover:bg-amber-300 disabled:opacity-45"
              >
                {promoBusy ? "..." : "Активировать"}
              </button>
            </div>
          </div>

          {/* Achievements */}
          <div className="space-y-2">
            <div className="px-1 text-xs font-bold text-zinc-300">Достижения</div>
            {achievements.map((a) => {
              const pct = Math.min(100, Math.round((a.progress / a.target) * 100));
              return (
                <div
                  key={a.code}
                  className={`rounded-xl border p-3 ${
                    a.claimed
                      ? "border-emerald-900/50 bg-emerald-950/20"
                      : a.unlocked
                      ? "border-amber-400/60 bg-[#181610]"
                      : "border-white/10 bg-[#141417]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                        <Award
                          className={`h-3.5 w-3.5 ${a.unlocked ? "text-amber-400" : "text-zinc-500"}`}
                        />
                        {a.title}
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">{a.description}</div>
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
                        className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-extrabold text-black hover:bg-amber-300"
                      >
                        {t("ptab.ach_claim")}
                      </button>
                    ) : (
                      <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">
                        {a.progress}/{a.target}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className={`h-full rounded-full ${a.unlocked ? "bg-amber-400" : "bg-zinc-500"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {!import.meta.env.PROD && (
            <div className="rounded-2xl border border-white/10 bg-[#141417] p-4">
              <div className="text-xs font-semibold text-zinc-300">{t("ptab.dev_title")}</div>
              <p className="mt-1 text-[11px] text-zinc-500">{t("ptab.dev_desc")}</p>
              <div className="mt-2.5 flex gap-2">
                <input
                  type="number"
                  value={devIdInput}
                  onChange={(e) => setDevIdInput(e.target.value)}
                  className="flex-1 rounded-xl border border-white/10 bg-[#09090b] px-3 py-2 text-xs text-white"
                />
                <button
                  onClick={switchDevAccount}
                  className="rounded-xl bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-700"
                >
                  {t("ptab.dev_btn")}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
