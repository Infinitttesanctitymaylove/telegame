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

interface TgWebAppLike {
  ready: () => void;
  expand: () => void;
  initData?: string;
  platform?: string;
  isFullscreen?: boolean;
  requestFullscreen?: () => void;
  exitFullscreen?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  initDataUnsafe?: { start_param?: string };
}

export function getTelegramWebApp(): TgWebAppLike | undefined {
  return (window as unknown as { Telegram?: { WebApp?: TgWebAppLike } }).Telegram?.WebApp;
}

export function toggleTelegramFullscreen(): boolean {
  const tg = getTelegramWebApp();
  if (!tg?.requestFullscreen) return false;
  try {
    if (tg.isFullscreen && tg.exitFullscreen) {
      tg.exitFullscreen();
      return false;
    }
    tg.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

function getStartParam(): string | null {
  const tg = getTelegramWebApp();
  if (tg?.initDataUnsafe?.start_param) {
    return tg.initDataUnsafe.start_param;
  }

  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    return params.get("startapp") || params.get("tgWebAppStartParam");
  }
  return null;
}

export interface InitAuthResult {
  refBonus: number;
  joinedClanName: string | null;
}

export async function initTelegramAuth(): Promise<InitAuthResult> {
  const tg = getTelegramWebApp();
  if (tg) {
    tg.ready();
    tg.expand();
    try {
      tg.setHeaderColor?.("#09090b");
      tg.setBackgroundColor?.("#09090b");
      tg.disableVerticalSwipes?.();
      const platform = (tg.platform || "").toLowerCase();
      const isMobile =
        platform === "ios" ||
        platform === "android" ||
        platform === "android_x" ||
        /android|iphone|ipad|ipod/i.test(navigator.userAgent);
      if (isMobile && tg.requestFullscreen && !tg.isFullscreen) {
        tg.requestFullscreen();
      }
    } catch {
      // ignore on older Telegram clients
    }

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

  let refBonus = 0;
  let joinedClanName: string | null = null;

  const startParam = getStartParam();
  if (startParam && startParam.startsWith("ref_")) {
    try {
      const res = await apiRequest<{ bound: boolean; bonus_cash: number }>("/referrals/bind", {
        method: "POST",
        body: JSON.stringify({ start_param: startParam }),
      });
      if (res.bound && res.bonus_cash > 0) {
        refBonus = res.bonus_cash;
      }
    } catch {
      // ignore invalid/already-bound referral
    }
  } else if (startParam && startParam.startsWith("clan_")) {
    const clanId = Number(startParam.replace("clan_", ""));
    if (clanId > 0) {
      try {
        const res = await apiRequest<{ joined: boolean; clan_name: string }>(
          `/clans/${clanId}/join`,
          { method: "POST" }
        );
        if (res.joined) {
          joinedClanName = res.clan_name;
        }
      } catch {
        // ignore if already in a clan or full
      }
    }
  }

  return { refBonus, joinedClanName };
}
