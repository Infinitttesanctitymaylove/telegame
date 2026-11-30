import { useEffect, useState } from "react";
import { Star, Lock, X, Store, Trash2 } from "lucide-react";
import { apiRequest } from "../api";
import { BODY_TYPES, fmtMoney, RARITIES, RARITY_STYLE } from "../constants";
import { playCoin, playSubTabSwitch } from "../sound";
import { BodyType, CarRarity, UserCarDetailOut, UserCarOut } from "../types";
import { CarArtwork } from "../components/CarArtwork";

interface Props {
  onRefreshDashboard: () => void;
  onToast: (msg: string) => void;
}

export function GarageTab({ onRefreshDashboard, onToast }: Props) {
  const [cars, setCars] = useState<UserCarOut[]>([]);
  const [rarity, setRarity] = useState<CarRarity | "">("");
  const [bodyType, setBodyType] = useState<BodyType | "">("");
  const [sort, setSort] = useState<"date_desc" | "cv_desc">("cv_desc");
  const [selected, setSelected] = useState<UserCarDetailOut | null>(null);
  const [listPrice, setListPrice] = useState("");
  const [showListForm, setShowListForm] = useState(false);

  const loadGarage = () => {
    const params = new URLSearchParams({ sort });
    if (rarity) params.set("rarity", rarity);
    if (bodyType) params.set("body_type", bodyType);
    apiRequest<UserCarOut[]>(`/garage?${params.toString()}`)
      .then(setCars)
      .catch((e) => onToast(e.message));
  };

  useEffect(() => {
    loadGarage();
  }, [rarity, bodyType, sort]);

  const openCar = async (carId: string) => {
    playSubTabSwitch();
    try {
      const detail = await apiRequest<UserCarDetailOut>(`/garage/${carId}`);
      setSelected(detail);
      setListPrice(String(detail.model.cv));
      setShowListForm(false);
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const sellNpc = async (carId: string) => {
    try {
      const res = await apiRequest<{ sold_for: number }>(`/garage/${carId}/sell-npc`, {
        method: "POST",
      });
      playCoin();
      onToast(`Продано NPC за ${fmtMoney(res.sold_for)}`);
      setSelected(null);
      loadGarage();
      onRefreshDashboard();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const toggleShowcase = async (car: UserCarDetailOut) => {
    try {
      const updated = await apiRequest<UserCarOut>(`/garage/${car.id}/showcase`, {
        method: "PATCH",
        body: JSON.stringify({ is_showcased: !car.is_showcased }),
      });
      playSubTabSwitch();
      setSelected({ ...car, is_showcased: updated.is_showcased });
      loadGarage();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const putOnMarket = async () => {
    if (!selected) return;
    try {
      await apiRequest("/market/listings", {
        method: "POST",
        body: JSON.stringify({ car_ids: [selected.id], price: Number(listPrice) }),
      });
      playCoin();
      onToast("Автомобиль выставлен на рынок");
      setSelected(null);
      loadGarage();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Коллекция ({cars.length})</h2>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as "date_desc" | "cv_desc")}
          className="rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="cv_desc">По стоимости</option>
          <option value="date_desc">Сначала новые</option>
        </select>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
        <select
          value={rarity}
          onChange={(e) => setRarity(e.target.value as CarRarity | "")}
          className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
        >
          <option value="">Все редкости</option>
          {RARITIES.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <select
          value={bodyType}
          onChange={(e) => setBodyType(e.target.value as BodyType | "")}
          className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
        >
          <option value="">Все кузова</option>
          {BODY_TYPES.map((b) => (
            <option key={b} value={b}>{b}</option>
          ))}
        </select>
      </div>

      {cars.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 py-12 text-center text-sm text-slate-500">
          В гараже пока пусто — открой контейнер на Главной
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          {cars.map((car) => {
            const st = RARITY_STYLE[car.model.rarity];
            return (
              <button
                key={car.id}
                onClick={() => openCar(car.id)}
                className={`rounded-2xl border ${st.border} bg-slate-900 p-2.5 text-left transition active:scale-[0.98]`}
              >
                <div className="relative">
                  <CarArtwork
                    slug={car.model.image_slug}
                    rarity={car.model.rarity}
                    bodyType={car.model.body_type}
                    alt={car.model.model}
                    className="aspect-[16/10] w-full"
                  />
                  <span className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold ${st.badge}`}>
                    {car.model.rarity}
                  </span>
                  {car.is_showcased && (
                    <Star className="absolute right-1.5 top-1.5 h-4 w-4 fill-amber-400 text-amber-400" />
                  )}
                  {car.lock_type !== "NONE" && (
                    <Lock className="absolute bottom-1.5 right-1.5 h-3.5 w-3.5 text-rose-400" />
                  )}
                </div>
                <div className="mt-2 truncate text-xs font-semibold text-white">
                  {car.model.brand} {car.model.model}
                </div>
                <div className="mt-0.5 text-[11px] font-medium text-emerald-400">
                  {fmtMoney(car.model.cv)}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-start justify-between">
              <div>
                <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${RARITY_STYLE[selected.model.rarity].badge}`}>
                  {selected.model.rarity} · {selected.model.body_type}
                </span>
                <h3 className="mt-1.5 text-base font-bold text-white">
                  {selected.model.brand} {selected.model.model}
                </h3>
              </div>
              <button onClick={() => setSelected(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800">
                <X className="h-5 w-5" />
              </button>
            </div>

            <CarArtwork
              slug={selected.model.image_slug}
              rarity={selected.model.rarity}
              bodyType={selected.model.body_type}
              alt={selected.model.model}
              className="mt-2 aspect-[16/10] w-full"
            />

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-slate-950 p-2.5">
                <div className="text-slate-400">Коллекционная стоимость</div>
                <div className="mt-0.5 font-bold text-white">{fmtMoney(selected.model.cv)}</div>
              </div>
              <div className="rounded-xl bg-slate-950 p-2.5">
                <div className="text-slate-400">Продажа NPC (-13%)</div>
                <div className="mt-0.5 font-bold text-emerald-400">
                  {fmtMoney(selected.model.npc_sell_price)}
                </div>
              </div>
            </div>

            {showListForm ? (
              <div className="mt-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="text-xs text-slate-400">
                  Цена лота (коридор 70%–300%: {fmtMoney(selected.model.cv * 0.7)} — {fmtMoney(selected.model.cv * 3)})
                </div>
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={listPrice}
                    onChange={(e) => setListPrice(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <button
                    onClick={putOnMarket}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Выставить
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-3 gap-2">
                <button
                  onClick={() => toggleShowcase(selected)}
                  className="flex items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-medium text-slate-200"
                >
                  <Star className={`h-3.5 w-3.5 ${selected.is_showcased ? "fill-amber-400 text-amber-400" : ""}`} />
                  {selected.is_showcased ? "Снять" : "Витрина"}
                </button>
                <button
                  disabled={selected.lock_type !== "NONE"}
                  onClick={() => setShowListForm(true)}
                  className="flex items-center justify-center gap-1 rounded-xl bg-blue-600 py-2.5 text-xs font-semibold text-white disabled:opacity-40"
                >
                  <Store className="h-3.5 w-3.5" /> На рынок
                </button>
                <button
                  disabled={selected.lock_type !== "NONE"}
                  onClick={() => sellNpc(selected.id)}
                  className="flex items-center justify-center gap-1 rounded-xl bg-rose-900/70 py-2.5 text-xs font-semibold text-rose-200 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> NPC
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
