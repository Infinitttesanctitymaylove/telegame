type ImpactStyle = "light" | "medium" | "heavy" | "rigid" | "soft";
type NotificationType = "error" | "success" | "warning";

interface TgHapticFeedback {
  impactOccurred?: (style: ImpactStyle) => void;
  notificationOccurred?: (type: NotificationType) => void;
  selectionChanged?: () => void;
}

function getHaptic(): TgHapticFeedback | null {
  if (typeof window === "undefined") return null;
  const tg = (
    window as unknown as {
      Telegram?: { WebApp?: { HapticFeedback?: TgHapticFeedback } };
    }
  ).Telegram?.WebApp;
  return tg?.HapticFeedback ?? null;
}

/** Subtle micro-click for buttons and tab switches */
export function hapticTap(): void {
  const h = getHaptic();
  if (!h) return;
  if (h.selectionChanged) {
    h.selectionChanged();
  } else {
    h.impactOccurred?.("light");
  }
}

/** Crisp tick for wheel rotation / case slot ticks */
export function hapticTick(): void {
  const h = getHaptic();
  if (!h) return;
  if (h.selectionChanged) {
    h.selectionChanged();
  } else {
    h.impactOccurred?.("light");
  }
}

/** Configurable impact (e.g., Drag Shift gear shift, button press) */
export function hapticImpact(style: ImpactStyle = "medium"): void {
  getHaptic()?.impactOccurred?.(style);
}

/** Standard success / reward haptic; pass rare=true for double-pulse celebration */
export function hapticReward(rare = false): void {
  const h = getHaptic();
  if (!h) return;
  if (rare) {
    h.notificationOccurred?.("success");
    window.setTimeout(() => {
      getHaptic()?.impactOccurred?.("heavy");
    }, 140);
  } else {
    h.impactOccurred?.("medium");
  }
}

export function hapticSuccess(): void {
  getHaptic()?.notificationOccurred?.("success");
}

export function hapticError(): void {
  getHaptic()?.notificationOccurred?.("error");
}
