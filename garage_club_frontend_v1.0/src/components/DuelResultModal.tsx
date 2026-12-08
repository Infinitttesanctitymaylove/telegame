import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Package, Swords, Trophy, X } from "lucide-react";
import { fmtMoney, RARITY_STYLE } from "../constants";
import { useI18n } from "../i18n";
import { playContainerOpening, playQuizWrong, playWheelWin } from "../sound";
import { DuelOut } from "../types";
import { CarArtwork } from "./CarArtwork";

interface Props {
  duel: DuelOut;
  currentUserId: number | null;
  onClose: () => void;
}

export function DuelResultModal({ duel, currentUserId, onClose }: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"opening" | "reveal">("opening");
  const iWon = currentUserId !== null && duel.winner_id === currentUserId;
  const iParticipated =
    currentUserId !== null &&
    (duel.creator_id === currentUserId || duel.opponent_id === currentUserId);

  useEffect(() => {
    if (phase !== "opening") return;
    const cancelSound = playContainerOpening();
    const timer = window.setTimeout(() => setPhase("reveal"), 1700);
    return () => {
      cancelSound();
      window.clearTimeout(timer);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "reveal") return;
    if (iWon) {
      playWheelWin(true);
    } else if (iParticipated) {
      playQuizWrong();
    } else {
      playWheelWin(false);
    }
  }, [phase, iWon, iParticipated]);

  const sides = [
    {
      userId: duel.creator_id,
      name: duel.creator_name,
      car: duel.creator_car,
      isWinner: duel.winner_id === duel.creator_id,
    },
    {
      userId: duel.opponent_id,
      name: duel.opponent_name || t("common.opponent"),
      car: duel.opponent_car,
      isWinner: duel.winner_id === duel.opponent_id,
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
    >
      {phase === "opening" ? (
        <div className="w-full max-w-sm rounded-3xl border border-slate-800 bg-slate-900 p-6 text-center shadow-2xl">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300">
            <Swords className="h-3.5 w-3.5" />{" "}
            {t("duel.modal_opening_badge", { amount: fmtMoney(duel.bet_amount) })}
          </div>

          <div className="mt-6 flex items-center justify-center gap-5">
            {sides.map((s, idx) => (
              <div key={idx} className="flex flex-col items-center">
                <motion.div
                  animate={{
                    rotate: idx === 0 ? [0, -8, 8, -11, 11, 0] : [0, 8, -8, 11, -11, 0],
                    scale: [1, 1.07, 1.03, 1.14, 1.18],
                  }}
                  transition={{ duration: 1.65, ease: "easeInOut" }}
                  className="flex h-24 w-24 items-center justify-center rounded-2xl border-2 border-slate-600 bg-gradient-to-br from-slate-700/40 to-slate-950 shadow-xl"
                >
                  <Package className="h-11 w-11 text-slate-200" />
                </motion.div>
                <div className="mt-2 max-w-[110px] truncate text-xs font-semibold text-white">
                  {s.name}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 text-xs text-slate-400">{t("duel.modal_opening_hint")}</div>

          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <motion.div
              initial={{ width: "0%" }}
              animate={{ width: "100%" }}
              transition={{ duration: 1.65, ease: "easeInOut" }}
              className="h-full rounded-full bg-amber-400"
            />
          </div>

          <button
            onClick={() => setPhase("reveal")}
            className="mt-4 text-xs text-slate-400 underline hover:text-white"
          >
            {t("common.skip")}
          </button>
        </div>
      ) : (
        <motion.div
          initial={{ scale: 0.85, opacity: 0, y: 16 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 260, damping: 20 }}
          className={`w-full max-w-md rounded-3xl border-2 p-4 shadow-2xl ${
            iWon
              ? "border-emerald-500/70 bg-slate-900"
              : iParticipated
              ? "border-rose-500/60 bg-slate-900"
              : "border-amber-500/60 bg-slate-900"
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Trophy className={`h-4 w-4 ${iWon ? "text-emerald-400" : "text-amber-400"}`} />
              {iWon
                ? t("duel.modal_win", { amount: fmtMoney(duel.payout_amount) })
                : iParticipated
                ? t("duel.modal_lose")
                : t("duel.modal_winner", { name: duel.winner_name || "" })}
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-1 text-[11px] text-slate-400">
            {t("duel.modal_summary", {
              bet: fmtMoney(duel.bet_amount),
              pot: fmtMoney(duel.bet_amount * 2),
              fee: fmtMoney(duel.fee_amount),
            })}
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            {sides.map((s, idx) => {
              const car = s.car;
              const st = car ? RARITY_STYLE[car.rarity] : RARITY_STYLE.Common;
              return (
                <div
                  key={idx}
                  className={`rounded-2xl border p-2.5 ${
                    s.isWinner
                      ? "border-emerald-500/80 bg-emerald-950/25 ring-1 ring-emerald-400/30"
                      : "border-slate-800 bg-slate-950/80 opacity-85"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-bold text-white">{s.name}</span>
                    {s.isWinner && (
                      <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                        WIN
                      </span>
                    )}
                  </div>

                  {car && (
                    <>
                      <CarArtwork
                        slug={car.image_slug}
                        rarity={car.rarity}
                        bodyType={car.body_type}
                        alt={car.model}
                        className="mt-2 aspect-[16/10] w-full"
                      />
                      <div className="mt-2 flex items-center justify-between gap-1">
                        <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${st.badge}`}>
                          {car.rarity}
                        </span>
                        <span
                          className={`text-xs font-extrabold ${
                            s.isWinner ? "text-emerald-400" : "text-slate-300"
                          }`}
                        >
                          {fmtMoney(car.cv)}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[11px] font-medium text-slate-200">
                        {car.brand} {car.model}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-3 rounded-xl bg-slate-950 px-3 py-2 text-center text-[11px] text-slate-400">
            {t("duel.modal_car_added")}
          </div>

          <button
            onClick={onClose}
            className="mt-3 w-full rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white hover:bg-blue-500"
          >
            {t("common.ok")}
          </button>
        </motion.div>
      )}
    </motion.div>
  );
}
