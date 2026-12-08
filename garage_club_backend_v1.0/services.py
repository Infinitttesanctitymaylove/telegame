from datetime import datetime, timezone
from decimal import Decimal
from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from game_logic import (
    DAILY_QUESTS, PROFILE_XP_BY_RARITY, WEEKLY_QUESTS, car_effective_cv,
    compute_passive_income, compute_profile_level, current_daily_key,
    current_weekly_key, npc_sell_price
)
from models import (
    CarModel, CarRarity, Notification, Season, User, UserBlock,
    UserCar, UserQuestProgress, UserSeasonState
)
from schemas import CarModelOut, UserCarOut


async def get_active_season(db: AsyncSession) -> Season:
    season = (await db.execute(select(Season).where(Season.is_active.is_(True)))).scalar_one_or_none()
    if not season:
        raise HTTPException(503, "NO_ACTIVE_SEASON")
    return season


async def get_or_create_season_state(
    db: AsyncSession, user_id: int, season_id: int, lock: bool = False
) -> UserSeasonState:
    stmt = select(UserSeasonState).where(
        UserSeasonState.user_id == user_id,
        UserSeasonState.season_id == season_id,
    )
    if lock:
        stmt = stmt.with_for_update()
    uss = (await db.execute(stmt)).scalar_one_or_none()
    if not uss:
        uss = UserSeasonState(user_id=user_id, season_id=season_id, balance=2000)
        db.add(uss)
        await db.flush()
    return uss


def flush_passive(uss: UserSeasonState, now: datetime) -> None:
    uss.accrued_passive_income = compute_passive_income(
        uss.total_cv, uss.accrued_passive_income, uss.passive_updated_at, now
    )
    uss.passive_updated_at = now


def add_profile_xp(user: User, container_rarity: CarRarity) -> int:
    gained = PROFILE_XP_BY_RARITY.get(container_rarity, 0)
    if gained <= 0:
        return 0
    user.profile_xp = (user.profile_xp or 0) + gained
    lvl, _, _ = compute_profile_level(user.profile_xp)
    user.profile_level = lvl
    return gained


def to_model_out(m: CarModel, cv_override: int | None = None) -> CarModelOut:
    eff_cv = cv_override if cv_override is not None else m.cv
    return CarModelOut(
        id=m.id,
        code=m.code,
        brand=m.brand,
        model=m.model,
        body_type=m.body_type,
        rarity=m.rarity,
        cv=eff_cv,
        npc_sell_price=npc_sell_price(eff_cv),
        image_slug=m.image_slug,
        year_min=getattr(m, "year_min", 2015),
        year_max=getattr(m, "year_max", 2026),
    )


def to_car_out(car: UserCar) -> UserCarOut:
    eff_cv = car_effective_cv(car)
    base_cv = car.model.cv or 1
    mult = round(eff_cv / base_cv, 2)
    return UserCarOut(
        id=car.id,
        model=to_model_out(car.model),
        acquired_via=car.acquired_via,
        is_showcased=car.is_showcased,
        lock_type=car.lock_type,
        acquired_at=car.acquired_at,
        year=car.year,
        mileage_km=car.mileage_km,
        mileage_tier=car.mileage_tier,
        docs_tier=car.docs_tier,
        final_cv=eff_cv,
        npc_sell_price=npc_sell_price(eff_cv),
        cv_multiplier=mult,
    )


async def is_blocked_between(db: AsyncSession, user_a: int, user_b: int) -> bool:
    row = (
        await db.execute(
            select(UserBlock).where(
                or_(
                    and_(UserBlock.blocker_id == user_a, UserBlock.blocked_id == user_b),
                    and_(UserBlock.blocker_id == user_b, UserBlock.blocked_id == user_a),
                )
            )
        )
    ).scalar_one_or_none()
    return row is not None


async def add_notification(db: AsyncSession, user_id: int, ntype: str, payload: dict) -> None:
    db.add(Notification(user_id=user_id, type=ntype, payload=payload))


async def increment_quest(
    db: AsyncSession, user_id: int, season_id: int, quest_code: str, amount: int = 1
) -> None:
    now = datetime.now(timezone.utc)
    if quest_code in DAILY_QUESTS:
        target = DAILY_QUESTS[quest_code]["target"]
        period_key = current_daily_key(now)
    elif quest_code in WEEKLY_QUESTS:
        target = WEEKLY_QUESTS[quest_code]["target"]
        period_key = current_weekly_key(now)
    else:
        return

    stmt = pg_insert(UserQuestProgress).values(
        user_id=user_id,
        season_id=season_id,
        quest_code=quest_code,
        period_key=period_key,
        progress=min(target, amount),
        target=target,
        claimed=False,
    ).on_conflict_do_update(
        index_elements=["user_id", "season_id", "quest_code", "period_key"],
        set_={"progress": UserQuestProgress.progress + amount},
    )
    await db.execute(stmt)


async def set_achievement_progress(
    db: AsyncSession,
    user_id: int,
    code: str,
    value: int,
    season_id: int = 0,
    mode: str = "max",
) -> None:
    from models import Achievement, UserAchievement

    ach = (await db.execute(select(Achievement).where(Achievement.code == code))).scalar_one_or_none()
    if not ach:
        return
    sid = season_id if ach.is_seasonal else 0
    rec = (
        await db.execute(
            select(UserAchievement).where(
                UserAchievement.user_id == user_id,
                UserAchievement.achievement_code == code,
                UserAchievement.season_id == sid,
            )
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if not rec:
        prog = min(ach.target_value, max(0, value))
        rec = UserAchievement(
            user_id=user_id,
            achievement_code=code,
            season_id=sid,
            progress=prog,
            unlocked_at=now if prog >= ach.target_value else None,
        )
        db.add(rec)
    else:
        if mode == "inc":
            new_prog = rec.progress + value
        else:
            new_prog = max(rec.progress, value)
        rec.progress = min(ach.target_value, new_prog)
        if rec.progress >= ach.target_value and rec.unlocked_at is None:
            rec.unlocked_at = now


async def sync_user_achievements(db: AsyncSession, user: User, season_id: int) -> None:
    from sqlalchemy import func, or_
    from models import (
        CurrencyLedger, Friendship, GarageLike,
        MinigameSession, UserCar
    )

    uss = await get_or_create_season_state(db, user.id, season_id)

    unique_models = (
        await db.execute(
            select(func.count(func.distinct(UserCar.model_id))).where(UserCar.owner_id == user.id)
        )
    ).scalar_one()
    for code in ("col_10", "col_50", "col_150", "col_all"):
        await set_achievement_progress(db, user.id, code, unique_models)

    has_leg = (
        await db.execute(
            select(func.count(UserCar.id))
            .join(CarModel, UserCar.model_id == CarModel.id)
            .where(UserCar.owner_id == user.id, CarModel.rarity == CarRarity.Legendary)
        )
    ).scalar_one()
    if has_leg > 0:
        await set_achievement_progress(db, user.id, "col_legendary", 1)

    has_sec = (
        await db.execute(
            select(func.count(UserCar.id))
            .join(CarModel, UserCar.model_id == CarModel.id)
            .where(UserCar.owner_id == user.id, CarModel.rarity == CarRarity.Secret)
        )
    ).scalar_one()
    if has_sec > 0:
        await set_achievement_progress(db, user.id, "col_secret", 1)

    for code in ("open_10", "open_100", "open_500"):
        await set_achievement_progress(db, user.id, code, user.total_containers)

    for code in ("trade_1", "trade_25", "trade_100"):
        await set_achievement_progress(db, user.id, code, user.total_trades)

    showcase_cnt = (
        await db.execute(
            select(func.count(UserCar.id)).where(
                UserCar.owner_id == user.id,
                UserCar.season_id == season_id,
                UserCar.is_archived.is_(False),
                UserCar.is_showcased.is_(True),
            )
        )
    ).scalar_one()
    await set_achievement_progress(db, user.id, "soc_showcase", showcase_cnt)

    friends_cnt = (
        await db.execute(
            select(func.count()).select_from(Friendship).where(
                Friendship.status == "ACCEPTED",
                or_(Friendship.user_a == user.id, Friendship.user_b == user.id),
            )
        )
    ).scalar_one()
    await set_achievement_progress(db, user.id, "soc_friends_5", friends_cnt)

    await set_achievement_progress(db, user.id, "soc_visits_50", uss.season_garages_visited)
    likes_total = (
        await db.execute(select(func.count()).select_from(GarageLike).where(GarageLike.target_id == user.id))
    ).scalar_one()
    for code in ("soc_likes_50", "soc_likes_250"):
        await set_achievement_progress(db, user.id, code, likes_total)

    mg_wins = (
        await db.execute(
            select(func.count(MinigameSession.id)).where(
                MinigameSession.user_id == user.id,
                MinigameSession.status.in_(["CLAIMED", "WON_11"]),
            )
        )
    ).scalar_one()
    for code in ("act_win_10", "act_win_100"):
        await set_achievement_progress(db, user.id, code, mg_wins)

    max_streak = (
        await db.execute(
            select(func.coalesce(func.max(MinigameSession.correct_answers), 0)).where(
                MinigameSession.user_id == user.id
            )
        )
    ).scalar_one()
    await set_achievement_progress(db, user.id, "act_streak_11", max_streak)

    passive_total = (
        await db.execute(
            select(func.coalesce(func.sum(CurrencyLedger.delta), 0)).where(
                CurrencyLedger.user_id == user.id,
                CurrencyLedger.reason == "PASSIVE_CLAIM",
            )
        )
    ).scalar_one()
    await set_achievement_progress(db, user.id, "act_passive_100k", int(passive_total))

    await set_achievement_progress(db, user.id, "sea_pass_30", uss.season_xp // 1000, season_id=season_id)
    await set_achievement_progress(db, user.id, "sea_cv_1m", uss.total_cv, season_id=season_id)
