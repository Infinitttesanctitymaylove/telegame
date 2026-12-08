import { getCurrentLang, getIntlLocale, tStatic } from "./i18n";

const API_URL =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? "/api/v1" : "http://127.0.0.1:8080/api/v1");

function resolveWsUrl(): string {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  if (import.meta.env.PROD && typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/api/v1/ws`;
  }
  return "ws://127.0.0.1:8080/api/v1/ws";
}

const WS_URL = resolveWsUrl();

export function formatError(code: string): string {
  const errKey = `err.${code}`;
  const translated = tStatic(errKey);
  if (translated !== errKey) return translated;

  if (code.startsWith("MIN_DUEL_BET_")) {
    const amount = Number(code.replace("MIN_DUEL_BET_", ""));
    if (!Number.isNaN(amount)) {
      return tStatic("err.MIN_DUEL_BET", {
        amount: "$" + amount.toLocaleString(getIntlLocale()),
      });
    }
  }
  return code;
}

let authToken: string | null = localStorage.getItem("gc_token");
let devTelegramId: number = Number(localStorage.getItem("gc_dev_tg_id") || "100001");

export function getDevTelegramId(): number {
  return devTelegramId;
}

export function setDevTelegramId(id: number): void {
  devTelegramId = id;
  localStorage.setItem("gc_dev_tg_id", String(id));
}

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (token) localStorage.setItem("gc_token", token);
  else localStorage.removeItem("gc_token");
}

export function getWsUrl(): string {
  if (authToken) return `${WS_URL}?token=${encodeURIComponent(authToken)}`;
  return `${WS_URL}?dev_telegram_id=${devTelegramId}`;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Accept-Language": getCurrentLang(),
    ...(options.headers as Record<string, string> | undefined),
  };

  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  } else {
    headers["X-Dev-Telegram-Id"] = String(devTelegramId);
  }

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = typeof data.detail === "string" ? data.detail : `HTTP_${res.status}`;
    throw new Error(formatError(code));
  }
  return data as T;
}

export async function initTelegramAuth(): Promise<void> {
  const tg = (
    window as unknown as {
      Telegram?: { WebApp?: { ready: () => void; expand: () => void; initData?: string } };
    }
  ).Telegram?.WebApp;
  if (!tg) return;
  tg.ready();
  tg.expand();
  if (tg.initData && tg.initData.length > 0) {
    try {
      const resp = await apiRequest<{ access_token: string }>("/auth/telegram", {
        method: "POST",
        body: JSON.stringify({ init_data: tg.initData }),
      });
      setAuthToken(resp.access_token);
    } catch {
      setAuthToken(null);
    }
  }
}
