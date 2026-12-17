import math
import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import get_db
from game_logic import (
    DAILY_ALL_BONUS_ENERGY, DAILY_QUESTS, MINIGAME_ENERGY_COST,
    MINIGAME_NETWORK_BUFFER_SECONDS, MINIGAME_REWARDS, MINIGAME_XP_REWARD,
    WEEKLY_ALL_BONUS_ENERGY, WEEKLY_QUESTS, build_minigame_question,
    compute_energy, current_daily_key, current_weekly_key,
    pick_random_car, roll_drop_rarity
)
from models import (
    Achievement, CarHistory, CarModel, CarRarity, CurrencyLedger,
    MinigameSession, PassClaim, PassRewardType, SeasonPassReward,
    User, UserAchievement, UserCar, UserCosmetic, UserQuestProgress,
    WheelSpin
)
from schemas import (
    MinigameAnswerRequest, MinigameAnswerResponse, MinigameClaimResponse,
    MinigameQuestionOut, MinigameStartRequest, MinigameStartResponse,
    PassClaimRequest
)
from services import (
    flush_passive, get_active_season, get_or_create_season_state,
    increment_quest, sync_user_achievements, to_model_out
)

router = APIRouter(prefix="/api/v1", tags=["activities"])

NEWBIE_WHEEL_DAYS = 7
WHEEL_SPINS_NORMAL = 3
WHEEL_SPINS_NEWBIE = 3
WHEEL_RESET_HOURS = 12
WHEEL_NEWBIE_MULTIPLIER = 1.5


def _wheel_window(now: datetime) -> tuple[datetime, datetime, str]:
    dkey = current_daily_key(now)
    if now.hour < WHEEL_RESET_HOURS:
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    else:
        start = now.replace(hour=WHEEL_RESET_HOURS, minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=WHEEL_RESET_HOURS)
    return start, end, dkey

WHEEL_TIER_ORDER: list[CarRarity] = [
    CarRarity.Common,
    CarRarity.Uncommon,
    CarRarity.Rare,
    CarRarity.Epic,
    CarRarity.Legendary,
    CarRarity.Mythic,
]

WHEEL_TIER_CONFIG: dict[CarRarity, dict] = {
    CarRarity.Common: {
        "cash": (1_500, 3_500, 7_500),
        "energy": 20,
        "xp": 250,
        "containers": (CarRarity.Common, CarRarity.Uncommon, CarRarity.Rare),
    },
    CarRarity.Uncommon: {
        "cash": (2_500, 5_500, 12_000),
        "energy": 25,
        "xp": 300,
        "containers": (CarRarity.Common, CarRarity.Uncommon, CarRarity.Rare),
    },
    CarRarity.Rare: {
        "cash": (4_000, 9_000, 20_000),
        "energy": 30,
        "xp": 350,
        "containers": (CarRarity.Uncommon, CarRarity.Rare, CarRarity.Epic),
    },
    CarRarity.Epic: {
        "cash": (7_000, 16_000, 35_000),
        "energy": 40,
        "xp": 450,
        "containers": (CarRarity.Uncommon, CarRarity.Rare, CarRarity.Epic),
    },
    CarRarity.Legendary: {
        "cash": (12_000, 28_000, 60_000),
        "energy": 50,
        "xp": 550,
        "containers": (CarRarity.Rare, CarRarity.Epic, CarRarity.Legendary),
    },
    CarRarity.Mythic: {
        "cash": (20_000, 48_000, 100_000),
        "energy": 65,
        "xp": 700,
        "containers": (CarRarity.Epic, CarRarity.Legendary, CarRarity.Mythic),
    },
}

WHEEL_RARITY_COLOR: dict[CarRarity, str] = {
    CarRarity.Common: "#334155",
    CarRarity.Uncommon: "#065f46",
    CarRarity.Rare: "#1d4ed8",
    CarRarity.Epic: "#6d28d9",
    CarRarity.Legendary: "#b45309",
    CarRarity.Mythic: "#be123c",
}


async def _get_user_wheel_tier(db: AsyncSession, user_id: int) -> tuple[CarRarity, CarRarity | None]:
    rank_map = {r: idx for idx, r in enumerate(WHEEL_TIER_ORDER)}
    best_idx = 0

    # 1. Containers bought with cash (ref_id stores container rarity)
    ledger_refs = (
        await db.execute(
            select(CurrencyLedger.ref_id)
            .where(
                CurrencyLedger.user_id == user_id,
                CurrencyLedger.reason == "CONTAINER_BUY",
                CurrencyLedger.ref_id.is_not(None),
            )
            .distinct()
        )
    ).scalars().all()
    for ref in ledger_refs:
        try:
            r = CarRarity(str(ref))
            if r == CarRarity.Secret:
                r = CarRarity.Mythic
            best_idx = max(best_idx, rank_map.get(r, 0))
        except ValueError:
            continue

    # 2. Containers opened via energy / stars (check dropped car rarities)
    car_rarities = (
        await db.execute(
            select(CarModel.rarity)
            .join(UserCar, UserCar.model_id == CarModel.id)
            .where(
                UserCar.owner_id == user_id,
                UserCar.acquired_via.in_(
                    ["CONTAINER_ENERGY", "CONTAINER_CASH", "CONTAINER_STARS", "CONTAINER"]
                ),
            )
            .distinct()
        )
    ).scalars().all()
    for r in car_rarities:
        eff = CarRarity.Mythic if r == CarRarity.Secret else r
        best_idx = max(best_idx, rank_map.get(eff, 0))

    tier = WHEEL_TIER_ORDER[best_idx]
    next_tier = WHEEL_TIER_ORDER[best_idx + 1] if best_idx + 1 < len(WHEEL_TIER_ORDER) else None
    return tier, next_tier


def _build_wheel_sectors(tier: CarRarity) -> list[dict]:
    cfg = WHEEL_TIER_CONFIG.get(tier, WHEEL_TIER_CONFIG[CarRarity.Common])
    c_low, c_mid, c_high = cfg["cash"]
    r_low, r_mid, r_top = cfg["containers"]
    return [
        {"id": "cash_1500", "type": "CASH", "amount": c_low, "weight": 26, "color": "#1e293b"},
        {"id": "energy_20", "type": "ENERGY", "amount": cfg["energy"], "weight": 18, "color": "#064e3b"},
        {"id": "cash_3500", "type": "CASH", "amount": c_mid, "weight": 18, "color": "#1e3a8a"},
        {"id": "xp_250", "type": "XP", "amount": cfg["xp"], "weight": 14, "color": "#3b0764"},
        {"id": "container_common", "type": "CONTAINER", "rarity": r_low, "weight": 10, "color": WHEEL_RARITY_COLOR[r_low]},
        {"id": "cash_7500", "type": "CASH", "amount": c_high, "weight": 7, "color": "#78350f"},
        {"id": "container_uncommon", "type": "CONTAINER", "rarity": r_mid, "weight": 5, "color": WHEEL_RARITY_COLOR[r_mid]},
        {"id": "container_rare", "type": "CONTAINER", "rarity": r_top, "weight": 2, "color": WHEEL_RARITY_COLOR[r_top]},
    ]


def _fmt_money_ru(val: int) -> str:
    return "$" + f"{int(val):,}".replace(",", " ")


def _quest_description(code: str, meta: dict) -> str:
    if meta.get("description"):
        return str(meta["description"])

    t = int(meta.get("target", 1))
    t_money = _fmt_money_ru(t)

    by_code = {
        "daily_activity": f"Выиграй в мини-игре («Дрэг-шифт» или «Ночная погоня») — {t} раз(а)",
        "daily_new_car": f"Получи {t} новых авто из кейсов, колеса или крафта",
        "daily_open": f"Открой {t} контейнер(а/ов) на главной странице",
        "daily_container": f"Открой {t} контейнер(а/ов) на главной странице",
        "daily_containers": f"Открой {t} контейнер(а/ов) на главной странице",
        "daily_passive": f"Собери пассивный доход в разделе «Гараж» ({t} раз)",
        "daily_market": f"Купи или продай авто на рынке ({t} раз)",
        "daily_trade": f"Заверши {t} сделку(и) на рынке или в обменах",
        "daily_like": f"Поставь лайк гаражу другого игрока ({t} раз)",
        "daily_social": f"Поставь лайк гаражу другого игрока ({t} раз)",
        "daily_craft": f"Скрафти {t} авто в разделе «Гараж → Крафт»",
        "daily_duel": f"Сыграй {t} дуэль(и) в чате или с друзьями",
        "daily_vasya": f"Выполни {t} заказ(а) у Васи в гараже",
        "weekly_activity": f"Выиграй в мини-играх {t} раз(а) за неделю",
        "weekly_new_car": f"Пополни гараж на {t} новых авто за неделю",
        "weekly_capital": f"Заработай {t_money} за неделю (игры, продажи, колесо)",
        "weekly_open": f"Открой {t} контейнеров на главной за неделю",
        "weekly_container": f"Открой {t} контейнеров на главной за неделю",
        "weekly_containers": f"Открой {t} контейнеров на главной за неделю",
        "weekly_market": f"Соверши {t} сделок на рынке за неделю",
        "weekly_trade": f"Соверши {t} обменов или сделок за неделю",
        "weekly_social": f"Поставь {t} лайков другим игрокам за неделю",
        "weekly_like": f"Поставь {t} лайков другим игрокам за неделю",
        "weekly_craft": f"Скрафти {t} авто в гараже за неделю",
        "weekly_duel": f"Сыграй {t} дуэлей за неделю",
    }
    if code in by_code:
        return by_code[code]

    title_low = str(meta.get("title", "")).lower()
    if "знаток" in title_low:
        return f"Выиграй в мини-игре («Дрэг-шифт» или «Ночная погоня») — {t} раз(а)"
    if "охотник" in title_low:
        return f"Получи {t} новых авто из кейсов, колеса или крафта"
    if "коллекционер" in title_low:
        return f"Собери пассивный доход в гараже или открой кейсы ({t})"
    if "капитал" in title_low or "богат" in title_low:
        return f"Заработай {t_money} за игры, продажи и колесо"
    if "торгов" in title_low or "перекуп" in title_low or "рынок" in title_low:
        return f"Соверши {t} сделку(и) на рынке или у Васи"
    if "лайк" in title_low or "соц" in title_low:
        return f"Поставь {t} лайк(а/ов) гаражам других игроков"
    return f"Выполни действие {t} раз(а), чтобы получить награду"


def _wheel_meta(user: User, now: datetime) -> tuple[bool, int, int, str]:
    created_at = user.created_at or now
    newbie_until = created_at + timedelta(days=NEWBIE_WHEEL_DAYS)
    is_newbie = now < newbie_until
    days_left = max(0, math.ceil((newbie_until - now).total_seconds() / 86400)) if is_newbie else 0
    daily_limit = WHEEL_SPINS_NEWBIE if is_newbie else WHEEL_SPINS_NORMAL
    return is_newbie, days_left, daily_limit, newbie_until.isoformat()


def _format_wheel_sectors(sectors: list[dict], is_newbie: bool) -> list[dict]:
    mult = WHEEL_NEWBIE_MULTIPLIER if is_newbie else 1.0
    out = []
    for s in sectors:
        rtype = s["type"]
        if rtype == "CASH":
            amt = int(round(s["amount"] * mult))
            label = f"${amt:,}".replace(",", " ")
            out.append({
                "id": s["id"],
                "type": rtype,
                "label": label,
                "amount": amt,
                "container_rarity": None,
                "color": s["color"],
            })
        elif rtype == "ENERGY":
            amt = int(round(s["amount"] * mult))
            out.append({
                "id": s["id"],
                "type": rtype,
                "label": f"+{amt} ⚡",
                "amount": amt,
                "container_rarity": None,
                "color": s["color"],
            })
        elif rtype == "XP":
            amt = int(round(s["amount"] * mult))
            out.append({
                "id": s["id"],
                "type": rtype,
                "label": f"+{amt} XP",
                "amount": amt,
                "container_rarity": None,
                "color": s["color"],
            })
        else:
            rar: CarRarity = s["rarity"]
            out.append({
                "id": s["id"],
                "type": rtype,
                "label": f"{rar.value}",
                "amount": None,
                "container_rarity": rar.value,
                "color": s["color"],
            })
    return out


def _roll_wheel_sector(sectors: list[dict]) -> tuple[int, dict]:
    total = sum(s["weight"] for s in sectors)
    roll = secrets.randbelow(total)
    acc = 0
    for idx, s in enumerate(sectors):
        acc += s["weight"]
        if roll < acc:
            return idx, s
    return 0, sectors[0]


def _question_out(step: int, q: dict) -> MinigameQuestionOut:
    return MinigameQuestionOut(
        step=step,
        image_slug=q["image_slug"],
        car_label=q.get("car_label"),
        options=q["options"],
        expires_at=q["expires_at"],
    )


async def _grant_container_drop(db: AsyncSession, user: User, uss, season_id: int, rarity: CarRarity, source: str) -> CarModel:
    drop_rarity = roll_drop_rarity(rarity)
    pool = (await db.execute(select(CarModel).where(CarModel.rarity == drop_rarity))).scalars().all()
    model = pick_random_car(pool)
    now = datetime.now(timezone.utc)
    flush_passive(uss, now)
    uss.total_cv += model.cv
    car = UserCar(owner_id=user.id, season_id=season_id, model_id=model.id, acquired_via=source)
    db.add(car)
    await db.flush()
    db.add(CarHistory(user_car_id=car.id, to_user_id=user.id, event_type="DROP"))
    await increment_quest(db, user.id, season_id, "daily_new_car", 1)
    await increment_quest(db, user.id, season_id, "weekly_new_car", 1)
    return model


@router.get("/wheel")
async def get_wheel_status(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    window_start, next_reset, dkey = _wheel_window(now)
    is_newbie, days_left, daily_limit, newbie_until = _wheel_meta(user, now)
    conds = [WheelSpin.user_id == user.id, WheelSpin.day_key == dkey]
    if hasattr(WheelSpin, "created_at"):
        conds.append(WheelSpin.created_at >= window_start)
    spins_used = (
        await db.execute(select(func.count(WheelSpin.id)).where(*conds))
    ).scalar_one()
    tier, next_tier = await _get_user_wheel_tier(db, user.id)
    sectors = _build_wheel_sectors(tier)
    return {
        "spins_used": spins_used,
        "daily_limit": daily_limit,
        "spins_left": max(0, daily_limit - spins_used),
        "is_newbie_week": is_newbie,
        "newbie_days_left": days_left,
        "newbie_until": newbie_until,
        "reward_multiplier": WHEEL_NEWBIE_MULTIPLIER if is_newbie else 1.0,
        "next_reset_at": next_reset.isoformat(),
        "wheel_tier": tier.value,
        "next_wheel_tier": next_tier.value if next_tier else None,
        "sectors": _format_wheel_sectors(sectors, is_newbie),
    }


@router.post("/wheel/spin")
async def spin_wheel(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    window_start, next_reset, dkey = _wheel_window(now)
    season = await get_active_season(db)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    is_newbie, days_left, daily_limit, _ = _wheel_meta(db_user, now)

    conds = [WheelSpin.user_id == db_user.id, WheelSpin.day_key == dkey]
    if hasattr(WheelSpin, "created_at"):
        conds.append(WheelSpin.created_at >= window_start)
    spins_used = (
        await db.execute(select(func.count(WheelSpin.id)).where(*conds))
    ).scalar_one()
    if spins_used >= daily_limit:
        raise HTTPException(400, "NO_SPINS_LEFT")

    tier, next_tier = await _get_user_wheel_tier(db, db_user.id)
    sectors = _build_wheel_sectors(tier)
    sector_idx, sector = _roll_wheel_sector(sectors)
    formatted = _format_wheel_sectors(sectors, is_newbie)[sector_idx]
    uss = await get_or_create_season_state(db, db_user.id, season.id, lock=True)

    dropped_car = None
    reward_amount = formatted["amount"]
    container_rarity = formatted["container_rarity"]

    if sector["type"] == "CASH" and reward_amount:
        uss.balance += reward_amount
        uss.season_earned += reward_amount
        db_user.total_earned += reward_amount
        db.add(CurrencyLedger(
            user_id=db_user.id,
            season_id=season.id,
            delta=reward_amount,
            balance_after=uss.balance,
            reason="WHEEL",
            ref_id=sector["id"],
        ))
        await increment_quest(db, db_user.id, season.id, "weekly_capital", reward_amount)
    elif sector["type"] == "ENERGY" and reward_amount:
        cur_e, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = cur_e + reward_amount
        db_user.energy_updated_at = now
    elif sector["type"] == "XP" and reward_amount:
        uss.season_xp += reward_amount
    elif sector["type"] == "CONTAINER":
        rar: CarRarity = sector["rarity"]
        dropped = await _grant_container_drop(db, db_user, uss, season.id, rar, "WHEEL")
        dropped_car = to_model_out(dropped).model_dump()

    db.add(WheelSpin(
        user_id=db_user.id,
        season_id=season.id,
        day_key=dkey,
        sector_id=sector["id"],
        reward_type=sector["type"],
        reward_amount=reward_amount,
        container_rarity=container_rarity,
        is_newbie_boost=is_newbie,
    ))
    await db.commit()

    return {
        "sector_index": sector_idx,
        "sector": formatted,
        "dropped_car": dropped_car,
        "spins_left": max(0, daily_limit - (spins_used + 1)),
        "daily_limit": daily_limit,
        "is_newbie_week": is_newbie,
        "newbie_days_left": days_left,
        "new_balance": uss.balance,
        "next_reset_at": next_reset.isoformat(),
        "wheel_tier": tier.value,
        "next_wheel_tier": next_tier.value if next_tier else None,
    }


@router.post("/minigames/start", response_model=MinigameStartResponse)
async def start_minigame(
    req: MinigameStartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    energy, updated_at = compute_energy(db_user.energy, db_user.energy_updated_at, now)
    if energy < MINIGAME_ENERGY_COST:
        raise HTTPException(400, "INSUFFICIENT_ENERGY")

    db_user.energy = energy - MINIGAME_ENERGY_COST
    db_user.energy_updated_at = now if energy >= 100 else updated_at

    old_sessions = (
        await db.execute(
            select(MinigameSession).where(
                MinigameSession.user_id == user.id, MinigameSession.status == "ACTIVE"
            )
        )
    ).scalars().all()
    for s in old_sessions:
        s.status = "FAILED"

    all_models = (await db.execute(select(CarModel))).scalars().all()
    q = build_minigame_question(req.mode, all_models, now)
    session = MinigameSession(
        user_id=user.id,
        season_id=season.id,
        mode=req.mode,
        current_step=1,
        correct_answers=0,
        current_question=q,
        status="ACTIVE",
    )
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return MinigameStartResponse(
        session_id=session.id,
        energy_left=db_user.energy,
        question=_question_out(1, q),
    )


@router.post("/minigames/{session_id}/answer", response_model=MinigameAnswerResponse)
async def answer_minigame(
    session_id: UUID,
    req: MinigameAnswerRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    session = (
        await db.execute(
            select(MinigameSession).where(
                MinigameSession.id == session_id, MinigameSession.user_id == user.id
            ).with_for_update()
        )
    ).scalar_one_or_none()
    if not session or session.status != "ACTIVE":
        raise HTTPException(404, "SESSION_NOT_ACTIVE")

    expires = datetime.fromisoformat(session.current_question["expires_at"])
    if now > expires + timedelta(seconds=MINIGAME_NETWORK_BUFFER_SECONDS):
        session.status = "FAILED"
        await db.commit()
        return MinigameAnswerResponse(correct=False, correct_answers=session.correct_answers, can_claim=False, finished=True)

    if req.option_index != session.current_question["correct_idx"]:
        session.status = "FAILED"
        await db.commit()
        return MinigameAnswerResponse(correct=False, correct_answers=session.correct_answers, can_claim=False, finished=True)

    session.correct_answers += 1

    if session.correct_answers >= 11:
        session.status = "WON_11"
        uss = await get_or_create_season_state(db, user.id, session.season_id, lock=True)
        uss.season_xp += MINIGAME_XP_REWARD

        week_start = now - timedelta(days=now.weekday())
        week_start = week_start.replace(hour=0, minute=0, second=0, microsecond=0)
        won_this_week = (
            await db.execute(
                select(func.count(MinigameSession.id)).where(
                    MinigameSession.user_id == user.id,
                    MinigameSession.status == "WON_11",
                    MinigameSession.id != session.id,
                    MinigameSession.created_at >= week_start,
                )
            )
        ).scalar_one()

        container_rarity = CarRarity.Legendary if won_this_week == 0 else CarRarity.Epic
        await _grant_container_drop(db, user, uss, session.season_id, container_rarity, "MINIGAME")
        await increment_quest(db, user.id, session.season_id, "daily_activity", 1)
        await increment_quest(db, user.id, session.season_id, "weekly_activity", 1)
        await db.commit()
        return MinigameAnswerResponse(
            correct=True,
            correct_answers=11,
            can_claim=False,
            finished=True,
            won_container=container_rarity.value,
            xp_gained=MINIGAME_XP_REWARD,
        )

    session.current_step += 1
    all_models = (await db.execute(select(CarModel))).scalars().all()
    next_q = build_minigame_question(session.mode, all_models, now)
    session.current_question = next_q
    await db.commit()

    can_claim = session.correct_answers >= 5
    return MinigameAnswerResponse(
        correct=True,
        correct_answers=session.correct_answers,
        can_claim=can_claim,
        reward_preview=MINIGAME_REWARDS.get(session.correct_answers),
        finished=False,
        next_question=_question_out(session.current_step, next_q),
    )


@router.post("/minigames/{session_id}/claim", response_model=MinigameClaimResponse)
async def claim_minigame(
    session_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(MinigameSession).where(
                MinigameSession.id == session_id, MinigameSession.user_id == user.id
            ).with_for_update()
        )
    ).scalar_one_or_none()
    if not session or session.status != "ACTIVE":
        raise HTTPException(404, "SESSION_NOT_ACTIVE")
    if session.correct_answers < 5:
        raise HTTPException(400, "MIN_5_ANSWERS_REQUIRED")

    reward = MINIGAME_REWARDS[session.correct_answers]
    session.status = "CLAIMED"
    uss = await get_or_create_season_state(db, user.id, session.season_id, lock=True)
    uss.balance += reward
    uss.season_earned += reward
    uss.season_xp += MINIGAME_XP_REWARD
    user.total_earned += reward

    db.add(CurrencyLedger(
        user_id=user.id, season_id=session.season_id, delta=reward,
        balance_after=uss.balance, reason="MINIGAME", ref_id=str(session.id),
    ))
    await increment_quest(db, user.id, session.season_id, "daily_activity", 1)
    await increment_quest(db, user.id, session.season_id, "weekly_activity", 1)
    await increment_quest(db, user.id, session.season_id, "weekly_capital", reward)
    await db.commit()
    return MinigameClaimResponse(cash_reward=reward, xp_gained=MINIGAME_XP_REWARD, new_balance=uss.balance)


def _quest_energy_reward(meta: dict, defs: dict, is_weekly: bool) -> int:
    if "energy" in meta and meta["energy"] is not None:
        return max(8, min(15, int(meta["energy"])))
    xps = sorted({int(m.get("xp", 100)) for m in defs.values()})
    xp_val = int(meta.get("xp", 100))
    pos = xps.index(xp_val) if xp_val in xps else 0
    ratio = pos / max(1, len(xps) - 1) if len(xps) > 1 else 0.5
    if is_weekly:
        return int(round(12 + ratio * 3))  # 12..15 energy
    return int(round(8 + ratio * 4))  # 8..12 energy


def _all_quests_bonus_xp(defs: dict, fallback_xp: int) -> int:
    total = sum(int(m.get("xp", 0)) for m in defs.values())
    return total if total > 0 else fallback_xp


@router.get("/quests")
async def get_quests(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    dkey = current_daily_key(now)
    wkey = current_weekly_key(now)

    rows = (
        await db.execute(
            select(UserQuestProgress).where(
                UserQuestProgress.user_id == user.id,
                UserQuestProgress.season_id == season.id,
                UserQuestProgress.period_key.in_([dkey, wkey]),
            )
        )
    ).scalars().all()
    prog_map = {(r.quest_code, r.period_key): r for r in rows}

    def fmt(defs, pkey, is_weekly: bool):
        out = []
        for code, meta in defs.items():
            rec = prog_map.get((code, pkey))
            out.append({
                "code": code,
                "title": meta["title"],
                "description": _quest_description(code, meta),
                "progress": min(meta["target"], rec.progress) if rec else 0,
                "target": meta["target"],
                "xp": 0,
                "energy": _quest_energy_reward(meta, defs, is_weekly),
                "claimed": rec.claimed if rec else False,
            })
        return out

    return {
        "daily": fmt(DAILY_QUESTS, dkey, False),
        "weekly": fmt(WEEKLY_QUESTS, wkey, True),
        "daily_bonus_claimed": prog_map.get(("daily_all_bonus", dkey), None) is not None,
        "weekly_bonus_claimed": prog_map.get(("weekly_all_bonus", wkey), None) is not None,
        "daily_bonus_xp": _all_quests_bonus_xp(DAILY_QUESTS, 500),
        "weekly_bonus_xp": _all_quests_bonus_xp(WEEKLY_QUESTS, 1500),
    }


@router.post("/quests/{quest_code}/claim")
async def claim_quest(
    quest_code: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    dkey = current_daily_key(now)
    wkey = current_weekly_key(now)

    if quest_code in ("daily_all_bonus", "weekly_all_bonus"):
        is_daily = quest_code == "daily_all_bonus"
        defs = DAILY_QUESTS if is_daily else WEEKLY_QUESTS
        pkey = dkey if is_daily else wkey
        bonus_xp = _all_quests_bonus_xp(defs, 500 if is_daily else 1500)

        existing = (
            await db.execute(
                select(UserQuestProgress).where(
                    UserQuestProgress.user_id == user.id,
                    UserQuestProgress.season_id == season.id,
                    UserQuestProgress.quest_code == quest_code,
                    UserQuestProgress.period_key == pkey,
                )
            )
        ).scalar_one_or_none()
        if existing:
            raise HTTPException(409, "ALREADY_CLAIMED")

        rows = (
            await db.execute(
                select(UserQuestProgress).where(
                    UserQuestProgress.user_id == user.id,
                    UserQuestProgress.season_id == season.id,
                    UserQuestProgress.period_key == pkey,
                    UserQuestProgress.quest_code.in_(list(defs.keys())),
                )
            )
        ).scalars().all()
        if len(rows) < len(defs) or any(r.progress < r.target for r in rows):
            raise HTTPException(400, "NOT_ALL_QUESTS_COMPLETED")

        uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
        uss.season_xp += bonus_xp
        db.add(UserQuestProgress(
            user_id=user.id, season_id=season.id, quest_code=quest_code,
            period_key=pkey, progress=1, target=1, claimed=True,
        ))
        await db.commit()
        return {"xp_gained": bonus_xp, "season_xp": uss.season_xp}

    if quest_code in DAILY_QUESTS:
        meta, defs, pkey, is_weekly = DAILY_QUESTS[quest_code], DAILY_QUESTS, dkey, False
    elif quest_code in WEEKLY_QUESTS:
        meta, defs, pkey, is_weekly = WEEKLY_QUESTS[quest_code], WEEKLY_QUESTS, wkey, True
    else:
        raise HTTPException(404, "QUEST_NOT_FOUND")

    rec = (
        await db.execute(
            select(UserQuestProgress).where(
                UserQuestProgress.user_id == user.id,
                UserQuestProgress.season_id == season.id,
                UserQuestProgress.quest_code == quest_code,
                UserQuestProgress.period_key == pkey,
            ).with_for_update()
        )
    ).scalar_one_or_none()
    if not rec or rec.progress < rec.target:
        raise HTTPException(400, "QUEST_NOT_COMPLETED")
    if rec.claimed:
        raise HTTPException(409, "ALREADY_CLAIMED")

    energy_reward = _quest_energy_reward(meta, defs, is_weekly)
    rec.claimed = True
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    energy, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
    db_user.energy = energy + energy_reward
    db_user.energy_updated_at = now
    await db.commit()
    return {"energy_gained": energy_reward, "energy": db_user.energy}


@router.get("/pass")
async def get_season_pass(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id)
    rewards = (
        await db.execute(
            select(SeasonPassReward)
            .where(SeasonPassReward.season_id == season.id)
            .order_by(SeasonPassReward.level, SeasonPassReward.track)
        )
    ).scalars().all()
    claims = (
        await db.execute(
            select(PassClaim).where(PassClaim.user_id == user.id, PassClaim.season_id == season.id)
        )
    ).scalars().all()
    claimed_set = {(c.level, c.track) for c in claims}

    return {
        "season_number": season.number,
        "season_xp": uss.season_xp,
        "level": uss.season_xp // 1000,
        "has_premium_pass": uss.has_premium_pass,
        "rewards": [
            {
                "level": r.level,
                "track": r.track,
                "reward_type": r.reward_type.value,
                "reward_amount": r.reward_amount,
                "container_rarity": r.container_rarity.value if r.container_rarity else None,
                "cosmetic_item_id": r.cosmetic_item_id,
                "claimed": (r.level, r.track) in claimed_set,
            }
            for r in rewards
        ],
    }


@router.post("/pass/claim")
async def claim_pass_reward(
    req: PassClaimRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    current_level = uss.season_xp // 1000
    if req.level > current_level:
        raise HTTPException(400, "LEVEL_NOT_REACHED")
    if req.track == "PREMIUM" and not uss.has_premium_pass:
        raise HTTPException(403, "PREMIUM_REQUIRED")

    already = (
        await db.execute(
            select(PassClaim).where(
                PassClaim.user_id == user.id,
                PassClaim.season_id == season.id,
                PassClaim.level == req.level,
                PassClaim.track == req.track,
            )
        )
    ).scalar_one_or_none()
    if already:
        raise HTTPException(409, "ALREADY_CLAIMED")

    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()

    if req.level > 30:
        bonus_energy = 10 if req.track == "FREE" else 15
        energy, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = energy + bonus_energy
        db_user.energy_updated_at = now
        db.add(PassClaim(user_id=user.id, season_id=season.id, level=req.level, track=req.track))
        await db.commit()
        return {"claimed": "ENERGY", "amount": bonus_energy}

    reward = (
        await db.execute(
            select(SeasonPassReward).where(
                SeasonPassReward.season_id == season.id,
                SeasonPassReward.level == req.level,
                SeasonPassReward.track == req.track,
            )
        )
    ).scalar_one_or_none()
    if not reward:
        raise HTTPException(404, "REWARD_NOT_FOUND")

    result = {"claimed": reward.reward_type.value}
    if reward.reward_type == PassRewardType.CASH:
        amt = reward.reward_amount or 0
        uss.balance += amt
        uss.season_earned += amt
        db_user.total_earned += amt
        db.add(CurrencyLedger(user_id=user.id, season_id=season.id, delta=amt, balance_after=uss.balance, reason="PASS_REWARD"))
        result["amount"] = amt
    elif reward.reward_type == PassRewardType.ENERGY:
        amt = reward.reward_amount or 0
        energy, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = energy + amt
        db_user.energy_updated_at = now
        result["amount"] = amt
    elif reward.reward_type == PassRewardType.CONTAINER and reward.container_rarity:
        dropped = await _grant_container_drop(db, db_user, uss, season.id, reward.container_rarity, "PASS")
        result["car"] = f"{dropped.brand} {dropped.model}"
    elif reward.reward_type == PassRewardType.COSMETIC and reward.cosmetic_item_id:
        db.add(UserCosmetic(user_id=user.id, cosmetic_id=reward.cosmetic_item_id))
        result["cosmetic_item_id"] = reward.cosmetic_item_id
    elif reward.reward_type == PassRewardType.SECRET_CAR:
        secret_model = (await db.execute(select(CarModel).where(CarModel.id == season.secret_car_model_id))).scalar_one()
        flush_passive(uss, now)
        uss.total_cv += secret_model.cv
        car = UserCar(owner_id=user.id, season_id=season.id, model_id=secret_model.id, acquired_via="PASS")
        db.add(car)
        await db.flush()
        db.add(CarHistory(user_car_id=car.id, to_user_id=user.id, event_type="DROP"))
        result["car"] = f"{secret_model.brand} {secret_model.model}"

    db.add(PassClaim(user_id=user.id, season_id=season.id, level=req.level, track=req.track))
    await db.commit()
    return result


@router.get("/achievements")
async def get_achievements(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    await sync_user_achievements(db, user, season.id)
    await db.commit()
    all_ach = (await db.execute(select(Achievement))).scalars().all()
    user_ach = (
        await db.execute(
            select(UserAchievement).where(
                UserAchievement.user_id == user.id,
                UserAchievement.season_id.in_([0, season.id]),
            )
        )
    ).scalars().all()
    ua_map = {ua.achievement_code: ua for ua in user_ach}

    return [
        {
            "code": a.code,
            "category": a.category,
            "title": a.title,
            "description": a.description,
            "is_seasonal": a.is_seasonal,
            "target": a.target_value,
            "progress": ua_map[a.code].progress if a.code in ua_map else 0,
            "unlocked": bool(a.code in ua_map and ua_map[a.code].unlocked_at),
            "claimed": bool(a.code in ua_map and ua_map[a.code].claimed_at),
            "reward": a.reward_payload,
        }
        for a in all_ach
    ]


@router.post("/achievements/{code}/claim")
async def claim_achievement(
    code: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    await sync_user_achievements(db, user, season.id)

    ach = (await db.execute(select(Achievement).where(Achievement.code == code))).scalar_one_or_none()
    if not ach:
        raise HTTPException(404, "ACHIEVEMENT_NOT_FOUND")

    sid = season.id if ach.is_seasonal else 0
    ua = (
        await db.execute(
            select(UserAchievement).where(
                UserAchievement.user_id == user.id,
                UserAchievement.achievement_code == code,
                UserAchievement.season_id == sid,
            ).with_for_update()
        )
    ).scalar_one_or_none()

    if not ua or ua.unlocked_at is None:
        raise HTTPException(400, "ACHIEVEMENT_NOT_UNLOCKED")
    if ua.claimed_at is not None:
        raise HTTPException(409, "ALREADY_CLAIMED")

    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    payload = ach.reward_payload or {}
    granted = {}

    if "cash" in payload:
        amt = int(payload["cash"])
        uss.balance += amt
        uss.season_earned += amt
        db_user.total_earned += amt
        db.add(CurrencyLedger(
            user_id=user.id, season_id=season.id, delta=amt,
            balance_after=uss.balance, reason="ACHIEVEMENT", ref_id=code,
        ))
        granted["cash"] = amt

    if "energy" in payload:
        amt = int(payload["energy"])
        cur_e, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = cur_e + amt
        db_user.energy_updated_at = now
        granted["energy"] = amt

    if "xp" in payload:
        amt = int(payload["xp"])
        uss.season_xp += amt
        granted["xp"] = amt

    if "container" in payload:
        rar = CarRarity(str(payload["container"]))
        dropped = await _grant_container_drop(db, db_user, uss, season.id, rar, "ACHIEVEMENT")
        granted["car"] = f"{dropped.brand} {dropped.model}"

    ua.claimed_at = now
    await db.commit()
    return {"claimed": code, "granted": granted}
