import { useEffect, useState } from "react";
import {
  X,
  Heart,
  UserPlus,
  UserCheck,
  Users,
  ArrowLeftRight,
  Ban,
  Sparkles,
  Swords,
} from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { playSubTabSwitch } from "../sound";
import { PublicProfileOut } from "../types";
import { CarArtwork } from "./CarArtwork";

interface Props {
  userId: number;
  onClose: () => void;
  onStartTrade: (target: { id: number; name: string }) => void;
  onDuelCreated?: () => void;
  onToast: (msg: string) => void;
}

const DUEL_PRESETS = [5_000, 10_000, 25_000, 50_000];

export function PublicProfileModal({
  userId,
  onClose,
  onStartTrade,
  onDuelCreated,
  onToast,
}: Props) {
  const { t } = useI18n();
  const [profile, setProfile] = useState<PublicProfileOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [showDuelForm, setShowDuelForm] = useState(false);
  const [duelBet, setDuelBet] = useState("5000");
  const [sendingDuel, setSendingDuel] = useState(false);

  const load = () => {
    setLoading(true);
    apiRequest<PublicProfileOut>(`/users/${userId}/profile`)
      .then(setProfile)
      .catch((e) => {
        onToast((e as Error).message);
        onClose();
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setShowDuelForm(false);
    setDuelBet("5000");
    load();
  }, [userId]);

  const toggleLike = async () => {
    if (!profile) return;
    try {
      const res = await apiRequest<{ liked: boolean; season_likes_count: number }>(
        `/users/${profile.user_id}/like`,
        { method: "POST" }
      );
      setProfile({
        ...profile,
        is_liked: res.liked,
        season_likes_count: res.season_likes_count,
      });
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const toggleFollow = async () => {
    if (!profile) return;
    try {
      const method = profile.is_following ? "DELETE" : "POST";
      const res = await apiRequest<{ following: boolean }>(`/users/${profile.user_id}/follow`, {
        method,
      });
      setProfile({
        ...profile,
        is_following: res.following,
        followers_count: Math.max(0, profile.followers_count + (res.following ? 1 : -1)),
      });
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const sendFriend = async () => {
    if (!profile) return;
    try {
      const res = await apiRequest<{ status: string }>(`/users/${profile.user_id}/friend-request`, {
        method: "POST",
      });
      onToast(
        res.status === "ACCEPTED" ? t("profile.now_friends") : t("profile.friend_request_sent")
      );
      load();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const blockUser = async () => {
    if (!profile) return;
    try {
      await apiRequest(`/users/${profile.user_id}/block`, { method: "POST" });
      onToast(t("profile.blocked_toast", { name: profile.display_name }));
      onClose();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const sendPrivateDuel = async () => {
    if (!profile || sendingDuel) return;
    const bet = Math.floor(Number(duelBet) || 0);
    if (bet < 5_000) {
      onToast(t("err.MIN_DUEL_BET", { amount: fmtMoney(5_000) }));
      return;
    }
    setSendingDuel(true);
    try {
      await apiRequest("/duels", {
        method: "POST",
        body: JSON.stringify({ bet_amount: bet, target_id: profile.user_id }),
      });
      playSubTabSwitch();
      onToast(
        t("duel.created_private", { amount: fmtMoney(bet), name: profile.display_name })
      );
      onClose();
      onDuelCreated?.();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setSendingDuel(false);
    }
  };

  const betNum = Math.floor(Number(duelBet) || 0);
  const potentialPayout = Math.round(betNum * 2 * 0.95);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center">
      <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">{t("profile.title")}</h3>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading || !profile ? (
          <div className="py-12 text-center text-xs text-slate-500">{t("profile.loading")}</div>
        ) : (
          <div className="mt-3 space-y-3.5">
            <div className="flex items-center justify-between rounded-2xl bg-slate-950 p-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold text-white">{profile.display_name}</span>
                  {profile.has_premium_pass && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      <Sparkles className="h-2.5 w-2.5" /> PRO
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  {t("profile.pass_stats", {
                    level: profile.season_level,
                    friends: profile.friends_count,
                    followers: profile.followers_count,
                  })}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-400">{t("profile.garage")}</div>
                <div className="text-sm font-bold text-emerald-400">
                  {fmtMoney(profile.total_cv)}
                </div>
              </div>
            </div>

            {!profile.is_self && (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    onClick={toggleLike}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 font-semibold transition ${
                      profile.is_liked
                        ? "border-rose-500/60 bg-rose-950/50 text-rose-300"
                        : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                    }`}
                  >
                    <Heart
                      className={`h-4 w-4 ${profile.is_liked ? "fill-rose-400 text-rose-400" : ""}`}
                    />
                    {t("profile.like", { count: profile.season_likes_count })}
                  </button>

                  <button
                    onClick={() => onStartTrade({ id: profile.user_id, name: profile.display_name })}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-500"
                  >
                    <ArrowLeftRight className="h-4 w-4" /> {t("profile.trade")}
                  </button>

                  <button
                    onClick={() => {
                      playSubTabSwitch();
                      setShowDuelForm((v) => !v);
                    }}
                    className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/15 py-2.5 font-bold text-amber-300 transition hover:bg-amber-500/25"
                  >
                    <Swords className="h-4 w-4" /> {t("profile.duel_btn")}
                  </button>

                  <button
                    disabled={
                      profile.friendship_status === "ACCEPTED" ||
                      profile.friendship_status === "PENDING_SENT"
                    }
                    onClick={sendFriend}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-2 font-medium text-slate-200 disabled:opacity-60"
                  >
                    {profile.friendship_status === "ACCEPTED" ? (
                      <>
                        <UserCheck className="h-3.5 w-3.5 text-emerald-400" />{" "}
                        {t("profile.in_friends")}
                      </>
                    ) : profile.friendship_status === "PENDING_SENT" ? (
                      <>{t("profile.request_sent")}</>
                    ) : profile.friendship_status === "PENDING_RECEIVED" ? (
                      <>
                        <UserPlus className="h-3.5 w-3.5 text-amber-400" />{" "}
                        {t("profile.accept_request")}
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-3.5 w-3.5" /> {t("profile.add_friend")}
                      </>
                    )}
                  </button>

                  <div className="flex gap-1.5">
                    <button
                      onClick={toggleFollow}
                      className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 py-2 font-medium text-slate-200"
                    >
                      <Users className="h-3.5 w-3.5" />
                      {profile.is_following ? t("profile.unfollow") : t("profile.follow")}
                    </button>
                    <button
                      onClick={blockUser}
                      title={t("profile.block")}
                      className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-2.5 text-rose-400 hover:bg-rose-900/50"
                    >
                      <Ban className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {showDuelForm && (
                  <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-slate-950 p-3 text-xs">
                    <div className="text-[11px] text-slate-300">
                      {t("profile.private_duel_desc", {
                        name: profile.display_name,
                        payout: fmtMoney(potentialPayout),
                      })}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DUEL_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setDuelBet(String(p))}
                          className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                            betNum === p
                              ? "bg-amber-500 text-slate-950"
                              : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                          }`}
                        >
                          {fmtMoney(p)}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={5000}
                        step={500}
                        value={duelBet}
                        onChange={(e) => setDuelBet(e.target.value)}
                        className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                        placeholder={t("duel.bet_placeholder")}
                      />
                      <button
                        disabled={sendingDuel || betNum < 5_000}
                        onClick={sendPrivateDuel}
                        className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500"
                      >
                        {sendingDuel ? "..." : t("profile.send_duel_btn")}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            <div>
              <div className="mb-2 text-xs font-semibold text-slate-300">
                {t("profile.showcase", { count: profile.showcase.length })}
              </div>
              {profile.showcase.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 py-6 text-center text-xs text-slate-500">
                  {t("profile.showcase_empty")}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {profile.showcase.map((car) => {
                    const st = RARITY_STYLE[car.model.rarity];
                    return (
                      <div key={car.id} className={`rounded-xl border ${st.border} bg-slate-950 p-2`}>
                        <CarArtwork
                          slug={car.model.image_slug}
                          rarity={car.model.rarity}
                          bodyType={car.model.body_type}
                          alt={car.model.model}
                          className="aspect-[16/10] w-full"
                        />
                        <div className="mt-1.5 truncate text-[11px] font-semibold text-white">
                          {car.model.brand} {car.model.model}
                        </div>
                        <div className="text-[10px] text-emerald-400">
                          {fmtMoney(car.model.cv)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
