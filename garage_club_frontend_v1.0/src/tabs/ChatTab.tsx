import { useEffect, useRef, useState } from "react";
import { Send, Flag, Sparkles, ChevronRight, Clock } from "lucide-react";
import { apiRequest, getWsUrl } from "../api";
import { ChatMessageItem } from "../types";

interface Props {
  onOpenProfile: (userId: number) => void;
  onToast: (msg: string) => void;
}

const MAX_CLIENT_MESSAGES = 100;

function isNotExpired(m: ChatMessageItem, nowMs: number): boolean {
  if (!m.expires_at) return true;
  return new Date(m.expires_at).getTime() > nowMs;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

export function ChatTab({ onOpenProfile, onToast }: Props) {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [text, setText] = useState("");
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    apiRequest<ChatMessageItem[]>("/chat/messages?limit=50")
      .then((list) => {
        const now = Date.now();
        setMessages(list.filter((m) => isNotExpired(m, now)).slice(-MAX_CLIENT_MESSAGES));
      })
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
          const next = [...prev, { ...data, is_system: false }].filter((m) =>
            isNotExpired(m, now)
          );
          return next.slice(-MAX_CLIENT_MESSAGES);
        });
      } else if (data.type === "error") {
        onToast(data.code);
      }
    };

    const pruneTimer = setInterval(() => {
      const now = Date.now();
      setMessages((prev) => prev.filter((m) => isNotExpired(m, now)));
    }, 30_000);

    return () => {
      clearInterval(pruneTimer);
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
      onToast("Жалоба отправлена модераторам");
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  return (
    <div className="flex h-[calc(100vh-110px)] flex-col">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold">Общий чат</h2>
          <div className="flex items-center gap-1 text-[10px] text-slate-500">
            <Clock className="h-3 w-3" /> Сообщения автоматически удаляются через 24 ч
          </div>
        </div>
        <span className={`text-[11px] font-medium ${connected ? "text-emerald-400" : "text-slate-500"}`}>
          {connected ? "● онлайн" : "○ подключение..."}
        </span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900/50 p-3">
        {messages.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            Сообщений за последние 24 часа пока нет
          </div>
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
                  <span className="text-[10px] text-yellow-200/60">{fmtTime(m.created_at)}</span>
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
                    <span className="truncate font-semibold text-blue-300">
                      {m.display_name}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  </button>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[10px] text-slate-500">{fmtTime(m.created_at)}</span>
                    <button
                      type="button"
                      onClick={() => report(m.id)}
                      title="Пожаловаться"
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
            placeholder="Сообщение (до 500 символов)..."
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
    </div>
  );
}
