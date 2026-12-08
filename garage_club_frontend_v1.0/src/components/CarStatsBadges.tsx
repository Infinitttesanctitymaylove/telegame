import { getIntlLocale, useI18n } from "../i18n";
import { UserCarOut } from "../types";

export function effectiveCarCv(car: UserCarOut): number {
  return car.final_cv && car.final_cv > 0 ? car.final_cv : car.model.cv;
}

export function effectiveNpcPrice(car: UserCarOut): number {
  return car.npc_sell_price && car.npc_sell_price > 0
    ? car.npc_sell_price
    : car.model.npc_sell_price;
}

export function formatDocsLabel(
  t: (k: string, p?: Record<string, string | number>) => string,
  docsTier?: string | null,
  mileageTier?: string | null
): string | null {
  if (!docsTier) return null;
  if (mileageTier === "ZERO" && docsTier === "TAXI") {
    return t("car.docs_DEMO_PARK");
  }
  return t(`car.docs_${docsTier}`);
}

export function CarStatsBadges({
  car,
  compact = false,
}: {
  car: UserCarOut;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const mult = car.cv_multiplier ?? 1;
  const hasStats = Boolean(car.year || car.mileage_km != null || car.docs_tier);

  if (!hasStats) {
    return null;
  }

  const docsLabel = formatDocsLabel(t, car.docs_tier, car.mileage_tier);
  const kmText =
    car.mileage_km != null
      ? t("car.km_short", { km: Math.round(car.mileage_km).toLocaleString(getIntlLocale()) })
      : null;

  const multCls =
    mult >= 1.15
      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
      : mult > 1.0
      ? "bg-emerald-950/60 text-emerald-300 border-emerald-800/60"
      : mult <= 0.85
      ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
      : mult < 1.0
      ? "bg-rose-950/60 text-rose-300 border-rose-800/60"
      : "bg-slate-800 text-slate-300 border-slate-700";

  const docsCls =
    car.docs_tier === "IDEAL"
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : car.docs_tier === "TAXI"
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : car.docs_tier === "DUPLICATE"
      ? "bg-orange-500/15 text-orange-300 border-orange-500/30"
      : "bg-slate-800/90 text-slate-300 border-slate-700/70";

  return (
    <div className={`flex flex-wrap items-center gap-1 ${compact ? "mt-1" : "mt-1.5"}`}>
      {car.year && (
        <span className="rounded border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 text-[9px] font-medium text-slate-300">
          {t("car.year_short", { year: car.year })}
        </span>
      )}
      {kmText && (
        <span className="rounded border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 text-[9px] font-medium text-slate-300">
          {kmText}
        </span>
      )}
      {!compact && docsLabel && (
        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${docsCls}`}>
          {docsLabel}
        </span>
      )}
      {mult !== 1 && (
        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${multCls}`}>
          ×{mult.toFixed(2)}
        </span>
      )}
    </div>
  );
}
