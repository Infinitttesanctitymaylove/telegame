import { useEffect, useState } from "react";
import { X, ArrowLeftRight, Check } from "lucide-react";
import { apiRequest } from "../api";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { UserCarOut } from "../types";

interface Props {
  target: { id: number; name: string };
  onClose: () => void;
  onCreated: () => void;
  onToast: (msg: string) => void;
}

export function DirectTradeModal({ target, onClose, onCreated, onToast }: Props) {
  const [myCars, setMyCars] = useState<UserCarOut[]>([]);
  const [theirCars, setTheirCars] = useState<UserCarOut[]>([]);
  const [mySelected, setMySelected] = useState<string[]>([]);
  const [theirSelected, setTheirSelected] = useState<string[]>([]);
  const [offerCash, setOfferCash] = useState("0");
  const [requestCash, setRequestCash] = useState("0");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiRequest<UserCarOut[]>("/garage")
      .then((list) => setMyCars(list.filter((c) => c.lock_type === "NONE")))
      .catch(() => {});
    apiRequest<UserCarOut[]>(`/users/${target.id}/garage`)
      .then(setTheirCars)
      .catch((e) => onToast((e as Error).message));
  }, [target.id]);

  const togglePick = (id: string, list: string[], setter: (v: string[]) => void) => {
    if (list.includes(id)) {
      setter(list.filter((x) => x !== id));
    } else if (list.length < 3) {
      setter([...list, id]);
    } else {
      onToast("Максимум 3 автомобиля с каждой стороны");
    }
  };

  const myCashNum = Math.max(0, Number(offerCash) || 0);
  const theirCashNum = Math.max(0, Number(requestCash) || 0);
  const myTotal =
    myCars.filter((c) => mySelected.includes(c.id)).reduce((s, c) => s + c.model.cv, 0) + myCashNum;
  const theirTotal =
    theirCars.filter((c) => theirSelected.includes(c.id)).reduce((s, c) => s + c.model.cv, 0) +
    theirCashNum;
  const maxVal = Math.max(myTotal, theirTotal);
  const diffPct = maxVal > 0 ? Math.round((Math.abs(myTotal - theirTotal) / maxVal) * 100) : 0;
  const balanced = maxVal > 0 && diffPct <= 30;

  const submit = async () => {
    setSubmitting(true);
    try {
      await apiRequest("/trades", {
        method: "POST",
        body: JSON.stringify({
          recipient_id: target.id,
          offer_car_ids: mySelected,
          request_car_ids: theirSelected,
          offer_cash: myCashNum,
          request_cash: theirCashNum,
        }),
      });
      onToast(`Предложение обмена отправлено ${target.name}`);
      onCreated();
      onClose();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-base font-bold text-white">
            <ArrowLeftRight className="h-4 w-4 text-blue-400" /> Обмен с {target.name}
          </h3>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-3 space-y-4">
          {/* My side */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Вы отдаёте ({mySelected.length}/3)</span>
              <span className="font-bold text-emerald-400">{fmtMoney(myTotal)}</span>
            </div>
            <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-2">
              {myCars.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-500">Нет свободных авто</div>
              ) : (
                myCars.map((c) => {
                  const picked = mySelected.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => togglePick(c.id, mySelected, setMySelected)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                        picked ? "bg-blue-600/30 text-white ring-1 ring-blue-500" : "bg-slate-900 text-slate-300"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {picked && <Check className="h-3.5 w-3.5 text-blue-400" />}
                        <span className={`rounded px-1 text-[9px] font-bold ${RARITY_STYLE[c.model.rarity].badge}`}>
                          {c.model.rarity}
                        </span>
                        <span className="truncate">{c.model.brand} {c.model.model}</span>
                      </span>
                      <span className="ml-2 shrink-0 text-[11px] text-slate-400">{fmtMoney(c.model.cv)}</span>
                    </button>
                  );
                })
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              <span className="text-slate-400">Доплата ($):</span>
              <input
                type="number"
                min={0}
                value={offerCash}
                onChange={(e) => setOfferCash(e.target.value)}
                className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              />
            </div>
          </div>

          {/* Their side */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Вы просите ({theirSelected.length}/3)</span>
              <span className="font-bold text-emerald-400">{fmtMoney(theirTotal)}</span>
            </div>
            <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-2">
              {theirCars.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-500">У игрока нет свободных авто</div>
              ) : (
                theirCars.map((c) => {
                  const picked = theirSelected.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => togglePick(c.id, theirSelected, setTheirSelected)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                        picked ? "bg-indigo-600/30 text-white ring-1 ring-indigo-500" : "bg-slate-900 text-slate-300"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {picked && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                        <span className={`rounded px-1 text-[9px] font-bold ${RARITY_STYLE[c.model.rarity].badge}`}>
                          {c.model.rarity}
                        </span>
                        <span className="truncate">{c.model.brand} {c.model.model}</span>
                      </span>
                      <span className="ml-2 shrink-0 text-[11px] text-slate-400">{fmtMoney(c.model.cv)}</span>
                    </button>
                  );
                })
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              <span className="text-slate-400">Запрос ($):</span>
              <input
                type="number"
                min={0}
                value={requestCash}
                onChange={(e) => setRequestCash(e.target.value)}
                className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              />
            </div>
          </div>

          <div
            className={`rounded-xl border px-3 py-2 text-xs ${
              balanced
                ? "border-emerald-700/60 bg-emerald-950/30 text-emerald-300"
                : "border-rose-700/60 bg-rose-950/30 text-rose-300"
            }`}
          >
            Разница стоимости: <b>{diffPct}%</b> (допустимо до ±30%). Торговля доступна с 3-го уровня Pass.
          </div>

          <button
            disabled={!balanced || submitting}
            onClick={submit}
            className="w-full rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500"
          >
            {submitting ? "Отправка..." : "Отправить предложение обмена"}
          </button>
        </div>
      </div>
    </div>
  );
}
