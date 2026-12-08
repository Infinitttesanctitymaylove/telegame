import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Send, Flag, Sparkles, ChevronRight, Clock, Swords, X, Lock } from "lucide-react";
import { apiRequest, getWsUrl } from "../api";
import { fmtMoney } from "../constants";
import { tStatic, useI18n } from "../i18n";
import { playSubTabSwitch } from "../sound";
import { ChatMessageItem, DuelOut } from "../types";
import { DuelResultModal } from "../components/DuelResultModal";

interface Props {
  currentUserId: number | null;
  onOpenProfile: (userId: number) => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

const MAX_CLIENT_MESSAGES = 100;
const DUEL_PRESETS = [5_000, 10_000, 25_000, 50_000];

function isNotExpired(m: ChatMessageItem, nowMs: number): boolean {
  if (!m.expires_at) return true;
  return new Date(m.expires_at).getTime() > nowMs;
}

function fmtTime(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

function fmtMinutesLeft(iso: string, nowMs: number): string {
  const sec = Math.max(0, Math.floor((new Date(iso).getTime() - nowMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function ChatTab({ currentUserId, onOpenProfile, onRefreshDashboard, onToast }: Props) {
  const { t, intlLocale } = useI18n();
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [duels, setDuels] = useState<DuelOut[]>([]);
  const [text, setText] = useState("");
  const [connected, setConnected] = useState(false);
  const [showCreateDuel, setShowCreateDuel] = useState(false);
  const [duelBet, setDuelBet] = useState("5000");
  const [creatingDuel, setCreatingDuel] = useState(false);
  const [busyDuelId, setBusyDuelId] = useState<string | null>(null);
  const [duelResult, setDuelResult] = useState<DuelOut | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const wsRef = useRef<WebSocket | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const seenResultsRef = useRef<Set<string>>(new Set());
  const currentUserIdRef = useRef<number | null>(currentUserId);
  const refreshRef = useRef(onRefreshDashboard);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    refreshRef.current = onRefreshDashboard;
  }, [onRefreshDashboard]);

  useEffect(() => {
    apiRequest<ChatMessageItem[]>("/chat/messages?limit=50")
      .then((list) => {
        const now = Date.now();
        setMessages(list.filter((m) => isNotExpired(m, now)).slice(-MAX_CLIENT_MESSAGES));
      })
      .catch(() => {});

    apiRequest<DuelOut[]>("/duels")
      .then(setDuels)
      .catch(() => {});

    const ws = new WebSocket(getWsUrl());
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onmessage = (ev) => {
      const data = JSON.parse(ev.data);
      if (data.type === "chat.message") {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.id)) return prev;
          const now = Date.now();
          const next = [...prev, { ...data, is_system: Boolean(data.is_system) }].filter((m) =>
            isNotExpired(m, now)
          );
          return next.slice(-MAX_CLIENT_MESSAGES);
        });
      } else if (data.type === "duel.created" && data.duel) {
        const incoming = data.duel as DuelOut;
        setDuels((prev) => {
          if (prev.some((d) => d.id === incoming.id)) return prev;
          return [incoming, ...prev];
        });
        if (incoming.target_id && incoming.target_id === currentUserIdRef.current) {
          playSubTabSwitch();
          onToast(
            tStatic("duel.incoming_toast", {
              name: incoming.creator_name,
              amount: fmtMoney(incoming.bet_amount),
            })
          );
        }
      } else if (data.type === "duel.removed" && data.duel_id) {
        setDuels((prev) => prev.filter((d) => d.id !== data.duel_id));
        if (data.creator_id === currentUserIdRef.current) {
          refreshRef.current();
        }
      } else if (data.type === "duel.completed" && data.duel) {
        const finished = data.duel as DuelOut;
        setDuels((prev) => prev.filter((d) => d.id !== finished.id));
        const uid = currentUserIdRef.current;
        if (
          uid !== null &&
          (finished.creator_id === uid || finished.opponent_id === uid) &&
          !seenResultsRef.current.has(finished.id)
        ) {
          seenResultsRef.current.add(finished.id);
          setDuelResult(finished);
          refreshRef.current();
        }
      } else if (data.type === "error") {
        onToast(data.code);
      }
    };

    const tickTimer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setMessages((prev) => prev.filter((m) => isNotExpired(m, now)));
      setDuels((prev) => prev.filter((d) => new Date(d.expires_at).getTime() > now));
    }, 1000);

    return () => {
      window.clearInterval(tickTimer);
      ws.close();
    };
  }, [onToast]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: "chat.send", text: trimmed }));
    setText("");
  };

  const report = async (id: number) => {
    try {
      await apiRequest(`/chat/messages/${id}/report`, {
        method: "POST",
        body: JSON.stringify({ reason: "SPAM" }),
      });
      onToast(t("chat.reported"));
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const createOpenDuel = async () => {
    const bet = Math.floor(Number(duelBet) || 0);
    if (bet < 5_000) {
      onToast(t("err.MIN_DUEL_BET", { amount: fmtMoney(5_000) }));
      return;
    }
    setCreatingDuel(true);
    try {
      const created = await apiRequest<DuelOut>("/duels", {
        method: "POST",
        body: JSON.stringify({ bet_amount: bet }),
      });
      playSubTabSwitch();
      setDuels((prev) => (prev.some((d) => d.id === created.id) ? prev : [created, ...prev]));
      setShowCreateDuel(false);
      onRefreshDashboard();
      onToast(t("duel.created_open", { amount: fmtMoney(bet) }));
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setCreatingDuel(false);
    }
  };

  const acceptDuel = async (id: string) => {
    setBusyDuelId(id);
    try {
      const finished = await apiRequest<DuelOut>(`/duels/${id}/accept`, { method: "POST" });
      seenResultsRef.current.add(finished.id);
      setDuels((prev) => prev.filter((d) => d.id !== id));
      setDuelResult(finished);
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusyDuelId(null);
    }
  };

  const cancelDuel = async (id: string) => {
    setBusyDuelId(id);
    try {
      await apiRequest(`/duels/${id}`, { method: "DELETE" });
      playSubTabSwitch();
      setDuels((prev) => prev.filter((d) => d.id !== id));
      onRefreshDashboard();
      onToast(t("duel.cancelled"));
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusyDuelId(null);
    }
  };

  const declineDuel = async (id: string) => {
    setBusyDuelId(id);
    try {
      await apiRequest(`/duels/${id}/decline`, { method: "POST" });
      playSubTabSwitch();
      setDuels((prev) => prev.filter((d) => d.id !== id));
      onToast(t("duel.declined"));
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusyDuelId(null);
    }
  };

  const betNum = Math.floor(Number(duelBet) || 0);
  const payoutPreview = Math.round(betNum * 2 * 0.95);

  return (
    <div className="flex h-[calc(100vh-110px)] flex-col">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">{t("chat.title")}</h2>
          <div className="flex items-center gap-1 text-[10px] text-slate-500">
            <Clock className="h-3 w-3" /> {t("chat.ttl")} ·{" "}
            <span className={connected ? "text-emerald-400" : "text-slate-500"}>
              {connected ? t("common.online") : t("common.connecting")}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            playSubTabSwitch();
            setShowCreateDuel((v) => !v);
          }}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
            showCreateDuel
              ? "border-amber-400 bg-amber-500 text-slate-950"
              : "border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
          }`}
        >
          {showCreateDuel ? <X className="h-3.5 w-3.5" /> : <Swords className="h-3.5 w-3.5" />}
          {t("chat.duel_btn")}
        </button>
      </div>

      {showCreateDuel && (
        <div className="mb-2 space-y-2 rounded-2xl border border-amber-500/40 bg-slate-900 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-300">{t("duel.open_title")}</span>
            <span className="text-[10px] text-slate-400">{t("duel.fee_badge")}</span>
          </div>
          <div className="text-[11px] text-slate-400">
            {t("duel.open_desc")}{" "}
            <b className="text-emerald-400">{fmtMoney(payoutPreview)}</b>.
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
              placeholder={t("duel.bet_placeholder")}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
            />
            <button
              disabled={creatingDuel || betNum < 5_000}
              onClick={createOpenDuel}
              className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500"
            >
              {creatingDuel ? "..." : t("duel.challenge_btn")}
            </button>
          </div>
        </div>
      )}

      {duels.length > 0 && (
        <div className="mb-2 max-h-40 space-y-1.5 overflow-y-auto rounded-2xl border border-amber-500/30 bg-amber-950/15 p-2">
          <div className="flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-wider text-amber-300">
            <span className="flex items-center gap-1">
              <Swords className="h-3 w-3" /> {t("duel.active_title", { count: duels.length })}
            </span>
            <span className="font-normal normal-case text-slate-400">{t("duel.active_hint")}</span>
          </div>
          {duels.map((d) => {
            const isCreator = currentUserId === d.creator_id;
            const isPrivate = d.target_id !== null;
            const isTarget = currentUserId === d.target_id;
            const busy = busyDuelId === d.id;

            return (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/95 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenProfile(d.creator_id)}
                      className="truncate font-semibold text-blue-300 hover:underline"
                    >
                      {d.creator_name}
                    </button>
                    {isPrivate && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[9px] font-bold text-indigo-300">
                        <Lock className="h-2.5 w-2.5" />
                        {isCreator ? `→ ${d.target_name}` : t("duel.private_badge")}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {t("duel.bet_label")} <b className="text-white">{fmtMoney(d.bet_amount)}</b> ·{" "}
                    {t("duel.prize_label")}{" "}
                    <b className="text-emerald-400">{fmtMoney(d.payout_amount)}</b> ·{" "}
                    {fmtMinutesLeft(d.expires_at, nowMs)}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isCreator ? (
                    <button
                      disabled={busy}
                      onClick={() => cancelDuel(d.id)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:text-white disabled:opacity-50"
                    >
                      {t("common.cancel")}
                    </button>
                  ) : (
                    <>
                      {isTarget && (
                        <button
                          disabled={busy}
                          onClick={() => declineDuel(d.id)}
                          className="rounded-lg border border-rose-900/60 bg-rose-950/40 px-2 py-1.5 text-[11px] font-semibold text-rose-300 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() => acceptDuel(d.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {busy ? "..." : t("duel.accept_btn")}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900/50 p-3">
        {messages.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">{t("chat.empty")}</div>
        ) : (
          messages.map((m) =>
            m.is_system ? (
              <div
                key={m.id}
                className="rounded-xl border border-yellow-400/50 bg-indigo-950/70 p-2.5 text-xs text-yellow-200"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1 font-bold text-yellow-300">
                    <Sparkles className="h-3.5 w-3.5" /> GARAGE CLUB
                  </div>
                  <span className="text-[10px] text-yellow-200/60">
                    {fmtTime(m.created_at, intlLocale)}
                  </span>
                </div>
                <div className="mt-0.5">{m.content}</div>
              </div>
            ) : (
              <div key={m.id} className="group rounded-xl bg-slate-900 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={!m.user_id}
                    onClick={() => m.user_id && onOpenProfile(m.user_id)}
                    className="flex min-w-0 items-center gap-2 rounded-lg py-0.5 pr-1.5 text-left transition hover:bg-slate-800/80 active:scale-[0.98]"
                  >
                    {m.avatar_url ? (
                      <img
                        src={m.avatar_url}
                        alt={m.display_name}
                        className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-slate-700"
                      />
                    ) : (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600/25 text-[11px] font-bold text-blue-300 ring-1 ring-blue-500/30">
                        {m.display_name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="truncate font-semibold text-blue-300">{m.display_name}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  </button>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[10px] text-slate-500">
                      {fmtTime(m.created_at, intlLocale)}
                    </span>
                    <button
                      type="button"
                      onClick={() => report(m.id)}
                      title={t("chat.report")}
                      className="text-slate-600 hover:text-rose-400"
                    >
                      <Flag className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 break-words pl-8 text-slate-200">{m.content}</div>
              </div>
            )
          )
        )}
        <div ref={bottomRef} />
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <div className="relative flex-1">
          <input
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder={t("chat.placeholder")}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2.5 pl-3 pr-12 text-xs text-white focus:border-blue-500 focus:outline-none"
          />
          <span className="absolute right-3 top-2.5 text-[10px] text-slate-500">
            {text.length}/500
          </span>
        </div>
        <button
          onClick={send}
          className="rounded-xl bg-blue-600 p-2.5 text-white hover:bg-blue-500"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>

      <AnimatePresence>
        {duelResult && (
          <DuelResultModal
            duel={duelResult}
            currentUserId={currentUserId}
            onClose={() => setDuelResult(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
