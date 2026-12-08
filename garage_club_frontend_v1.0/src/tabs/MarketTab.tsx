import { useEffect, useState } from "react";
import { RefreshCw, ShoppingBag, ArrowLeftRight, Check, X as XIcon } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { playCoin, playSubTabSwitch } from "../sound";
import { MarketListingOut, TradeOfferOut } from "../types";
import { CarStatsBadges, effectiveCarCv } from "../components/CarStatsBadges";

interface Props {
  currentUserId: number | null;
  onOpenProfile: (userId: number) => void;
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

const STATUS_LABELS: Record<string, { text: string; cls: string }> = {
  PENDING: { text: "Ожидает ответа", cls: "bg-amber-950/70 text-amber-300" },
  ACCEPTED_WAIT_CONFIRM: { text: "Ждёт подтверждения", cls: "bg-blue-950/70 text-blue-300" },
  COMPLETED: { text: "Завершён", cls: "bg-emerald-950/70 text-emerald-300" },
  REJECTED: { text: "Отклонён", cls: "bg-rose-950/70 text-rose-300" },
  CANCELLED: { text: "Отменён", cls: "bg-slate-800 text-slate-400" },
  EXPIRED: { text: "Истёк", cls: "bg-slate-800 text-slate-400" },
};

export function MarketTab({ currentUserId, onOpenProfile, onRefreshDashboard, onToast }: Props) {
  const [subTab, setSubTab] = useState<"listings" | "trades">("listings");
  const [listings, setListings] = useState<MarketListingOut[]>([]);
  const [trades, setTrades] = useState<TradeOfferOut[]>([]);
  const [sort, setSort] = useState<"newest" | "price_asc">("newest");
  const [loading, setLoading] = useState(false);

  const loadListings = () => {
    setLoading(true);
    apiRequest<MarketListingOut[]>(`/market/listings?sort=${sort}`)
      .then(setListings)
      .catch((e) => onToast(e.message))
      .finally(() => setLoading(false));
  };

  const loadTrades = () => {
    setLoading(true);
    apiRequest<TradeOfferOut[]>("/trades")
      .then(setTrades)
      .catch((e) => onToast(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (subTab === "listings") loadListings();
    else loadTrades();
  }, [subTab, sort]);

  const buyListing = async (id: string) => {
    try {
      const res = await apiRequest<{ price: number }>(`/market/listings/${id}/buy`, {
        method: "POST",
      });
      playCoin();
      onToast(`Лот куплен за ${fmtMoney(res.price)}`);
      loadListings();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const cancelListing = async (id: string) => {
    try {
      await apiRequest(`/market/listings/${id}`, { method: "DELETE" });
      playSubTabSwitch();
      onToast("Объявление снято");
      loadListings();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const respondTrade = async (id: string, action: "ACCEPT" | "REJECT") => {
    try {
      await apiRequest(`/trades/${id}/respond`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      playSubTabSwitch();
      onToast(action === "ACCEPT" ? "Принято — подтвердите сделку" : "Обмен отклонён");
      loadTrades();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const confirmTrade = async (id: string) => {
    try {
      const res = await apiRequest<TradeOfferOut>(`/trades/${id}/confirm`, { method: "POST" });
      if (res.status === "COMPLETED") playCoin();
      else playSubTabSwitch();
      onToast(
        res.status === "COMPLETED"
          ? "Обмен завершён!"
          : "Вы подтвердили — ждём вторую сторону"
      );
      loadTrades();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const cancelTrade = async (id: string) => {
    try {
      await apiRequest(`/trades/${id}`, { method: "DELETE" });
      playSubTabSwitch();
      onToast("Обмен отменён");
      loadTrades();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-1">
        <button
          onClick={() => {
            if (subTab !== "listings") playSubTabSwitch();
            setSubTab("listings");
          }}
          className={`rounded-xl py-2 text-xs font-semibold transition ${
            subTab === "listings" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          Рынок
        </button>
        <button
          onClick={() => {
            if (subTab !== "trades") playSubTabSwitch();
            setSubTab("trades");
          }}
          className={`flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition ${
            subTab === "trades" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" /> Обмены
        </button>
      </div>

      {subTab === "listings" ? (
        <>
          <div className="flex items-center justify-between">
            <div className="text-xs text-slate-400">Комиссия 0% · с 3-го ур. Pass</div>
            <div className="flex items-center gap-2">
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as "newest" | "price_asc")}
                className="rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="newest">Сначала новые</option>
                <option value="price_asc">Дешевле</option>
              </select>
              <button
                onClick={loadListings}
                className="rounded-xl border border-slate-800 bg-slate-900 p-1.5 text-slate-300"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {listings.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 py-12 text-center text-sm text-slate-500">
              Активных лотов пока нет
            </div>
          ) : (
            <div className="space-y-3">
              {listings.map((lot) => {
                const isMine = currentUserId === lot.seller_id;
                return (
                  <div key={lot.id} className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <button
                        onClick={() => onOpenProfile(lot.seller_id)}
                        className="text-left hover:underline"
                      >
                        Продавец: <b className="text-blue-300">{lot.seller_name}</b>
                      </button>
                      <span>CV: {fmtMoney(lot.total_cv)}</span>
                    </div>

                    <div className="mt-2.5 space-y-1.5">
                      {lot.cars.map((car) => (
                        <div
                          key={car.id}
                          className="rounded-xl bg-slate-950 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                  RARITY_STYLE[car.model.rarity].badge
                                }`}
                              >
                                {car.model.rarity}
                              </span>
                              <span className="truncate font-medium text-white">
                                {car.model.brand} {car.model.model}
                              </span>
                            </div>
                            <span className="shrink-0 text-slate-300">
                              {fmtMoney(effectiveCarCv(car))}
                            </span>
                          </div>
                          <CarStatsBadges car={car} />
                        </div>
                      ))}
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <div className="text-base font-bold text-emerald-400">{fmtMoney(lot.price)}</div>
                      {isMine ? (
                        <button
                          onClick={() => cancelListing(lot.id)}
                          className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:text-white"
                        >
                          Снять с продажи
                        </button>
                      ) : (
                        <button
                          onClick={() => buyListing(lot.id)}
                          className="flex items-center gap-1 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
                        >
                          <ShoppingBag className="h-3.5 w-3.5" /> Купить
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs text-slate-400">
              Чтобы предложить обмен, открой профиль игрока в Рейтингах или Чате.
            </div>
            <button
              onClick={loadTrades}
              className="shrink-0 rounded-xl border border-slate-800 bg-slate-900 p-1.5 text-slate-300"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>

          {trades.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 py-12 text-center text-sm text-slate-500">
              Прямых обменов пока нет
            </div>
          ) : (
            trades.map((tr) => {
              const isInit = currentUserId === tr.initiator_id;
              const otherId = isInit ? tr.recipient_id : tr.initiator_id;
              const otherName = isInit ? tr.recipient_name : tr.initiator_name;
              const st = STATUS_LABELS[tr.status] || {
                text: tr.status,
                cls: "bg-slate-800 text-slate-300",
              };
              const iConfirmed = isInit ? tr.initiator_confirmed : tr.recipient_confirmed;

              return (
                <div key={tr.id} className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <button
                      onClick={() => onOpenProfile(otherId)}
                      className="font-semibold text-blue-300 hover:underline"
                    >
                      {isInit ? `Исходящий → ${otherName}` : `Входящий ← ${otherName}`}
                    </button>
                    <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                      {st.text}
                    </span>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-slate-950 p-2">
                      <div className="mb-1 text-[10px] text-slate-400">{tr.initiator_name} отдаёт:</div>
                      {tr.initiator_cars.map((c) => (
                        <div key={c.id} className="mb-1 text-[11px] text-white">
                          <div className="truncate">
                            • {c.model.brand} {c.model.model}
                          </div>
                          <CarStatsBadges car={c} compact />
                        </div>
                      ))}
                      {tr.initiator_cash > 0 && (
                        <div className="mt-0.5 font-semibold text-emerald-400">
                          + {fmtMoney(tr.initiator_cash)}
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl bg-slate-950 p-2">
                      <div className="mb-1 text-[10px] text-slate-400">{tr.recipient_name} отдаёт:</div>
                      {tr.recipient_cars.map((c) => (
                        <div key={c.id} className="mb-1 text-[11px] text-white">
                          <div className="truncate">
                            • {c.model.brand} {c.model.model}
                          </div>
                          <CarStatsBadges car={c} compact />
                        </div>
                      ))}
                      {tr.recipient_cash > 0 && (
                        <div className="mt-0.5 font-semibold text-emerald-400">
                          + {fmtMoney(tr.recipient_cash)}
                        </div>
                      )}
                    </div>
                  </div>

                  {tr.status === "PENDING" && !isInit && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        onClick={() => respondTrade(tr.id, "REJECT")}
                        className="flex items-center justify-center gap-1 rounded-xl border border-rose-800/60 bg-rose-950/40 py-2 font-semibold text-rose-300"
                      >
                        <XIcon className="h-3.5 w-3.5" /> Отклонить
                      </button>
                      <button
                        onClick={() => respondTrade(tr.id, "ACCEPT")}
                        className="flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 font-semibold text-white"
                      >
                        <Check className="h-3.5 w-3.5" /> Принять
                      </button>
                    </div>
                  )}

                  {tr.status === "PENDING" && isInit && (
                    <button
                      onClick={() => cancelTrade(tr.id)}
                      className="mt-3 w-full rounded-xl border border-slate-700 py-2 text-slate-300 hover:text-white"
                    >
                      Отменить предложение
                    </button>
                  )}

                  {tr.status === "ACCEPTED_WAIT_CONFIRM" && (
                    <div className="mt-3 flex gap-2">
                      <button
                        onClick={() => cancelTrade(tr.id)}
                        className="rounded-xl border border-slate-700 px-3 py-2 text-slate-300"
                      >
                        Отмена
                      </button>
                      <button
                        disabled={iConfirmed}
                        onClick={() => confirmTrade(tr.id)}
                        className="flex-1 rounded-xl bg-blue-600 py-2 font-bold text-white disabled:bg-slate-800 disabled:text-slate-400"
                      >
                        {iConfirmed ? "Ожидаем вторую сторону..." : "Подтвердить обмен"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
