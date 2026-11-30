import { useEffect, useState } from "react";
import { X, Heart, UserPlus, UserCheck, Users, ArrowLeftRight, Ban, Sparkles } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { PublicProfileOut } from "../types";
import { CarArtwork } from "./CarArtwork";

interface Props {
  userId: number;
  onClose: () => void;
  onStartTrade: (target: { id: number; name: string }) => void;
  onToast: (msg: string) => void;
}

export function PublicProfileModal({ userId, onClose, onStartTrade, onToast }: Props) {
  const [profile, setProfile] = useState<PublicProfileOut | null>(null);
  const [loading, setLoading] = useState(true);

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
      onToast(res.status === "ACCEPTED" ? "Теперь вы друзья!" : "Заявка в друзья отправлена");
      load();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const blockUser = async () => {
    if (!profile) return;
    try {
      await apiRequest(`/users/${profile.user_id}/block`, { method: "POST" });
      onToast(`${profile.display_name} заблокирован`);
      onClose();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center">
      <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Профиль игрока</h3>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading || !profile ? (
          <div className="py-12 text-center text-xs text-slate-500">Загрузка профиля...</div>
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
                  Pass {profile.season_level} ур. · Друзья: {profile.friends_count} · Подписчики: {profile.followers_count}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-400">Гараж</div>
                <div className="text-sm font-bold text-emerald-400">{fmtMoney(profile.total_cv)}</div>
              </div>
            </div>

            {!profile.is_self && (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  onClick={toggleLike}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 font-semibold transition ${
                    profile.is_liked
                      ? "border-rose-500/60 bg-rose-950/50 text-rose-300"
                      : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                  }`}
                >
                  <Heart className={`h-4 w-4 ${profile.is_liked ? "fill-rose-400 text-rose-400" : ""}`} />
                  Лайк ({profile.season_likes_count})
                </button>

                <button
                  onClick={() => onStartTrade({ id: profile.user_id, name: profile.display_name })}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-500"
                >
                  <ArrowLeftRight className="h-4 w-4" /> Обмен
                </button>

                <button
                  disabled={profile.friendship_status === "ACCEPTED" || profile.friendship_status === "PENDING_SENT"}
                  onClick={sendFriend}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-2 font-medium text-slate-200 disabled:opacity-60"
                >
                  {profile.friendship_status === "ACCEPTED" ? (
                    <><UserCheck className="h-3.5 w-3.5 text-emerald-400" /> В друзьях</>
                  ) : profile.friendship_status === "PENDING_SENT" ? (
                    <>Заявка отправлена</>
                  ) : profile.friendship_status === "PENDING_RECEIVED" ? (
                    <><UserPlus className="h-3.5 w-3.5 text-amber-400" /> Принять заявку</>
                  ) : (
                    <><UserPlus className="h-3.5 w-3.5" /> В друзья</>
                  )}
                </button>

                <div className="flex gap-1.5">
                  <button
                    onClick={toggleFollow}
                    className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 py-2 font-medium text-slate-200"
                  >
                    <Users className="h-3.5 w-3.5" />
                    {profile.is_following ? "Отписаться" : "Подписаться"}
                  </button>
                  <button
                    onClick={blockUser}
                    title="Заблокировать"
                    className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-2.5 text-rose-400 hover:bg-rose-900/50"
                  >
                    <Ban className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="mb-2 text-xs font-semibold text-slate-300">
                Витрина ({profile.showcase.length}/12)
              </div>
              {profile.showcase.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 py-6 text-center text-xs text-slate-500">
                  Игрок пока не выставил машины на витрину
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
                          className="h-20"
                        />
                        <div className="mt-1.5 truncate text-[11px] font-semibold text-white">
                          {car.model.brand} {car.model.model}
                        </div>
                        <div className="text-[10px] text-emerald-400">{fmtMoney(car.model.cv)}</div>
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
