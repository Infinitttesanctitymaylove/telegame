const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8080/api/v1";
const WS_URL = import.meta.env.VITE_WS_URL || "ws://127.0.0.1:8080/api/v1/ws";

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
    throw new Error(code);
  }
  return data as T;
}

export async function initTelegramAuth(): Promise<void> {
  const tg = (window as unknown as { Telegram?: { WebApp?: { ready: () => void; expand: () => void; initData?: string } } }).Telegram?.WebApp;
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
      // Fallback to dev mode if running locally outside Telegram bot token
    }
  }
}
