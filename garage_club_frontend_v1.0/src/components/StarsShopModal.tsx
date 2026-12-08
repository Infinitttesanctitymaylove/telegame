import { useEffect, useState } from "react";
import { Package, Sparkles, Star, X, Zap } from "lucide-react";
import { apiRequest } from "../api";
import { RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { playCoin, playWheelWin } from "../sound";
import { CarRarity, OpenContainerResponse, UserCarOut } from "../types";

interface StarItem {
  id: string;
  product_type: "PREMIUM_PASS" | "ENERGY_PACK" | "CONTAINER";
  title: string;
  description: string;
  stars: number;
  energy_amount?: number;
  rarity?: CarRarity;
}

interface CatalogResponse {
  dev_mode: boolean;
  has_premium_pass: boolean;
  items: StarItem[];
}

interface Props {
  onClose: () => void;
  onPurchased: () => void;
  onContainerOpened: (rarity: CarRarity, result: OpenContainerResponse) => void;
  onToast: (msg: string) => void;
}

export function StarsShopModal({ onClose, onPurchased, onContainerOpened, onToast }: Props) {
  const { t } = useI18n();
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);

  const load = () => {
    apiRequest<CatalogResponse>("/payments/stars/catalog")
      .then(setCatalog)
      .catch((e) => onToast((e as Error).message));
  };

  useEffect(() => {
    load();
  }, []);

  const buyItem = async (item: StarItem) => {
    if (buyingId) return;
    setBuyingId(item.id);
    try {
      const inv = await apiRequest<{
        invoice_link: string | null;
        dev_mode: boolean;
      }>("/payments/stars/invoice", {
        method: "POST",
        body: JSON.stringify({ product_type: item.product_type, product_id: item.id }),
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
              if (item.product_type === "PREMIUM_PASS") onToast(t("stars.paid_pass"));
              else if (item.product_type === "ENERGY_PACK")
                onToast(t("stars.paid_energy", { amount: item.energy_amount || 0 }));
              else onToast(t("stars.paid_case"));
              load();
              onPurchased();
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
        const res = await apiRequest<{
          status: string;
          dropped_car: UserCarOut | null;
          is_secret_from_mythic?: boolean;
          new_balance?: number;
        }>("/payments/stars/dev-fulfill", {
          method: "POST",
          body: JSON.stringify({ product_id: item.id }),
        });

        if (item.product_type === "CONTAINER" && res.dropped_car && item.rarity) {
          onPurchased();
          onClose();
          onContainerOpened(item.rarity, {
            user_car: res.dropped_car,
            is_secret_from_mythic: Boolean(res.is_secret_from_mythic),
            new_balance: res.new_balance ?? 0,
          });
        } else {
          playCoin();
          if (item.product_type === "PREMIUM_PASS") onToast(t("stars.paid_pass"));
          else if (item.product_type === "ENERGY_PACK")
            onToast(t("stars.paid_energy", { amount: item.energy_amount || 0 }));
          load();
          onPurchased();
        }
      }
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBuyingId(null);
    }
  };

  const passItems = catalog?.items.filter((i) => i.product_type === "PREMIUM_PASS") ?? [];
  const energyItems = catalog?.items.filter((i) => i.product_type === "ENERGY_PACK") ?? [];
  const caseItems = catalog?.items.filter((i) => i.product_type === "CONTAINER") ?? [];

  const getTitle = (item: StarItem) => {
    const key = `stars.item.${item.id}.title`;
    const tr = t(key);
    return tr === key ? item.title : tr;
  };

  const getDesc = (item: StarItem) => {
    const key = `stars.item.${item.id}.desc`;
    const tr = t(key);
    return tr === key ? item.description : tr;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center">
      <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-2xl border border-amber-500/40 bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
            <h3 className="text-base font-bold text-white">{t("stars.title")}</h3>
            {catalog?.dev_mode && (
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[9px] font-bold text-indigo-300">
                {t("stars.dev_badge")}
              </span>
            )}
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        {catalog?.dev_mode && (
          <div className="mt-2 rounded-xl border border-indigo-500/30 bg-indigo-950/30 px-3 py-2 text-[11px] text-indigo-200">
            {t("stars.dev_hint")}
          </div>
        )}

        {!catalog ? (
          <div className="py-12 text-center text-xs text-slate-500">{t("common.loading")}</div>
        ) : (
          <div className="mt-3.5 space-y-4">
            {/* Premium Pass */}
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <Sparkles className="h-3.5 w-3.5" /> {t("stars.section_pass")}
              </div>
              {passItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-gradient-to-r from-amber-950/40 to-slate-950 p-3"
                >
                  <div>
                    <div className="text-sm font-bold text-white">{getTitle(item)}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{getDesc(item)}</div>
                  </div>
                  {catalog.has_premium_pass ? (
                    <span className="shrink-0 rounded-xl bg-emerald-900/50 px-3 py-2 text-xs font-bold text-emerald-300">
                      {t("stars.owned")}
                    </span>
                  ) : (
                    <button
                      disabled={buyingId !== null}
                      onClick={() => buyItem(item)}
                      className="flex shrink-0 items-center gap-1 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      <Star className="h-3.5 w-3.5 fill-slate-950" />
                      {buyingId === item.id ? "..." : item.stars}
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Energy Packs */}
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <Zap className="h-3.5 w-3.5" /> {t("stars.section_energy")}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {energyItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-950 p-3"
                  >
                    <div>
                      <div className="text-sm font-bold text-amber-400">{getTitle(item)}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">{getDesc(item)}</div>
                    </div>
                    <button
                      disabled={buyingId !== null}
                      onClick={() => buyItem(item)}
                      className="mt-3 flex w-full items-center justify-center gap-1 rounded-xl bg-amber-500/20 py-2 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      <Star className="h-3.5 w-3.5 fill-amber-300" />
                      {buyingId === item.id ? "..." : item.stars}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Cases */}
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-blue-300">
                <Package className="h-3.5 w-3.5" /> {t("stars.section_cases")}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {caseItems.map((item) => {
                  const st = item.rarity ? RARITY_STYLE[item.rarity] : RARITY_STYLE.Rare;
                  return (
                    <div
                      key={item.id}
                      className={`flex flex-col justify-between rounded-2xl border ${st.border} bg-gradient-to-br ${st.glow} p-3`}
                    >
                      <div>
                        <span className={`inline-block rounded px-1.5 py-0.5 text-[9px] font-bold ${st.badge}`}>
                          {item.rarity}
                        </span>
                        <div className="mt-1.5 text-xs font-bold text-white">{getTitle(item)}</div>
                        <div className="mt-0.5 text-[10px] text-slate-400">{getDesc(item)}</div>
                      </div>
                      <button
                        disabled={buyingId !== null}
                        onClick={() => buyItem(item)}
                        className="mt-3 flex w-full items-center justify-center gap-1 rounded-xl bg-amber-500 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        <Star className="h-3.5 w-3.5 fill-slate-950" />
                        {buyingId === item.id ? "..." : item.stars}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
