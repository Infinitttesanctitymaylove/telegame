import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  Crown,
  Gift,
  LogOut,
  MessageSquare,
  Plus,
  ScrollText,
  Search,
  Send,
  Shield,
  Swords,
  Trophy,
  UserMinus,
  UserPlus,
  Zap,
} from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney } from "../constants";
import { playCoin, playSubTabSwitch } from "../sound";

interface ClanMemberOut {
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  profile_level: number;
  role: "LEADER" | "OFFICER" | "MEMBER";
  total_cv: number;
  war_points: number;
  donated_total: number;
  is_online: boolean;
  is_active_today: boolean;
}

interface ChestTierItem {
  tier: number;
  energy: number;
  cash: number;
  unlocked: boolean;
  claimed: boolean;
  can_claim: boolean;
  remaining: number;
}

interface WarSummary {
  id: number;
  status: "SEARCHING" | "ACTIVE" | "FINISHED";
  my_score: number;
  opp_score: number;
  opponent_name: string | null;
  opponent_tag: string | null;
  winner_clan_id: number | null;
  is_winner: boolean;
  ends_at: string | null;
  reward_claimable: boolean;
}

interface MyClanOut {
  id: number;
  name: string;
  tag: string;
  description: string;
  is_open: boolean;
  level: number;
  max_level: number;
  xp: number;
  xp_to_next: number;
  can_upgrade: boolean;
  max_members: number;
  member_count: number;
  active_today: number;
  rank: number;
  total_cv: number;
  wins: number;
  losses: number;
  my_role: "LEADER" | "OFFICER" | "MEMBER";
  unread_chat: number;
  invite_link: string;
  war_reward_preview: { cash: number; energy: number };
  war: WarSummary | null;
  daily_chest: {
    active_today: number;
    member_count: number;
    my_quests_done: number;
    required_quests: number;
    me_active: boolean;
    tiers: ChestTierItem[];
  };
  members: ClanMemberOut[];
}

interface ClanTopItem {
  id: number;
  name: string;
  tag: string;
  description: string;
  level: number;
  wins: number;
  member_count: number;
  max_members: number;
  total_cv: number;
}

interface ClanWarDetail {
  my_role: "LEADER" | "OFFICER" | "MEMBER";
  tasks: { title: string; desc: string }[];
  reward_win: { cash: number; energy: number };
  reward_lose: { cash: number; energy: number };
  min_points: number;
  war: {
    id: number;
    status: "SEARCHING" | "ACTIVE" | "FINISHED";
    my_clan: { id: number; name: string; tag: string; level: number; score: number };
    opponent: { id: number; name: string; tag: string; level: number; score: number } | null;
    winner_clan_id: number | null;
    is_winner: boolean;
    started_at: string | null;
    ends_at: string | null;
    my_points: number;
    reward_claimed: boolean;
    can_claim: boolean;
    participants: { user_id: number; display_name: string; points: number }[];
  } | null;
}

interface ClanChatMsg {
  id: number;
  user_id: number;
  display_name: string;
  content: string;
  created_at: string | null;
}

interface ClanLogItem {
  id: number;
  event_type: string;
  text: string;
  created_at: string | null;
}

interface Props {
  currentUserId: number | null;
  onOpenProfile: (userId: number) => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
  onBadgeChange?: (count: number) => void;
}

function fmtShortMoney(val: number): string {
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)} млрд`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} млн`;
  if (val >= 10_000) return `${Math.round(val / 1_000)} тыс`;
  return fmtMoney(val);
}

function fmtTimeLeft(iso: string | null): string {
  if (!iso) return "";
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return "Завершается...";
  const totalMin = Math.floor(diff / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}ч ${m}м`;
}

export function ClanPanel({
  currentUserId,
  onOpenProfile,
  onRefreshDashboard,
  onToast,
  onBadgeChange,
}: Props) {
  const [loading, setLoading] = useState(true);
  const [myClan, setMyClan] = useState<MyClanOut | null>(null);
  const [createCost, setCreateCost] = useState(50_000);
  const [screen, setScreen] = useState<"main" | "war" | "chat" | "top" | "logs">("main");
  const [memberSort, setMemberSort] = useState<"power" | "points" | "online">("power");

  const [showDonate, setShowDonate] = useState(false);
  const [busy, setBusy] = useState(false);

  // Create clan form
  const [showCreate, setShowCreate] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [descInput, setDescInput] = useState("");

  // Sub-screens data
  const [topClans, setTopClans] = useState<ClanTopItem[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [warData, setWarData] = useState<ClanWarDetail | null>(null);
  const [messages, setMessages] = useState<ClanChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [logs, setLogs] = useState<ClanLogItem[]>([]);

  const loadMyClan = useCallback(() => {
    apiRequest<{ clan: MyClanOut | null; create_cost: number; badge_count: number }>("/clans/me")
      .then((res) => {
        setMyClan(res.clan);
        setCreateCost(res.create_cost || 50_000);
        onBadgeChange?.(res.badge_count || 0);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [onBadgeChange]);

  const loadTopClans = useCallback((q = "") => {
    const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
    apiRequest<{ clans: ClanTopItem[] }>(`/clans/top${query}`)
      .then((res) => setTopClans(res.clans))
      .catch(() => {});
  }, []);

  const loadWar = useCallback(() => {
    apiRequest<ClanWarDetail>("/clans/war")
      .then(setWarData)
      .catch(() => {});
  }, []);

  const loadChat = useCallback(() => {
    apiRequest<{ messages: ClanChatMsg[] }>("/clans/chat")
      .then((res) => setMessages(res.messages))
      .catch(() => {});
  }, []);

  const loadLogs = useCallback(() => {
    apiRequest<{ logs: ClanLogItem[] }>("/clans/logs")
      .then((res) => setLogs(res.logs))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadMyClan();
    loadTopClans();
  }, [loadMyClan, loadTopClans]);

  useEffect(() => {
    if (!myClan) return;
    if (screen === "war") loadWar();
    if (screen === "top") loadTopClans(searchQ);
    if (screen === "logs") loadLogs();
    if (screen === "chat") {
      loadChat();
      const id = setInterval(loadChat, 5000);
      return () => clearInterval(id);
    }
  }, [screen, myClan, loadWar, loadTopClans, loadLogs, loadChat, searchQ]);

  const sortedMembers = useMemo(() => {
    if (!myClan) return [];
    const list = [...myClan.members];
    if (memberSort === "power") {
      list.sort((a, b) => b.total_cv - a.total_cv);
    } else if (memberSort === "points") {
      list.sort((a, b) => b.war_points - a.war_points || b.total_cv - a.total_cv);
    } else {
      list.sort((a, b) => Number(b.is_online) - Number(a.is_online) || b.total_cv - a.total_cv);
    }
    return list;
  }, [myClan, memberSort]);

  const handleCreate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiRequest("/clans/create", {
        method: "POST",
        body: JSON.stringify({
          name: nameInput.trim(),
          tag: tagInput.trim().toUpperCase(),
          description: descInput.trim(),
        }),
      });
      playCoin();
      onToast("Клан создан!");
      setShowCreate(false);
      setNameInput("");
      setTagInput("");
      setDescInput("");
      loadMyClan();
      loadTopClans();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (clanId: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ clan_name: string }>(`/clans/${clanId}/join`, {
        method: "POST",
      });
      playCoin();
      onToast(`Вы вступили в клан ${res.clan_name}!`);
      setScreen("main");
      loadMyClan();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiRequest("/clans/leave", { method: "POST" });
      onToast("Вы покинули клан");
      setScreen("main");
      loadMyClan();
      loadTopClans();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDonate = async (amount: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ xp_gained: number }>("/clans/donate", {
        method: "POST",
        body: JSON.stringify({ amount }),
      });
      playCoin();
      onToast(`Взнос ${fmtMoney(amount)}: +${res.xp_gained} опыта клану!`);
      setShowDonate(false);
      loadMyClan();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUpgrade = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ level: number }>("/clans/upgrade", { method: "POST" });
      playCoin();
      onToast(`Клан улучшен до ${res.level} уровня!`);
      loadMyClan();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleClaimChest = async (tier: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ cash: number; energy: number }>(
        `/clans/chest/${tier}/claim`,
        { method: "POST" }
      );
      playCoin();
      onToast(`Сундук дня: +${fmtMoney(res.cash)} и +${res.energy} ⚡!`);
      loadMyClan();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleStartWar = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ status: string }>("/clans/war/start", { method: "POST" });
      playCoin();
      onToast(
        res.status === "ACTIVE"
          ? "Соперник найден! Битва кланов (48ч) началась!"
          : "Клан в поиске соперника..."
      );
      loadWar();
      loadMyClan();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleClaimWarReward = async (warId: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ cash: number; energy: number }>(
        `/clans/war/${warId}/claim`,
        { method: "POST" }
      );
      playCoin();
      onToast(`Награда за битву: +${fmtMoney(res.cash)} и +${res.energy} ⚡!`);
      loadWar();
      loadMyClan();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleInviteToClan = () => {
    if (!myClan) return;
    const text = `Залетай в наш клан [${myClan.tag}] ${myClan.name} в Garage Club! Вместе заберём битву кланов и сундуки дня 🚗🔥`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(
      myClan.invite_link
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

  const handleSendChat = async () => {
    const content = chatInput.trim();
    if (!content || busy) return;
    setBusy(true);
    try {
      const msg = await apiRequest<ClanChatMsg>("/clans/chat", {
        method: "POST",
        body: JSON.stringify({ content }),
      });
      setMessages((prev) => [...prev, msg]);
      setChatInput("");
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleKick = async (uid: number) => {
    if (busy) return;
    setBusy(true);
    try {
      await apiRequest(`/clans/kick/${uid}`, { method: "POST" });
      onToast("Участник исключён");
      loadMyClan();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOfficer = async (m: ClanMemberOut) => {
    if (busy) return;
    setBusy(true);
    const nextRole = m.role === "OFFICER" ? "MEMBER" : "OFFICER";
    try {
      await apiRequest(`/clans/role/${m.user_id}`, {
        method: "POST",
        body: JSON.stringify({ role: nextRole }),
      });
      onToast(nextRole === "OFFICER" ? "Назначен офицером" : "Снят с офицеров");
      loadMyClan();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="py-10 text-center text-xs text-slate-500">Загрузка кланов...</div>;
  }

  // NOT IN A CLAN
  if (!myClan) {
    return (
      <div className="space-y-3">
        <div className="rounded-2xl border border-rose-500/30 bg-gradient-to-br from-rose-950/30 via-slate-900 to-slate-900 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-white">Вы ещё не в клане</div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                Вступайте в клан, участвуйте в битвах 48ч, открывайте Сундук дня и качайте клан до 10 LVL.
              </div>
            </div>
            <button
              onClick={() => setShowCreate((v) => !v)}
              className="flex shrink-0 items-center gap-1 rounded-xl bg-rose-500 px-3 py-2 text-xs font-bold text-white hover:bg-rose-400"
            >
              <Plus className="h-3.5 w-3.5" /> Создать
            </button>
          </div>

          {showCreate && (
            <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  maxLength={32}
                  placeholder="Название клана"
                  className="col-span-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-rose-400 focus:outline-none"
                />
                <input
                  value={tagInput}
                  onChange={(e) =>
                    setTagInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
                  }
                  maxLength={6}
                  placeholder="ТЕГ"
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold uppercase text-white focus:border-rose-400 focus:outline-none"
                />
              </div>
              <input
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                maxLength={160}
                placeholder="Описание клана (необязательно)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-rose-400 focus:outline-none"
              />
              <button
                disabled={busy || nameInput.trim().length < 3 || tagInput.trim().length < 2}
                onClick={handleCreate}
                className="w-full rounded-xl bg-amber-500 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-45"
              >
                Создать клан за {fmtMoney(createCost)}
              </button>
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && loadTopClans(searchQ)}
            placeholder="Поиск клана по названию или тегу..."
            className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
          />
          <button
            onClick={() => loadTopClans(searchQ)}
            className="flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700"
          >
            <Search className="h-3.5 w-3.5" /> Найти
          </button>
        </div>

        {topClans.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 py-8 text-center text-xs text-slate-500">
            Кланов пока нет — создайте первый!
          </div>
        ) : (
          <div className="space-y-2">
            {topClans.map((c, idx) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-800 text-[10px] font-bold text-amber-400">
                      {idx + 1}
                    </span>
                    <span className="shrink-0 font-extrabold text-amber-400">[{c.tag}]</span>
                    <span className="truncate font-bold text-white">{c.name}</span>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
                      LVL {c.level}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                    <span className="font-semibold text-emerald-400">{fmtShortMoney(c.total_cv)}</span>
                    <span>
                      {c.member_count}/{c.max_members} чел.
                    </span>
                    <span>Побед: {c.wins}</span>
                  </div>
                </div>
                {c.member_count < c.max_members && (
                  <button
                    disabled={busy}
                    onClick={() => handleJoin(c.id)}
                    className="shrink-0 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-45"
                  >
                    Вступить
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // SUB-SCREEN HEADER
  const SubHeader = ({ title }: { title: string }) => (
    <button
      onClick={() => {
        playSubTabSwitch();
        setScreen("main");
        loadMyClan();
      }}
      className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white"
    >
      <ArrowLeft className="h-4 w-4" /> Назад · <span className="text-white">{title}</span>
    </button>
  );

  // WAR SCREEN
  if (screen === "war") {
    const w = warData?.war;
    const totalScore = (w?.my_clan.score ?? 0) + (w?.opponent?.score ?? 0);
    const myPct = totalScore > 0 ? Math.round(((w?.my_clan.score ?? 0) / totalScore) * 100) : 50;
    const canStart =
      (warData?.my_role === "LEADER" || warData?.my_role === "OFFICER") &&
      (!w || w.status === "FINISHED");

    return (
      <div className="space-y-3">
        <SubHeader title="Битва кланов (48ч)" />

        <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-950/30 via-slate-900 to-slate-900 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Swords className="h-4 w-4 text-amber-400" />
              {!w
                ? "Битва не запущена"
                : w.status === "SEARCHING"
                ? "Поиск соперника..."
                : w.status === "ACTIVE"
                ? "Идёт битва кланов"
                : w.is_winner
                ? "Победа! +1 LVL клану"
                : w.winner_clan_id === null
                ? "Ничья"
                : "Поражение"}
            </div>
            {w?.status === "ACTIVE" && w.ends_at && (
              <span className="flex items-center gap-1 rounded-lg bg-slate-950 px-2 py-1 text-[11px] font-bold text-amber-300">
                <Clock className="h-3.5 w-3.5" /> {fmtTimeLeft(w.ends_at)}
              </span>
            )}
          </div>

          {w && w.opponent && (
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-blue-300">
                  [{w.my_clan.tag}] {w.my_clan.name}
                </span>
                <span className="text-rose-300">
                  [{w.opponent.tag}] {w.opponent.name}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-lg font-extrabold">
                <span className="text-white">{w.my_clan.score}</span>
                <span className="text-xs font-semibold text-slate-500">VS</span>
                <span className="text-white">{w.opponent.score}</span>
              </div>
              <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-rose-500/80">
                <div
                  className="h-full bg-blue-500 transition-all duration-500"
                  style={{ width: `${myPct}%` }}
                />
              </div>
            </div>
          )}

          {warData && (
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl bg-slate-950/80 p-2.5">
                <div className="text-slate-400">Награда за победу</div>
                <div className="mt-0.5 font-bold text-amber-300">
                  {fmtMoney(warData.reward_win.cash)} + {warData.reward_win.energy} ⚡ + 1 LVL
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/80 p-2.5">
                <div className="text-slate-400">Твой вклад</div>
                <div className="mt-0.5 font-bold text-white">
                  {w?.my_points ?? 0} очков (мин. {warData.min_points})
                </div>
              </div>
            </div>
          )}

          {w?.can_claim && (
            <button
              disabled={busy}
              onClick={() => handleClaimWarReward(w.id)}
              className="mt-3 w-full rounded-xl bg-amber-500 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Забрать награду за битву
            </button>
          )}

          {canStart && (
            <button
              disabled={busy}
              onClick={handleStartWar}
              className="mt-3 w-full rounded-xl bg-rose-500 py-2.5 text-xs font-bold text-white hover:bg-rose-400 disabled:opacity-50"
            >
              Начать битву кланов (48ч)
            </button>
          )}
        </div>

        {/* Tasks that earn war points */}
        {warData && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
            <div className="mb-2 text-xs font-bold text-white">Как набирать очки в битве</div>
            <div className="space-y-2">
              {warData.tasks.map((task) => (
                <div key={task.title} className="rounded-xl bg-slate-950 px-3 py-2">
                  <div className="text-xs font-semibold text-amber-300">{task.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{task.desc}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Participants contribution */}
        {w && w.participants.length > 0 && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
            <div className="mb-2 text-xs font-bold text-white">Вклад участников</div>
            <div className="space-y-1.5">
              {w.participants.map((p, i) => (
                <div
                  key={p.user_id}
                  className="flex items-center justify-between rounded-xl bg-slate-950 px-3 py-2 text-xs"
                >
                  <button
                    onClick={() => onOpenProfile(p.user_id)}
                    className="flex items-center gap-2 font-semibold text-slate-200 hover:text-blue-300"
                  >
                    <span className="text-slate-500">#{i + 1}</span>
                    <span>{p.display_name}</span>
                  </button>
                  <span className="font-bold text-amber-300">{p.points} очк.</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // CHAT SCREEN
  if (screen === "chat") {
    return (
      <div className="space-y-2">
        <SubHeader title={`Чат [${myClan.tag}]`} />
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3">
          <div className="h-80 space-y-2 overflow-y-auto rounded-xl bg-slate-950 p-2.5">
            {messages.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Пока сообщений нет — напишите первым!
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className="rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs">
                  <button
                    onClick={() => onOpenProfile(m.user_id)}
                    className="font-bold text-blue-300 hover:underline"
                  >
                    {m.display_name}
                  </button>
                  <div className="mt-0.5 break-words text-slate-200">{m.content}</div>
                </div>
              ))
            )}
          </div>
          <div className="mt-2.5 flex gap-2">
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSendChat()}
              maxLength={300}
              placeholder="Сообщение клану..."
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
            />
            <button
              disabled={busy || !chatInput.trim()}
              onClick={handleSendChat}
              className="flex items-center justify-center rounded-xl bg-blue-600 px-3.5 text-white hover:bg-blue-500 disabled:opacity-45"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // TOP CLANS SCREEN
  if (screen === "top") {
    return (
      <div className="space-y-3">
        <SubHeader title="Топ кланов" />
        <div className="flex gap-2">
          <input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && loadTopClans(searchQ)}
            placeholder="Поиск по названию или тегу..."
            className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
          />
          <button
            onClick={() => loadTopClans(searchQ)}
            className="rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700"
          >
            Найти
          </button>
        </div>
        <div className="space-y-2">
          {topClans.map((c, idx) => (
            <div
              key={c.id}
              className={`flex items-center justify-between rounded-2xl border p-3 text-xs ${
                c.id === myClan.id
                  ? "border-amber-500/50 bg-amber-950/20"
                  : "border-slate-800 bg-slate-900"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-800 text-[10px] font-bold text-amber-400">
                    {idx + 1}
                  </span>
                  <span className="font-extrabold text-amber-400">[{c.tag}]</span>
                  <span className="truncate font-bold text-white">{c.name}</span>
                </div>
                <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="font-semibold text-emerald-400">{fmtShortMoney(c.total_cv)}</span>
                  <span>LVL {c.level}</span>
                  <span>
                    {c.member_count}/{c.max_members}
                  </span>
                  <span>Побед: {c.wins}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // LOGS SCREEN
  if (screen === "logs") {
    return (
      <div className="space-y-2">
        <SubHeader title="Журнал клана" />
        <div className="space-y-1.5">
          {logs.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900 py-8 text-center text-xs text-slate-500">
              Событий пока нет
            </div>
          ) : (
            logs.map((l) => (
              <div
                key={l.id}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200"
              >
                {l.text}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // MAIN CLAN SCREEN (inspired by user's screenshot)
  const emblemLetter = (myClan.name[0] || myClan.tag[0] || "C").toUpperCase();
  const nextChest = myClan.daily_chest.tiers.find((t) => !t.unlocked);

  return (
    <div className="space-y-3">
      {/* Clan Header Card */}
      <div className="rounded-3xl border border-rose-500/20 bg-gradient-to-b from-rose-950/35 via-slate-900/95 to-slate-900 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-rose-500/70 bg-rose-950/60 text-lg font-extrabold text-rose-400">
              {emblemLetter}
            </div>
            <div className="min-w-0">
              <div className="truncate text-base font-extrabold text-white">
                <span className="mr-1.5 text-amber-400">[{myClan.tag}]</span>
                {myClan.name}
              </div>
              <div className="text-[11px] text-slate-400">
                {myClan.is_open ? "Вход открытый" : "По заявкам"} · Побед в войнах: {myClan.wins}
              </div>
            </div>
          </div>

          <button
            disabled={busy}
            onClick={handleLeave}
            title="Выйти из клана"
            className="rounded-xl border border-slate-800 bg-slate-950/70 p-2 text-slate-400 hover:text-rose-400"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>

        {/* 5 Stat Tiles */}
        <div className="mt-4 grid grid-cols-5 gap-1.5 text-center">
          <div className="rounded-xl bg-slate-950/70 px-1 py-2">
            <div className="text-xs font-extrabold text-white">{myClan.rank}</div>
            <div className="mt-0.5 text-[9px] text-slate-400">место</div>
          </div>
          <div className="rounded-xl bg-slate-950/70 px-1 py-2">
            <div className="truncate text-xs font-extrabold text-white">
              {fmtShortMoney(myClan.total_cv)}
            </div>
            <div className="mt-0.5 text-[9px] text-slate-400">сила</div>
          </div>
          <div className="rounded-xl bg-slate-950/70 px-1 py-2">
            <div className="text-xs font-extrabold text-white">{myClan.active_today}</div>
            <div className="mt-0.5 text-[9px] text-slate-400">активных</div>
          </div>
          <div className="rounded-xl bg-slate-950/70 px-1 py-2">
            <div className="text-xs font-extrabold text-white">
              {myClan.member_count}/{myClan.max_members}
            </div>
            <div className="mt-0.5 text-[9px] text-slate-400">участники</div>
          </div>
          <div className="rounded-xl bg-slate-950/70 px-1 py-2">
            <div className="text-xs font-extrabold text-amber-400">{myClan.level}</div>
            <div className="mt-0.5 text-[9px] text-slate-400">уровень</div>
          </div>
        </div>
      </div>

      {/* Donate Banner */}
      {myClan.level < myClan.max_level && (
        <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-950/35 via-slate-900 to-slate-900 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-sm font-black text-amber-400">
                $
              </div>
              <div>
                <div className="text-xs font-bold text-white">Сделай взнос</div>
                <div className="text-[11px] text-slate-400">
                  клан ближе к {myClan.level + 1}-му уровню
                </div>
              </div>
            </div>
            <button
              onClick={() => setShowDonate((v) => !v)}
              className="rounded-full bg-amber-400 px-4 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
            >
              Внести
            </button>
          </div>

          {showDonate && (
            <div className="mt-3 grid grid-cols-4 gap-1.5 border-t border-slate-800 pt-2.5">
              {[10_000, 25_000, 50_000, 100_000].map((amt) => (
                <button
                  key={amt}
                  disabled={busy}
                  onClick={() => handleDonate(amt)}
                  className="rounded-xl bg-slate-950 py-2 text-[11px] font-bold text-amber-300 ring-1 ring-amber-500/40 hover:bg-amber-500/20 disabled:opacity-45"
                >
                  ${amt / 1000}k
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Chat & Invite Buttons */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          onClick={() => {
            playSubTabSwitch();
            setScreen("chat");
          }}
          className="flex items-center justify-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 py-3 text-xs font-bold text-white hover:bg-slate-800"
        >
          <MessageSquare className="h-4 w-4 text-slate-300" />
          <span>Чат клана</span>
          {myClan.unread_chat > 0 && (
            <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">
              {myClan.unread_chat}
            </span>
          )}
        </button>

        <button
          onClick={handleInviteToClan}
          className="flex items-center justify-center gap-2 rounded-2xl bg-rose-500 py-3 text-xs font-bold text-white hover:bg-rose-400 active:scale-[0.99]"
        >
          <UserPlus className="h-4 w-4" />
          <span>Пригласить</span>
        </button>
      </div>

      {/* Clan War Card */}
      <button
        onClick={() => {
          playSubTabSwitch();
          setScreen("war");
        }}
        className="relative flex w-full items-center justify-between rounded-2xl border border-slate-800 bg-slate-900 p-3.5 text-left transition hover:border-amber-500/40"
      >
        {myClan.war?.reward_claimable && (
          <span className="absolute right-9 top-3 h-2.5 w-2.5 rounded-full bg-rose-500" />
        )}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Swords className="h-5 w-5" />
          </div>
          <div>
            <div className="text-xs font-bold text-white">Битва кланов</div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {!myClan.war
                ? "Бой 48ч · победа даёт +1 уровень и награду"
                : myClan.war.status === "SEARCHING"
                ? "Поиск соперника для битвы..."
                : myClan.war.status === "ACTIVE"
                ? `Против [${myClan.war.opponent_tag}] · ${myClan.war.my_score}:${myClan.war.opp_score} · ${fmtTimeLeft(myClan.war.ends_at)}`
                : myClan.war.reward_claimable
                ? "Битва завершена! Заберите награду"
                : myClan.war.is_winner
                ? "Прошлая битва выиграна!"
                : "Готовы к новой битве 48ч"}
            </div>
          </div>
        </div>
        <ChevronRight className="h-5 w-5 text-slate-500" />
      </button>

      {/* 2 Quick Tiles: Top & Logs */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          onClick={() => {
            playSubTabSwitch();
            setScreen("top");
          }}
          className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 py-3.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <Crown className="h-5 w-5 text-amber-400" />
          <span>Топ кланов</span>
        </button>

        <button
          onClick={() => {
            playSubTabSwitch();
            setScreen("logs");
          }}
          className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 py-3.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <ScrollText className="h-5 w-5 text-amber-300" />
          <span>Журнал</span>
        </button>
      </div>

      {/* Clan Level / Upgrade Card */}
      <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-sm font-black text-amber-300 ring-1 ring-amber-500/40">
            {myClan.level}
          </div>
          <div>
            <div className="text-xs font-bold text-white">Улучшение клана</div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {myClan.level >= myClan.max_level
                ? `Макс. 10 уровень · мест ${myClan.member_count}/${myClan.max_members}`
                : `${myClan.xp} / ${myClan.xp_to_next} опыта до ${myClan.level + 1}-го · мест ${myClan.member_count}/${myClan.max_members}`}
            </div>
          </div>
        </div>
        {myClan.can_upgrade ? (
          <button
            disabled={busy}
            onClick={handleUpgrade}
            className="flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
          >
            <span className="h-2 w-2 rounded-full bg-rose-600" />
            Апнуть
          </button>
        ) : (
          <span className="text-[11px] font-bold text-slate-500">
            {myClan.level}/{myClan.max_level}
          </span>
        )}
      </div>

      {/* Daily Chest Card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Gift className="h-4 w-4 text-amber-400" />
            Сундук дня
          </div>
          <div className="text-[11px] text-slate-400">
            Активны {myClan.daily_chest.active_today} из {myClan.daily_chest.member_count}
            {nextChest ? ` — ещё ${nextChest.remaining}` : ""}
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-slate-400">
          Активный — забрал {myClan.daily_chest.required_quests} дневных задания. Сундук получают
          только активные.{" "}
          {myClan.daily_chest.me_active ? (
            <span className="font-semibold text-emerald-400">Ты сегодня активен ✓</span>
          ) : (
            <span className="text-amber-300">
              У тебя {myClan.daily_chest.my_quests_done}/{myClan.daily_chest.required_quests}.
            </span>
          )}
        </p>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {myClan.daily_chest.tiers.map((t) => (
            <button
              key={t.tier}
              disabled={!t.can_claim || busy}
              onClick={() => handleClaimChest(t.tier)}
              className={`flex flex-col items-center justify-center rounded-xl border p-2.5 text-center transition ${
                t.claimed
                  ? "border-emerald-800/60 bg-emerald-950/25"
                  : t.can_claim
                  ? "border-amber-400 bg-amber-500/15 hover:bg-amber-500/25"
                  : "border-slate-800 bg-slate-950/80 opacity-75"
              }`}
            >
              <div className="text-base font-extrabold text-white">{t.tier}</div>
              <div className="mt-0.5 flex items-center gap-0.5 text-[10px] font-bold text-amber-300">
                +{t.energy}
                <Zap className="h-2.5 w-2.5 fill-amber-300" /> · {fmtShortMoney(t.cash)}
              </div>
              <div className="mt-1 text-[9px] font-semibold">
                {t.claimed ? (
                  <span className="inline-flex items-center gap-0.5 text-emerald-400">
                    <Check className="h-2.5 w-2.5" /> Забрано
                  </span>
                ) : t.can_claim ? (
                  <span className="text-amber-300">Забрать!</span>
                ) : t.unlocked ? (
                  <span className="text-slate-400">Стань активным</span>
                ) : (
                  <span className="text-slate-500">ещё {t.remaining}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Members List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="text-xs font-bold text-white">Участники · {myClan.member_count}</div>
          <div className="flex gap-1">
            {(
              [
                ["power", "Сила ↓"],
                ["points", "Очки"],
                ["online", "В сети"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setMemberSort(k)}
                className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${
                  memberSort === k
                    ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50"
                    : "bg-slate-900 text-slate-400 hover:text-white"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          {sortedMembers.map((m) => {
            const isMe = m.user_id === currentUserId;
            const canKick =
              !isMe &&
              ((myClan.my_role === "LEADER" && m.role !== "LEADER") ||
                (myClan.my_role === "OFFICER" && m.role === "MEMBER"));
            const canRole = !isMe && myClan.my_role === "LEADER" && m.role !== "LEADER";

            return (
              <div
                key={m.user_id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs"
              >
                <button
                  onClick={() => onOpenProfile(m.user_id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <div className="relative shrink-0">
                    {m.avatar_url ? (
                      <img
                        src={m.avatar_url}
                        alt={m.display_name}
                        className="h-9 w-9 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-slate-300">
                        {(m.display_name[0] || "?").toUpperCase()}
                      </div>
                    )}
                    {m.is_online && (
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      {m.role === "LEADER" && (
                        <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      )}
                      {m.role === "OFFICER" && (
                        <Shield className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                      )}
                      <span className="truncate font-bold text-white">
                        {isMe ? "Ты" : m.display_name}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      LVL {m.profile_level} · {m.war_points} очк.
                      {m.is_active_today ? " · активен" : ""}
                    </div>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-bold text-amber-300">{fmtShortMoney(m.total_cv)}</span>
                  {canRole && (
                    <button
                      disabled={busy}
                      onClick={() => handleToggleOfficer(m)}
                      title={m.role === "OFFICER" ? "Снять офицера" : "Сделать офицером"}
                      className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-blue-300 hover:bg-slate-800"
                    >
                      <Shield className="h-3 w-3" />
                    </button>
                  )}
                  {canKick && (
                    <button
                      disabled={busy}
                      onClick={() => handleKick(m.user_id)}
                      title="Исключить"
                      className="rounded-lg border border-rose-500/30 bg-rose-950/40 p-1.5 text-rose-300 hover:bg-rose-900/50"
                    >
                      <UserMinus className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
