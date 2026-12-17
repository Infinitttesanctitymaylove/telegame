from datetime import datetime, timedelta, timezone
import random

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import (
    BigInteger,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
    select,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from auth import get_current_user
from database import Base, get_db
from game_logic import (
    compute_energy,
    current_daily_key,
    current_weekly_key,
    pick_random_car,
    roll_drop_rarity,
)
from models import (
    CarHistory,
    CarModel,
    CarRarity,
    CurrencyLedger,
    User,
    UserCar,
    UserQuestProgress,
    WheelSpin,
)
from routers.games import ArcadeSession
from services import (
    flush_passive,
    get_active_season,
    get_or_create_season_state,
    increment_quest,
    to_model_out,
)

router = APIRouter(prefix="/api/v1", tags=["onboarding"])


# ==================== DB MODELS ====================


class WeeklyCheckinClaim(Base):
    __tablename__ = "weekly_checkin_claims"
    __table_args__ = (
        UniqueConstraint("user_id", "week_key", "day_number", name="uq_weekly_checkin_week_day"),
        UniqueConstraint("user_id", "day_key", name="uq_weekly_checkin_date"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    week_key: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    day_key: Mapped[str] = mapped_column(String(16), nullable=False)
    day_number: Mapped[int] = mapped_column(Integer, nullable=False)
    claimed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class NewbieStepClaim(Base):
    __tablename__ = "newbie_step_claims"
    __table_args__ = (
        UniqueConstraint("user_id", "step_code", name="uq_newbie_step_user"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    step_code: Mapped[str] = mapped_column(String(32), nullable=False)
    claimed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class NewbieEvent(Base):
    __tablename__ = "newbie_events"
    __table_args__ = (
        UniqueConstraint("user_id", "event_code", name="uq_newbie_event_user"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    event_code: Mapped[str] = mapped_column(String(32), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


# ==================== CONFIG (NO XP REWARDS) ====================

WEEKLY_CALENDAR_REWARDS: list[dict] = [
    {"day": 1, "cash": 3_000, "energy": 20, "container_rarity": None},
    {"day": 2, "cash": 5_000, "energy": 25, "container_rarity": None},
    {"day": 3, "cash": 0, "energy": 30, "container_rarity": CarRarity.Uncommon},
    {"day": 4, "cash": 10_000, "energy": 35, "container_rarity": None},
    {"day": 5, "cash": 0, "energy": 40, "container_rarity": CarRarity.Rare},
    {"day": 6, "cash": 20_000, "energy": 50, "container_rarity": None},
    {"day": 7, "cash": 0, "energy": 100, "container_rarity": CarRarity.Legendary},
]

NEWBIE_STEPS: list[dict] = [
    {
        "code": "open_container",
        "title": "Открой свой первый контейнер",
        "description": "Купи любой кейс за деньги или энергию на Главной",
        "action_label": "К кейсам",
        "cash": 0,
        "energy": 30,
        "container_rarity": None,
        "reward_label": "+30 ⚡",
    },
    {
        "code": "visit_garage",
        "title": "Загляни в «Гараж»",
        "description": "Посмотри свои авто, пассивный доход, Крафт и Васю",
        "action_label": "В гараж",
        "cash": 5_000,
        "energy": 0,
        "container_rarity": None,
        "reward_label": "+$5 000",
    },
    {
        "code": "play_game",
        "title": "Сыграй в мини-игру",
        "description": "Выкати машину в «Дрэг-шифт» или «Ночную погоню»",
        "action_label": "В игры",
        "cash": 0,
        "energy": 35,
        "container_rarity": None,
        "reward_label": "+35 ⚡",
    },
    {
        "code": "spin_wheel",
        "title": "Закрути Колесо наград",
        "description": "Забери ежедневный бесплатный приз на Главной",
        "action_label": "Крутить",
        "cash": 7_500,
        "energy": 0,
        "container_rarity": None,
        "reward_label": "+$7 500",
    },
    {
        "code": "claim_quest",
        "title": "Забери награду в «Заданиях»",
        "description": "Открой вкладку «Задания» и забери первый выполненный квест",
        "action_label": "К заданиям",
        "cash": 10_000,
        "energy": 0,
        "container_rarity": None,
        "reward_label": "+$10 000",
    },
]

NEWBIE_FINAL_REWARD = {
    "code": "final_bonus",
    "cash": 0,
    "energy": 50,
    "container_rarity": CarRarity.Rare,
    "reward_label": "Rare-кейс + 50 ⚡",
}


class OnboardingEventRequest(BaseModel):
    event: str = Field(..., min_length=2, max_length=32)


def _next_monday_utc(now: datetime) -> datetime:
    days_ahead = 7 - now.weekday()
    if days_ahead <= 0:
        days_ahead = 7
    nxt = (now + timedelta(days=days_ahead)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return nxt


async def _grant_case_drop(
    db: AsyncSession,
    user: User,
    uss,
    season_id: int,
    rarity: CarRarity,
    source: str,
) -> dict:
    drop_rarity = roll_drop_rarity(rarity)
    pool = (
        await db.execute(select(CarModel).where(CarModel.rarity == drop_rarity))
    ).scalars().all()
    if not pool:
        pool = (
            await db.execute(select(CarModel).where(CarModel.rarity == rarity))
        ).scalars().all()
    model = pick_random_car(pool)
    now = datetime.now(timezone.utc)
    flush_passive(uss, now)
    uss.total_cv += model.cv

    y_min = getattr(model, "year_min", 2018) or 2018
    y_max = getattr(model, "year_max", 2026) or 2026
    car_year = random.randint(min(y_min, y_max), max(y_min, y_max))

    car = UserCar(
        owner_id=user.id,
        season_id=season_id,
        model_id=model.id,
        acquired_via=source,
        year=car_year,
        mileage_km=0,
        mileage_tier="ZERO",
        docs_tier="IDEAL",
        final_cv=model.cv,
    )
    db.add(car)
    await db.flush()
    db.add(CarHistory(user_car_id=car.id, to_user_id=user.id, event_type="DROP"))
    await increment_quest(db, user.id, season_id, "daily_new_car", 1)
    await increment_quest(db, user.id, season_id, "weekly_new_car", 1)
    return to_model_out(model).model_dump()


# ==================== 1. WEEKLY LOGIN CALENDAR ====================


async def _build_calendar_status(db: AsyncSession, user_id: int, now: datetime) -> dict:
    wkey = current_weekly_key(now)
    dkey = current_daily_key(now)

    rows = (
        await db.execute(
            select(WeeklyCheckinClaim)
            .where(
                WeeklyCheckinClaim.user_id == user_id,
                WeeklyCheckinClaim.week_key == wkey,
            )
            .order_by(WeeklyCheckinClaim.day_number.asc())
        )
    ).scalars().all()

    claimed_numbers = {r.day_number for r in rows}
    claimed_today = any(r.day_key == dkey for r in rows)
    claimed_count = len(claimed_numbers)
    next_day = claimed_count + 1 if claimed_count < 7 else 7
    can_claim_today = (not claimed_today) and (claimed_count < 7)

    days = []
    for item in WEEKLY_CALENDAR_REWARDS:
        d = item["day"]
        rar = item["container_rarity"]
        days.append(
            {
                "day": d,
                "cash": item["cash"],
                "energy": item["energy"],
                "container_rarity": rar.value if rar else None,
                "claimed": d in claimed_numbers,
                "is_today": can_claim_today and d == next_day,
            }
        )

    return {
        "week_key": wkey,
        "next_reset_at": _next_monday_utc(now).isoformat(),
        "claimed_days": claimed_count,
        "can_claim_today": can_claim_today,
        "today_day_number": next_day if can_claim_today else None,
        "days": days,
    }


@router.get("/calendar/weekly")
async def get_weekly_calendar(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    return await _build_calendar_status(db, user.id, now)


@router.post("/calendar/weekly/claim")
async def claim_weekly_calendar(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    wkey = current_weekly_key(now)
    dkey = current_daily_key(now)

    db_user = (
        await db.execute(select(User).where(User.id == user.id).with_for_update())
    ).scalar_one()

    rows = (
        await db.execute(
            select(WeeklyCheckinClaim).where(
                WeeklyCheckinClaim.user_id == db_user.id,
                WeeklyCheckinClaim.week_key == wkey,
            )
        )
    ).scalars().all()

    if any(r.day_key == dkey for r in rows):
        raise HTTPException(400, "Сегодняшняя награда календаря уже получена")
    if len(rows) >= 7:
        raise HTTPException(400, "Все 7 дней на этой неделе уже забраны")

    day_number = len(rows) + 1
    reward = next((r for r in WEEKLY_CALENDAR_REWARDS if r["day"] == day_number), None)
    if not reward:
        raise HTTPException(400, "Награда дня не найдена")

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, db_user.id, season.id, lock=True)

    cash = int(reward["cash"])
    energy_bonus = int(reward["energy"])
    container_rarity: CarRarity | None = reward["container_rarity"]
    dropped_car = None

    if cash > 0:
        uss.balance += cash
        uss.season_earned += cash
        db_user.total_earned += cash
        db.add(
            CurrencyLedger(
                user_id=db_user.id,
                season_id=season.id,
                delta=cash,
                balance_after=uss.balance,
                reason="WEEKLY_CALENDAR",
                ref_id=f"{wkey}:D{day_number}",
            )
        )
        await increment_quest(db, db_user.id, season.id, "weekly_capital", cash)

    if energy_bonus > 0:
        cur_e, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = cur_e + energy_bonus
        db_user.energy_updated_at = now

    if container_rarity is not None:
        dropped_car = await _grant_case_drop(
            db, db_user, uss, season.id, container_rarity, "WEEKLY_CALENDAR"
        )

    db.add(
        WeeklyCheckinClaim(
            user_id=db_user.id,
            week_key=wkey,
            day_key=dkey,
            day_number=day_number,
        )
    )
    await db.commit()

    status = await _build_calendar_status(db, db_user.id, now)
    return {
        "day": day_number,
        "cash": cash,
        "energy": energy_bonus,
        "container_rarity": container_rarity.value if container_rarity else None,
        "dropped_car": dropped_car,
        "new_balance": uss.balance,
        "new_energy": db_user.energy,
        "calendar": status,
    }


# ==================== 2. NEWBIE ONBOARDING PATH ====================


async def _evaluate_newbie_completion(db: AsyncSession, user_id: int) -> dict[str, bool]:
    has_car = (
        await db.execute(
            select(UserCar.id).where(UserCar.owner_id == user_id).limit(1)
        )
    ).scalar_one_or_none() is not None

    events = set(
        (
            await db.execute(
                select(NewbieEvent.event_code).where(NewbieEvent.user_id == user_id)
            )
        ).scalars().all()
    )

    has_game = (
        await db.execute(
            select(ArcadeSession.id)
            .where(
                ArcadeSession.user_id == user_id,
                ArcadeSession.game_type.in_(["DRAG", "CHASE"]),
            )
            .limit(1)
        )
    ).scalar_one_or_none() is not None

    has_wheel = (
        await db.execute(
            select(WheelSpin.id).where(WheelSpin.user_id == user_id).limit(1)
        )
    ).scalar_one_or_none() is not None

    has_quest_claim = (
        await db.execute(
            select(UserQuestProgress.id)
            .where(
                UserQuestProgress.user_id == user_id,
                UserQuestProgress.claimed.is_(True),
            )
            .limit(1)
        )
    ).scalar_one_or_none() is not None

    return {
        "open_container": has_car,
        "visit_garage": "visit_garage" in events,
        "play_game": has_game,
        "spin_wheel": has_wheel,
        "claim_quest": has_quest_claim,
    }


@router.get("/onboarding/status")
async def get_onboarding_status(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    claimed_codes = set(
        (
            await db.execute(
                select(NewbieStepClaim.step_code).where(
                    NewbieStepClaim.user_id == user.id
                )
            )
        ).scalars().all()
    )

    if "final_bonus" in claimed_codes:
        return {
            "completed_all": True,
            "completed_count": len(NEWBIE_STEPS),
            "total_steps": len(NEWBIE_STEPS),
            "final_claimed": True,
            "can_claim_final": False,
            "final_reward_label": NEWBIE_FINAL_REWARD["reward_label"],
            "claimable_count": 0,
            "steps": [],
        }

    done_map = await _evaluate_newbie_completion(db, user.id)
    steps_out = []
    completed_count = 0
    claimable_count = 0

    for step in NEWBIE_STEPS:
        code = step["code"]
        claimed = code in claimed_codes
        completed = claimed or bool(done_map.get(code, False))
        if completed:
            completed_count += 1
        can_claim = completed and not claimed
        if can_claim:
            claimable_count += 1
        steps_out.append(
            {
                "code": code,
                "title": step["title"],
                "description": step["description"],
                "action_label": step["action_label"],
                "reward_label": step["reward_label"],
                "completed": completed,
                "claimed": claimed,
                "can_claim": can_claim,
            }
        )

    all_steps_done = all(s["completed"] for s in steps_out)
    can_claim_final = all_steps_done and ("final_bonus" not in claimed_codes)
    if can_claim_final:
        claimable_count += 1

    return {
        "completed_all": False,
        "completed_count": completed_count,
        "total_steps": len(NEWBIE_STEPS),
        "final_claimed": False,
        "can_claim_final": can_claim_final,
        "final_reward_label": NEWBIE_FINAL_REWARD["reward_label"],
        "claimable_count": claimable_count,
        "steps": steps_out,
    }


@router.post("/onboarding/event")
async def record_onboarding_event(
    req: OnboardingEventRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    code = req.event.strip()
    if code not in ("visit_garage",):
        return {"recorded": False}

    exists = (
        await db.execute(
            select(NewbieEvent.id).where(
                NewbieEvent.user_id == user.id,
                NewbieEvent.event_code == code,
            )
        )
    ).scalar_one_or_none()
    if exists is None:
        db.add(NewbieEvent(user_id=user.id, event_code=code))
        await db.commit()
        return {"recorded": True}
    return {"recorded": False}


@router.post("/onboarding/{step_code}/claim")
async def claim_onboarding_step(
    step_code: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    db_user = (
        await db.execute(select(User).where(User.id == user.id).with_for_update())
    ).scalar_one()

    already = (
        await db.execute(
            select(NewbieStepClaim.id).where(
                NewbieStepClaim.user_id == db_user.id,
                NewbieStepClaim.step_code == step_code,
            )
        )
    ).scalar_one_or_none()
    if already is not None:
        raise HTTPException(400, "Награда за этот шаг уже получена")

    done_map = await _evaluate_newbie_completion(db, db_user.id)

    if step_code == "final_bonus":
        claimed_codes = set(
            (
                await db.execute(
                    select(NewbieStepClaim.step_code).where(
                        NewbieStepClaim.user_id == db_user.id
                    )
                )
            ).scalars().all()
        )
        if not all(
            (s["code"] in claimed_codes or done_map.get(s["code"], False))
            for s in NEWBIE_STEPS
        ):
            raise HTTPException(400, "Сначала выполни все 5 шагов новичка")
        reward_cfg = NEWBIE_FINAL_REWARD
    else:
        reward_cfg = next((s for s in NEWBIE_STEPS if s["code"] == step_code), None)
        if not reward_cfg:
            raise HTTPException(404, "Шаг не найден")
        if not done_map.get(step_code, False):
            raise HTTPException(400, "Шаг ещё не выполнен")

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, db_user.id, season.id, lock=True)

    cash = int(reward_cfg["cash"])
    energy_bonus = int(reward_cfg["energy"])
    container_rarity: CarRarity | None = reward_cfg["container_rarity"]
    dropped_car = None

    if cash > 0:
        uss.balance += cash
        uss.season_earned += cash
        db_user.total_earned += cash
        db.add(
            CurrencyLedger(
                user_id=db_user.id,
                season_id=season.id,
                delta=cash,
                balance_after=uss.balance,
                reason="NEWBIE_PATH",
                ref_id=step_code,
            )
        )

    if energy_bonus > 0:
        cur_e, _ = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = cur_e + energy_bonus
        db_user.energy_updated_at = now

    if container_rarity is not None:
        dropped_car = await _grant_case_drop(
            db, db_user, uss, season.id, container_rarity, "NEWBIE_PATH"
        )

    db.add(NewbieStepClaim(user_id=db_user.id, step_code=step_code))
    await db.commit()

    return {
        "step_code": step_code,
        "cash": cash,
        "energy": energy_bonus,
        "container_rarity": container_rarity.value if container_rarity else None,
        "dropped_car": dropped_car,
        "new_balance": uss.balance,
        "new_energy": db_user.energy,
    }
