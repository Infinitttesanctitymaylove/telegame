import { useEffect, useState } from "react";
import { CarFront, Search, Trophy } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney } from "../constants";
import { useI18n } from "../i18n";
import { playSubTabSwitch } from "../sound";
import { LeaderboardEntry, UserSearchItem } from "../types";

interface Props {
  onOpenProfile: (userId: number) => void;
  onToast: (msg: string) => void;
}

export function RatingTab({ onOpenProfile, onToast }: Props) {
  const { t } = useI18n();
  const [boardType, setBoardType] = useState<"cv" | "likes">("cv");
  const [leaders, setLeaders] = useState<LeaderboardEntry[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<UserSearchItem[]>([]);

  useEffect(() => {
    apiRequest<{ top: LeaderboardEntry[] }>(`/leaderboards/${boardType}`)
      .then((r) => setLeaders(r.top))
      .catch(() => {});
  }, [boardType]);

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

  return (
    <div className="space-y-3.5">
      <h2 className="text-lg font-extrabold text-white">Рейтинг</h2>

      <div className="flex gap-2">
        <input
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && runSearch()}
          placeholder={t("ptab.search_placeholder")}
          className="flex-1 rounded-xl border border-white/10 bg-[#141417] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
        />
        <button
          onClick={runSearch}
          className="flex items-center gap-1 rounded-xl bg-[#1f1f24] px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-700"
        >
          <Search className="h-3.5 w-3.5" /> {t("ptab.search_btn")}
        </button>
      </div>

      {searchResults.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-white/10 bg-[#141417] p-2.5">
          <div className="text-[11px] font-semibold text-zinc-400">{t("ptab.search_results")}</div>
          {searchResults.map((u) => (
            <button
              key={u.user_id}
              onClick={() => onOpenProfile(u.user_id)}
              className="flex w-full items-center justify-between rounded-xl bg-[#09090b] px-3 py-2 text-xs hover:bg-zinc-900"
            >
              <span className="font-semibold text-amber-300">{u.display_name}</span>
              <span className="text-zinc-400">
                {t("ptab.lvl_short", { level: u.season_level })} · {fmtMoney(u.total_cv)}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-[#141417] p-1">
        <button
          onClick={() => {
            if (boardType !== "cv") playSubTabSwitch();
            setBoardType("cv");
          }}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            boardType === "cv" ? "bg-amber-400 text-black" : "text-zinc-400 hover:text-white"
          }`}
        >
          {t("ptab.board_cv")}
        </button>
        <button
          onClick={() => {
            if (boardType !== "likes") playSubTabSwitch();
            setBoardType("likes");
          }}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            boardType === "likes" ? "bg-amber-400 text-black" : "text-zinc-400 hover:text-white"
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
            className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left text-xs transition ${
              item.rank === 1 && boardType === "cv"
                ? "border-amber-400/50 bg-gradient-to-r from-amber-500/15 via-[#141417] to-[#141417]"
                : "border-white/10 bg-[#141417] hover:border-amber-400/40"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-extrabold ${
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
              ) : null}
              <div className="min-w-0">
                <div className="truncate font-semibold text-white">{item.display_name}</div>
                {boardType === "cv" && typeof item.cars_count === "number" && (
                  <div className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-400">
                    <CarFront className="h-3 w-3 text-amber-400/80" />
                    <span>{item.cars_count} авто в гараже</span>
                  </div>
                )}
              </div>
            </div>
            <span className="flex shrink-0 items-center gap-1 font-bold text-amber-300">
              <Trophy className="h-3.5 w-3.5" />
              {boardType === "cv" ? fmtMoney(item.value) : item.value}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
