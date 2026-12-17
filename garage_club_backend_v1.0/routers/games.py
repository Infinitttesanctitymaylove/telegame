from datetime import datetime, timezone
import math
import random
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, ForeignKey, Integer, JSON, String, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from auth import get_current_user
from database import Base, get_db
from models import CarModel, CarRarity, CurrencyLedger, Friendship, User, UserCar
from models_v11 import Referral
from services import (
    get_active_season,
    get_or_create_season_state,
    increment_quest,
)

router = APIRouter(prefix="/api/v1/games", tags=["games"])

DRAG_ENERGY_COST = 10
DRAG_XP_REWARD = 120
CRASH_MIN_BET = 1_000
CRASH_MAX_BET = 250_000
CRASH_RATE = 0.14  # mult(t) = exp(0.14 * t)
CRASH_MAX_MULT = 25.0

CHASE_ENERGY_COST = 5
CHASE_MAX_STAGES = 5
CHASE_STAGE_MULTS = {1: 1.0, 2: 1.75, 3: 2.8, 4: 4.4, 5: 7.0}

RARITY_DRAG_BASE: dict[CarRarity, int] = {
    CarRarity.Common: 2_500,
    CarRarity.Uncommon: 3_500,
    CarRarity.Rare: 5_000,
    CarRarity.Epic: 7_500,
    CarRarity.Legendary: 11_000,
    CarRarity.Mythic: 16_000,
    CarRarity.Secret: 22_000,
}

RARITY_CHASE_BASE: dict[CarRarity, int] = {
    CarRarity.Common: 1_800,
    CarRarity.Uncommon: 2_400,
    CarRarity.Rare: 3_400,
    CarRarity.Epic: 5_000,
    CarRarity.Legendary: 7_200,
    CarRarity.Mythic: 10_500,
    CarRarity.Secret: 14_500,
}


class ArcadeSession(Base):
    __tablename__ = "arcade_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    game_type: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE", nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class DragStartRequest(BaseModel):
    car_id: str | None = None


class DragFinishRequest(BaseModel):
    perfects: int = Field(..., ge=0, le=5)
    goods: int = Field(..., ge=0, le=5)
    misses: int = Field(..., ge=0, le=5)


class CrashStartRequest(BaseModel):
    bet_amount: int = Field(..., ge=CRASH_MIN_BET, le=CRASH_MAX_BET)


class ChaseStartRequest(BaseModel):
    car_id: str | None = None


class ChaseChooseRequest(BaseModel):
    route_id: str = Field(..., min_length=2, max_length=32)


def _sample_crash_point() -> float:
    if random.random() < 0.04:
        return 1.0
    u = random.random()
    raw = 0.96 / max(0.01, 1.0 - u)
    return round(min(CRASH_MAX_MULT, max(1.01, raw)), 2)


def _crash_mult_at(started_at: datetime, now: datetime) -> float:
    elapsed = max(0.0, (now - started_at).total_seconds())
    return round(min(CRASH_MAX_MULT, math.exp(CRASH_RATE * elapsed)), 2)


# ==================== 1. DRAG SHIFT ====================


@router.post("/drag/start")
async def drag_start(
    req: DragStartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    db_user = (
        await db.execute(select(User).where(User.id == user.id).with_for_update())
    ).scalar_one()
    if db_user.energy < DRAG_ENERGY_COST:
        raise HTTPException(400, f"Недостаточно энергии (нужно {DRAG_ENERGY_COST} ⚡)")

    car_label = "Учебный корч"
    car_rarity = CarRarity.Common
    car_cv = 5_000
    car_slug = ""

    if req.car_id:
        row = (
            await db.execute(
                select(UserCar, CarModel)
                .join(CarModel, UserCar.model_id == CarModel.id)
                .where(UserCar.id == req.car_id, UserCar.owner_id == user.id)
            )
        ).first()
        if not row:
            raise HTTPException(404, "Машина не найдена в гараже")
        uc, cm = row
        car_label = f"{cm.brand} {cm.model}"
        car_rarity = cm.rarity
        car_cv = int(uc.final_cv or cm.cv)
        car_slug = cm.image_slug

    db_user.energy -= DRAG_ENERGY_COST
    sid = str(uuid4())
    session = ArcadeSession(
        id=sid,
        user_id=user.id,
        game_type="DRAG",
        status="ACTIVE",
        payload={
            "car_label": car_label,
            "rarity": car_rarity.value,
            "car_cv": car_cv,
            "car_slug": car_slug,
        },
    )
    db.add(session)
    await db.commit()

    return {
        "session_id": sid,
        "energy_left": db_user.energy,
        "car_label": car_label,
        "rarity": car_rarity.value,
        "car_cv": car_cv,
        "car_slug": car_slug,
    }


@router.post("/drag/{session_id}/finish")
async def drag_finish(
    session_id: str,
    req: DragFinishRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if req.perfects + req.goods + req.misses != 5:
        raise HTTPException(400, "Нужно выполнить 5 переключений")

    session = (
        await db.execute(
            select(ArcadeSession)
            .where(
                ArcadeSession.id == session_id,
                ArcadeSession.user_id == user.id,
                ArcadeSession.game_type == "DRAG",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()

    if not session or session.status != "ACTIVE":
        raise HTTPException(400, "Заезд уже завершён или не найден")

    score = req.perfects * 20 + req.goods * 11
    rarity_str = session.payload.get("rarity", "Common")
    try:
        rarity = CarRarity(rarity_str)
    except ValueError:
        rarity = CarRarity.Common

    base_cash = RARITY_DRAG_BASE.get(rarity, 2_500)
    mult = 0.25 + (score / 100.0) * 1.85
    cash_reward = int(round(base_cash * mult / 50.0) * 50)
    won_race = score >= 60
    xp_gain = DRAG_XP_REWARD if won_race else 40

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    uss.balance += cash_reward
    uss.season_xp += xp_gain
    session.status = "FINISHED"

    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=cash_reward,
            balance_after=uss.balance,
            reason="GAME_DRAG",
            ref_id=session.id,
        )
    )
    if won_race:
        await increment_quest(db, user.id, season.id, "daily_activity", 1)
        await increment_quest(db, user.id, season.id, "weekly_activity", 1)

    await db.commit()
    return {
        "won": won_race,
        "score": score,
        "cash_reward": cash_reward,
        "xp_gained": xp_gain,
        "new_balance": uss.balance,
    }


# ==================== 2. TURBO CRASH ====================


@router.post("/crash/start")
async def crash_start(
    req: CrashStartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    if uss.balance < req.bet_amount:
        raise HTTPException(400, "Недостаточно средств")

    uss.balance -= req.bet_amount
    crash_point = _sample_crash_point()
    now = datetime.now(timezone.utc)
    sid = str(uuid4())

    session = ArcadeSession(
        id=sid,
        user_id=user.id,
        game_type="CRASH",
        status="ACTIVE",
        payload={
            "bet": req.bet_amount,
            "crash_point": crash_point,
            "started_at": now.isoformat(),
        },
    )
    db.add(session)
    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=-req.bet_amount,
            balance_after=uss.balance,
            reason="GAME_CRASH_BET",
            ref_id=sid,
        )
    )
    await db.commit()

    return {
        "session_id": sid,
        "bet_amount": req.bet_amount,
        "rate": CRASH_RATE,
        "max_mult": CRASH_MAX_MULT,
        "new_balance": uss.balance,
    }


@router.get("/crash/{session_id}/status")
async def crash_status(
    session_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(ArcadeSession)
            .where(
                ArcadeSession.id == session_id,
                ArcadeSession.user_id == user.id,
                ArcadeSession.game_type == "CRASH",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()

    if not session:
        raise HTTPException(404, "Заезд не найден")

    crash_point = float(session.payload.get("crash_point", 1.0))
    if session.status != "ACTIVE":
        return {
            "status": session.status,
            "crashed": session.status == "CRASHED",
            "crash_point": crash_point,
            "current_mult": crash_point,
        }

    started_at = datetime.fromisoformat(session.payload["started_at"])
    now = datetime.now(timezone.utc)
    cur_mult = _crash_mult_at(started_at, now)

    if cur_mult >= crash_point:
        session.status = "CRASHED"
        await db.commit()
        return {
            "status": "CRASHED",
            "crashed": True,
            "crash_point": crash_point,
            "current_mult": crash_point,
        }

    return {
        "status": "ACTIVE",
        "crashed": False,
        "current_mult": cur_mult,
    }


@router.post("/crash/{session_id}/cashout")
async def crash_cashout(
    session_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(ArcadeSession)
            .where(
                ArcadeSession.id == session_id,
                ArcadeSession.user_id == user.id,
                ArcadeSession.game_type == "CRASH",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()

    if not session:
        raise HTTPException(404, "Заезд не найден")
    if session.status != "ACTIVE":
        crash_point = float(session.payload.get("crash_point", 1.0))
        return {
            "crashed": True,
            "crash_point": crash_point,
            "multiplier": crash_point,
            "payout": 0,
        }

    started_at = datetime.fromisoformat(session.payload["started_at"])
    crash_point = float(session.payload["crash_point"])
    bet = int(session.payload["bet"])
    now = datetime.now(timezone.utc)
    cur_mult = _crash_mult_at(started_at, now)

    if cur_mult >= crash_point:
        session.status = "CRASHED"
        await db.commit()
        return {
            "crashed": True,
            "crash_point": crash_point,
            "multiplier": crash_point,
            "payout": 0,
        }

    payout = int(round(bet * cur_mult))
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    uss.balance += payout
    session.status = "CASHED_OUT"

    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=payout,
            balance_after=uss.balance,
            reason="GAME_CRASH_WIN",
            ref_id=session.id,
        )
    )
    await db.commit()

    return {
        "crashed": False,
        "multiplier": cur_mult,
        "crash_point": crash_point,
        "payout": payout,
        "new_balance": uss.balance,
    }


# ==================== 3. NIGHT CHASE (НОЧНАЯ ПОГОНЯ) ====================

CHASE_ROUTE_POOL = [
    {
        "id": "highway",
        "title": "Прямая трасса",
        "hint": "Бонус: Coupe / Track / Roadster",
        "bonus_mult": 1.0,
    },
    {
        "id": "offroad",
        "title": "Просёлок и промзона",
        "hint": "Бонус: SUV / Pickup",
        "bonus_mult": 1.0,
    },
    {
        "id": "dps_post",
        "title": "Пост ДПС",
        "hint": "Безопасно с Идеальными / Чистыми доками",
        "bonus_mult": 1.0,
    },
    {
        "id": "alleys",
        "title": "Узкие дворы",
        "hint": "Бонус: Hatchback / Sedan / Roadster",
        "bonus_mult": 1.0,
    },
    {
        "id": "ring_road",
        "title": "Рывок по объездной",
        "hint": "Бонус: малый пробег и свежий год",
        "bonus_mult": 1.05,
    },
    {
        "id": "mall_parking",
        "title": "Паркинг ТЦ",
        "hint": "Неприметный кузов + чистые доки",
        "bonus_mult": 1.0,
    },
    {
        "id": "port_shortcut",
        "title": "Срез через порт",
        "hint": "Высокий риск · +35% к банку!",
        "bonus_mult": 1.35,
    },
]


def _eval_route_for_car(route: dict, car: dict, stage: int) -> dict:
    rid = route["id"]
    body = car.get("body_type", "Sedan")
    docs = car.get("docs_tier") or "CLEAN"
    mileage = car.get("mileage_tier") or "MEDIUM"
    year = int(car.get("year") or 2019)
    rarity = car.get("rarity", "Common")

    # Heat increases slightly with each stage (stage 1 -> 0, stage 5 -> -12)
    heat_penalty = (stage - 1) * 3
    chance = 58 - heat_penalty
    tag = "Обычный маршрут"

    if rid == "highway":
        if body in ("Coupe", "Track / Race", "Roadster"):
            chance += 28
            tag = f"{body} летит по прямой ✓"
        elif body in ("Sedan", "Wagon / Liftback"):
            chance += 12
            tag = "Неплохой темп"
        else:
            chance -= 4
            tag = "Тяжеловат для трассы"
        if rarity in ("Legendary", "Mythic", "Secret"):
            chance += 5

    elif rid == "offroad":
        if body in ("SUV", "Pickup"):
            chance += 30
            tag = f"{body} пройдёт везде ✓"
        elif body == "Wagon / Liftback":
            chance += 12
            tag = "Клиренс выручает"
        elif body in ("Track / Race", "Roadster"):
            chance -= 12
            tag = "Низкая подвеска — риск!"
        else:
            chance += 2
            tag = "Едем осторожно"

    elif rid == "dps_post":
        if docs == "IDEAL":
            chance += 34
            tag = "Идеальный ПТС — проедешь чисто ✓"
        elif docs == "CLEAN":
            chance += 22
            tag = "Чистые документы ✓"
        elif docs == "DUPLICATE":
            chance -= 8
            tag = "Дубликат ПТС — могут придраться"
        else:
            chance -= 18
            tag = "Такси в истории — высокий риск!"

    elif rid == "alleys":
        if body in ("Hatchback", "Roadster", "Coupe"):
            chance += 26
            tag = "Манёвренный кузов ✓"
        elif body == "Sedan":
            chance += 16
            tag = "Хорошо вписывается"
        elif body in ("SUV", "Pickup"):
            chance -= 10
            tag = "Слишком широкая для дворов"
        else:
            chance += 6
            tag = "Протиснемся"

    elif rid == "ring_road":
        if mileage in ("ZERO", "LOW"):
            chance += 22
            tag = "Свежий мотор без износа ✓"
        elif mileage == "MEDIUM":
            chance += 10
            tag = "Двигатель держит темп"
        else:
            chance -= 10
            tag = "Большой пробег — риск перегрева"
        if year >= 2022:
            chance += 8

    elif rid == "mall_parking":
        if body in ("Sedan", "Hatchback", "Wagon / Liftback"):
            chance += 18
            tag = "Легко затеряться в потоке ✓"
        elif body in ("Track / Race", "Roadster"):
            chance -= 8
            tag = "Слишком заметная тачка"
        else:
            chance += 8
            tag = "Средняя заметность"
        if docs in ("IDEAL", "CLEAN"):
            chance += 10

    elif rid == "port_shortcut":
        chance -= 10
        if body in ("Track / Race", "SUV", "Pickup") or mileage in ("ZERO", "LOW"):
            chance += 18
            tag = "Рискованно, но +35% к банку!"
        else:
            tag = "Очень рискованный срез (+35%)"

    chance = max(25, min(94, int(chance)))
    return {
        "id": rid,
        "title": route["title"],
        "hint": route["hint"],
        "chance": chance,
        "tag": tag,
        "bonus_mult": route["bonus_mult"],
    }


def _generate_fork(car: dict, stage: int, prev_ids: list[str] | None = None) -> list[dict]:
    prev_set = set(prev_ids or [])
    fresh = [r for r in CHASE_ROUTE_POOL if r["id"] not in prev_set]
    if len(fresh) >= 3:
        picked = random.sample(fresh, 3)
    else:
        picked = random.sample(CHASE_ROUTE_POOL, 3)
    return [_eval_route_for_car(r, car, stage) for r in picked]


@router.post("/chase/start")
async def chase_start(
    req: ChaseStartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    db_user = (
        await db.execute(select(User).where(User.id == user.id).with_for_update())
    ).scalar_one()
    if db_user.energy < CHASE_ENERGY_COST:
        raise HTTPException(400, f"Недостаточно энергии (нужно {CHASE_ENERGY_COST} ⚡)")

    car_info = {
        "label": "Учебный корч",
        "rarity": CarRarity.Common.value,
        "body_type": "Sedan",
        "year": 2017,
        "mileage_tier": "HIGH",
        "docs_tier": "DUPLICATE",
        "image_slug": "",
        "cv": 5_000,
    }
    car_rarity = CarRarity.Common

    if req.car_id:
        row = (
            await db.execute(
                select(UserCar, CarModel)
                .join(CarModel, UserCar.model_id == CarModel.id)
                .where(UserCar.id == req.car_id, UserCar.owner_id == user.id)
            )
        ).first()
        if not row:
            raise HTTPException(404, "Машина не найдена в гараже")
        uc, cm = row
        car_rarity = cm.rarity
        body_val = cm.body_type.value if hasattr(cm.body_type, "value") else str(cm.body_type)
        car_info = {
            "label": f"{cm.brand} {cm.model}",
            "rarity": cm.rarity.value,
            "body_type": body_val,
            "year": uc.year or getattr(cm, "year_max", 2020) or 2020,
            "mileage_tier": uc.mileage_tier or "MEDIUM",
            "docs_tier": uc.docs_tier or "CLEAN",
            "image_slug": cm.image_slug,
            "cv": int(uc.final_cv or cm.cv),
        }

    db_user.energy -= CHASE_ENERGY_COST
    base_reward = RARITY_CHASE_BASE.get(car_rarity, 1_800)
    routes = _generate_fork(car_info, stage=1)
    sid = str(uuid4())

    session = ArcadeSession(
        id=sid,
        user_id=user.id,
        game_type="CHASE",
        status="ACTIVE",
        payload={
            "car": car_info,
            "base_reward": base_reward,
            "stage": 1,
            "bank": 0,
            "bonus_factor": 1.0,
            "routes": routes,
        },
    )
    db.add(session)
    await db.commit()

    return {
        "session_id": sid,
        "energy_left": db_user.energy,
        "car": car_info,
        "stage": 1,
        "max_stages": CHASE_MAX_STAGES,
        "bank": 0,
        "can_claim": False,
        "routes": routes,
    }


@router.post("/chase/{session_id}/choose")
async def chase_choose(
    session_id: str,
    req: ChaseChooseRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(ArcadeSession)
            .where(
                ArcadeSession.id == session_id,
                ArcadeSession.user_id == user.id,
                ArcadeSession.game_type == "CHASE",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()

    if not session or session.status != "ACTIVE":
        raise HTTPException(400, "Погоня уже завершена")

    routes: list[dict] = list(session.payload.get("routes", []))
    chosen = next((r for r in routes if r["id"] == req.route_id), None)
    if not chosen:
        raise HTTPException(400, "Неизвестный маршрут")

    stage = int(session.payload.get("stage", 1))
    car_info = session.payload["car"]
    base_reward = int(session.payload.get("base_reward", 1_800))
    bonus_factor = float(session.payload.get("bonus_factor", 1.0))

    roll = random.randint(1, 100)
    escaped_step = roll <= int(chosen["chance"])

    if not escaped_step:
        session.status = "CAUGHT"
        season = await get_active_season(db)
        uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
        uss.season_xp += 25
        await db.commit()
        return {
            "escaped": False,
            "finished": True,
            "route_title": chosen["title"],
            "stage_cleared": stage - 1,
            "bank": 0,
            "xp_gained": 25,
            "can_claim": False,
            "next_routes": [],
        }

    # Escaped this fork!
    bonus_factor = round(bonus_factor * float(chosen.get("bonus_mult", 1.0)), 3)
    stage_mult = CHASE_STAGE_MULTS.get(stage, 7.0)
    new_bank = int(round((base_reward * stage_mult * bonus_factor) / 50.0) * 50)

    # Final stage (5/5) -> automatic full escape & payout!
    if stage >= CHASE_MAX_STAGES:
        season = await get_active_season(db)
        uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
        uss.balance += new_bank
        uss.season_xp += 150
        session.status = "ESCAPED"
        db.add(
            CurrencyLedger(
                user_id=user.id,
                season_id=season.id,
                delta=new_bank,
                balance_after=uss.balance,
                reason="GAME_CHASE_WIN",
                ref_id=session.id,
            )
        )
        await increment_quest(db, user.id, season.id, "daily_activity", 1)
        await increment_quest(db, user.id, season.id, "weekly_activity", 1)
        await db.commit()
        return {
            "escaped": True,
            "finished": True,
            "full_escape": True,
            "route_title": chosen["title"],
            "stage_cleared": stage,
            "bank": new_bank,
            "xp_gained": 150,
            "can_claim": False,
            "next_routes": [],
            "new_balance": uss.balance,
        }

    next_stage = stage + 1
    next_routes = _generate_fork(car_info, stage=next_stage, prev_ids=[r["id"] for r in routes])
    session.payload = {
        "car": car_info,
        "base_reward": base_reward,
        "stage": next_stage,
        "bank": new_bank,
        "bonus_factor": bonus_factor,
        "routes": next_routes,
    }
    await db.commit()

    return {
        "escaped": True,
        "finished": False,
        "full_escape": False,
        "route_title": chosen["title"],
        "stage_cleared": stage,
        "next_stage": next_stage,
        "bank": new_bank,
        "can_claim": True,
        "next_routes": next_routes,
    }


@router.post("/chase/{session_id}/claim")
async def chase_claim(
    session_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(ArcadeSession)
            .where(
                ArcadeSession.id == session_id,
                ArcadeSession.user_id == user.id,
                ArcadeSession.game_type == "CHASE",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()

    if not session or session.status != "ACTIVE":
        raise HTTPException(400, "Погоня уже завершена")

    bank = int(session.payload.get("bank", 0))
    if bank <= 0:
        raise HTTPException(400, "Пройдите хотя бы 1 развилку, чтобы забрать куш")

    xp_gain = 80
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    uss.balance += bank
    uss.season_xp += xp_gain
    session.status = "CLAIMED"

    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=bank,
            balance_after=uss.balance,
            reason="GAME_CHASE_CLAIM",
            ref_id=session.id,
        )
    )
    await increment_quest(db, user.id, season.id, "daily_activity", 1)
    await increment_quest(db, user.id, season.id, "weekly_activity", 1)
    await db.commit()

    return {
        "cash_reward": bank,
        "xp_gained": xp_gain,
        "new_balance": uss.balance,
    }


# ==================== 4. REACTION TEST RECORDS ====================


class ReactionRecord(Base):
    __tablename__ = "reaction_records"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    best_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ReactionRecordRequest(BaseModel):
    ms: int = Field(..., ge=50, le=5000)


@router.post("/reaction/record")
async def save_reaction_record(
    req: ReactionRecordRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(
            select(ReactionRecord)
            .where(ReactionRecord.user_id == user.id)
            .with_for_update()
        )
    ).scalar_one_or_none()

    is_new = False
    if rec is None:
        rec = ReactionRecord(user_id=user.id, best_ms=req.ms)
        db.add(rec)
        is_new = True
    elif req.ms < rec.best_ms:
        rec.best_ms = req.ms
        rec.updated_at = datetime.now(timezone.utc)
        is_new = True

    await db.commit()
    return {"best_ms": rec.best_ms, "is_new_record": is_new}


@router.get("/reaction/friends")
async def get_reaction_friends_records(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    friend_ids: set[int] = {user.id}

    # Accepted friendships
    f_rows = (
        await db.execute(
            select(Friendship.user_a, Friendship.user_b).where(
                Friendship.status == "ACCEPTED",
                or_(Friendship.user_a == user.id, Friendship.user_b == user.id),
            )
        )
    ).all()
    for ua, ub in f_rows:
        friend_ids.add(int(ua))
        friend_ids.add(int(ub))

    # Invited / inviter referrals
    r_rows = (
        await db.execute(
            select(Referral.referrer_id, Referral.referred_id).where(
                or_(Referral.referrer_id == user.id, Referral.referred_id == user.id)
            )
        )
    ).all()
    for r1, r2 in r_rows:
        friend_ids.add(int(r1))
        friend_ids.add(int(r2))

    rows = (
        await db.execute(
            select(ReactionRecord, User)
            .join(User, User.id == ReactionRecord.user_id)
            .where(ReactionRecord.user_id.in_(list(friend_ids)))
            .order_by(ReactionRecord.best_ms.asc(), ReactionRecord.updated_at.asc())
            .limit(50)
        )
    ).all()

    my_best_ms = None
    leaderboard = []
    for idx, (rec, u) in enumerate(rows, start=1):
        if u.id == user.id:
            my_best_ms = rec.best_ms
        leaderboard.append(
            {
                "rank": idx,
                "user_id": u.id,
                "display_name": u.display_name,
                "avatar_url": u.avatar_url,
                "best_ms": rec.best_ms,
                "is_self": u.id == user.id,
            }
        )

    return {
        "my_best_ms": my_best_ms,
        "friends_count": max(0, len(friend_ids) - 1),
        "leaderboard": leaderboard,
    }
