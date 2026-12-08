import { useState } from "react";
import { Check, Crown, Sparkles, Star, X } from "lucide-react";
import { apiRequest } from "../api";
import { useI18n } from "../i18n";
import { playCoin, playWheelWin } from "../sound";

interface Props {
  onClose: () => void;
  onPurchased: () => void;
  onToast: (msg: string) => void;
}

const PREMIUM_PASS_STARS = 250;

export function SeasonPassPromoModal({ onClose, onPurchased, onToast }: Props) {
  const { t } = useI18n();
  const [buying, setBuying] = useState(false);

  const buyPass = async () => {
    if (buying) return;
    setBuying(true);
    try {
      const inv = await apiRequest<{
        invoice_link: string | null;
        dev_mode: boolean;
      }>("/payments/stars/invoice", {
        method: "POST",
        body: JSON.stringify({ product_type: "PREMIUM_PASS", product_id: "premium_pass" }),
      });

      if (inv.invoice_link) {
        const tg = (
          window as unknown as {
            Telegram?: {
              WebApp?: {
                openInvoice?: (url: string, cb?: (status: string) => void) => void;
              };
            };
          }
        ).Telegram?.WebApp;

        if (tg?.openInvoice) {
          tg.openInvoice(inv.invoice_link, (status) => {
            if (status === "paid") {
              playWheelWin(true);
              onToast(t("stars.paid_pass"));
              onPurchased();
              onClose();
            } else if (status === "cancelled") {
              onToast(t("stars.invoice_cancelled"));
            }
          });
        } else {
          window.open(inv.invoice_link, "_blank");
        }
        return;
      }

      if (inv.dev_mode) {
        await apiRequest("/payments/stars/dev-fulfill", {
          method: "POST",
          body: JSON.stringify({ product_id: "premium_pass" }),
        });
        playCoin();
        onToast(t("stars.paid_pass"));
        onPurchased();
        onClose();
      }
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBuying(false);
    }
  };

  const perks = [
    t("pass_promo.perk_1"),
    t("pass_promo.perk_2"),
    t("pass_promo.perk_3"),
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-sm overflow-hidden rounded-3xl border border-amber-400/50 bg-gradient-to-b from-amber-950/60 via-slate-900 to-slate-950 p-5 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3.5 top-3.5 rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-[10px] font-bold tracking-wider text-amber-300">
            <Sparkles className="h-3 w-3" /> {t("pass_promo.badge")}
          </div>

          <div className="mt-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/50 bg-gradient-to-br from-amber-400/25 to-yellow-600/10 text-amber-300 shadow-lg">
            <Crown className="h-9 w-9" />
          </div>

          <h3 className="mt-3 text-xl font-extrabold text-white">{t("pass_promo.title")}</h3>
          <p className="mt-1 text-xs text-slate-300">{t("pass_promo.subtitle")}</p>
        </div>

        <div className="mt-4 space-y-2 rounded-2xl border border-slate-800 bg-slate-950/80 p-3.5">
          {perks.map((perk, idx) => (
            <div key={idx} className="flex items-start gap-2.5 text-xs text-slate-200">
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-300">
                <Check className="h-3 w-3 stroke-[3]" />
              </span>
              <span>{perk}</span>
            </div>
          ))}
        </div>

        <div className="mt-5 space-y-2">
          <button
            type="button"
            disabled={buying}
            onClick={buyPass}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-amber-400 to-yellow-400 py-3 text-sm font-extrabold text-slate-950 shadow-lg transition hover:from-amber-300 hover:to-yellow-300 active:scale-[0.98] disabled:opacity-50"
          >
            <Star className="h-4 w-4 fill-slate-950" />
            {buying ? "..." : t("pass_promo.buy_btn", { stars: PREMIUM_PASS_STARS })}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl py-2 text-xs font-medium text-slate-400 transition hover:text-white"
          >
            {t("pass_promo.later")}
          </button>
        </div>
      </div>
    </div>
  );
}
