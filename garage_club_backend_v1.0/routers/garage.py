from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from auth import get_current_user
from database import get_db
from game_logic import (
    CONTAINER_PRICES, ENERGY_MAX, PASSIVE_HOURLY_RATE, PASSIVE_MAX_HOURS,
    SHOWCASE_LIMIT, compute_energy, compute_passive_income, npc_sell_price,
    pick_random_car, roll_drop_rarity
)
from models import (
    BodyType, CarHistory, CarLockType, CarModel, CarRarity, ChatMessage,
    CurrencyLedger, Notification, Season, User, UserCar, UserSeasonState
)
from schemas import (
    CarHistoryOut, CarModelOut, DashboardResponse, OpenContainerRequest,
    OpenContainerResponse, PassiveClaimResponse, SeasonTransferRequest,
    SellNpcResponse, ShowcaseUpdateRequest, UserCarDetailOut, UserCarOut
)
from services import (
    flush_passive, get_active_season, get_or_create_season_state,
    increment_quest, set_achievement_progress, to_car_out, to_model_out
)

router = APIRouter(prefix="/api/v1", tags=["garage"])


@router.get("/catalog", response_model=list[CarModelOut])
async def get_catalog(
    rarity: CarRarity | None = None,
    body_type: BodyType | None = None,
    brand: str | None = None,
    db: AsyncSession = Depends(get_db),
):
    stmt = select(CarModel)
    if rarity:
        stmt = stmt.where(CarModel.rarity == rarity)
    if body_type:
        stmt = stmt.where(CarModel.body_type == body_type)
    if brand:
        stmt = stmt.where(CarModel.brand.ilike(brand))
    models = (await db.execute(stmt.order_by(CarModel.id))).scalars().all()
    return [to_model_out(m) for m in models]


@router.get("/me/dashboard", response_model=DashboardResponse)
async def get_dashboard(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id)
    energy, _ = compute_energy(user.energy, user.energy_updated_at, now)
    accrued = compute_passive_income(uss.total_cv, uss.accrued_passive_income, uss.passive_updated_at, now)
    cap = round(float(Decimal(uss.total_cv) * PASSIVE_HOURLY_RATE * PASSIVE_MAX_HOURS), 2)
    unread = (
        await db.execute(
            select(func.count(Notification.id)).where(
                Notification.user_id == user.id, Notification.is_read.is_(False)
            )
        )
    ).scalar_one()
    await db.commit()
    return DashboardResponse(
        user_id=user.id,
        display_name=user.display_name,
        balance=uss.balance,
        energy=energy,
        energy_max=ENERGY_MAX,
        total_cv=uss.total_cv,
        passive_per_hour=round(float(Decimal(uss.total_cv) * PASSIVE_HOURLY_RATE), 2),
        passive_accrued=round(float(accrued), 2),
        passive_cap=cap,
        season_level=min(30, uss.season_xp // 1000),
        season_xp=uss.season_xp,
        has_premium_pass=uss.has_premium_pass,
        unread_notifications=unread,
    )


@router.post("/me/passive-income/claim", response_model=PassiveClaimResponse)
async def claim_passive_income(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    flush_passive(uss, now)
    claimable = int(uss.accrued_passive_income)
    if claimable <= 0:
        raise HTTPException(400, "NOTHING_TO_CLAIM")

    uss.accrued_passive_income -= Decimal(claimable)
    uss.balance += claimable
    uss.season_earned += claimable
    user.total_earned += claimable
    db.add(CurrencyLedger(
        user_id=user.id, season_id=season.id, delta=claimable,
        balance_after=uss.balance, reason="PASSIVE_CLAIM",
    ))
    await increment_quest(db, user.id, season.id, "weekly_capital", claimable)
    await db.commit()
    return PassiveClaimResponse(claimed_amount=claimable, new_balance=uss.balance)


@router.post("/containers/open", response_model=OpenContainerResponse)
async def open_container(
    req: OpenContainerRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if req.rarity not in CONTAINER_PRICES:
        raise HTTPException(400, "CONTAINER_NOT_AVAILABLE")

    now = datetime.now(timezone.utc)
    price = CONTAINER_PRICES[req.rarity]
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    if uss.balance < price:
        raise HTTPException(400, "INSUFFICIENT_FUNDS")

    drop_rarity = roll_drop_rarity(req.rarity)
    pool = (await db.execute(select(CarModel).where(CarModel.rarity == drop_rarity))).scalars().all()
    dropped_model = pick_random_car(pool)

    flush_passive(uss, now)
    uss.balance -= price
    uss.total_cv += dropped_model.cv
    uss.season_containers += 1
    user.total_containers += 1

    user_car = UserCar(
        owner_id=user.id,
        season_id=season.id,
        model_id=dropped_model.id,
        acquired_via="CONTAINER",
    )
    db.add(user_car)
    await db.flush()
    db.add(CarHistory(user_car_id=user_car.id, to_user_id=user.id, event_type="DROP"))
    db.add(CurrencyLedger(
        user_id=user.id, season_id=season.id, delta=-price,
        balance_after=uss.balance, reason="CONTAINER_BUY", ref_id=req.rarity.value,
    ))

    await increment_quest(db, user.id, season.id, "daily_containers", 1)
    await increment_quest(db, user.id, season.id, "weekly_containers", 1)
    await increment_quest(db, user.id, season.id, "daily_new_car", 1)
    await increment_quest(db, user.id, season.id, "weekly_new_car", 1)

    is_secret_from_mythic = req.rarity == CarRarity.Mythic and drop_rarity == CarRarity.Secret
    if is_secret_from_mythic:
        msg = f"{user.display_name} выбил Secret {dropped_model.brand} {dropped_model.model} из Mythic-контейнера!"
        db.add(ChatMessage(user_id=None, is_system=True, content=msg))
        await set_achievement_progress(db, user.id, "open_mythic_secret", 1)

    rarity_order = [
        CarRarity.Common, CarRarity.Uncommon, CarRarity.Rare,
        CarRarity.Epic, CarRarity.Legendary, CarRarity.Mythic, CarRarity.Secret
    ]
    if rarity_order.index(drop_rarity) - rarity_order.index(req.rarity) >= 2:
        await set_achievement_progress(db, user.id, "open_plus2", 1)

    await db.commit()
    await db.refresh(user_car)
    user_car.model = dropped_model

    return OpenContainerResponse(
        user_car=to_car_out(user_car),
        is_secret_from_mythic=is_secret_from_mythic,
        new_balance=uss.balance,
    )


@router.get("/garage", response_model=list[UserCarOut])
async def get_garage(
    rarity: CarRarity | None = None,
    body_type: BodyType | None = None,
    brand: str | None = None,
    sort: str = "date_desc",
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    stmt = (
        select(UserCar)
        .join(CarModel, UserCar.model_id == CarModel.id)
        .options(selectinload(UserCar.model))
        .where(
            UserCar.owner_id == user.id,
            UserCar.season_id == season.id,
            UserCar.is_archived.is_(False),
        )
    )
    if rarity:
        stmt = stmt.where(CarModel.rarity == rarity)
    if body_type:
        stmt = stmt.where(CarModel.body_type == body_type)
    if brand:
        stmt = stmt.where(CarModel.brand.ilike(brand))

    stmt = stmt.order_by(CarModel.cv.desc() if sort == "cv_desc" else UserCar.acquired_at.desc())
    cars = (await db.execute(stmt)).scalars().all()
    return [to_car_out(c) for c in cars]


@router.get("/garage/{car_id}", response_model=UserCarDetailOut)
async def get_car_detail(
    car_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    car = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(UserCar.id == car_id, UserCar.owner_id == user.id)
        )
    ).scalar_one_or_none()
    if not car:
        raise HTTPException(404, "CAR_NOT_FOUND")
    hist = (
        await db.execute(
            select(CarHistory).where(CarHistory.user_car_id == car.id).order_by(CarHistory.created_at.desc())
        )
    ).scalars().all()
    base = to_car_out(car)
    return UserCarDetailOut(
        **base.model_dump(),
        history=[
            CarHistoryOut(
                event_type=h.event_type,
                from_user_id=h.from_user_id,
                to_user_id=h.to_user_id,
                price=h.price,
                created_at=h.created_at,
            )
            for h in hist
        ],
    )


@router.post("/garage/{car_id}/sell-npc", response_model=SellNpcResponse)
async def sell_car_npc(
    car_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    car = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(UserCar.id == car_id, UserCar.owner_id == user.id, UserCar.is_archived.is_(False))
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not car:
        raise HTTPException(404, "CAR_NOT_FOUND")
    if car.lock_type != CarLockType.NONE:
        raise HTTPException(409, "CAR_LOCKED_IN_DEAL")

    payout = npc_sell_price(car.model.cv)
    flush_passive(uss, now)
    uss.total_cv = max(0, uss.total_cv - car.model.cv)
    uss.balance += payout
    uss.season_earned += payout
    user.total_earned += payout
    car.is_archived = True
    car.is_showcased = False

    db.add(CarHistory(user_car_id=car.id, from_user_id=user.id, event_type="NPC_SELL", price=payout))
    db.add(CurrencyLedger(
        user_id=user.id, season_id=season.id, delta=payout,
        balance_after=uss.balance, reason="NPC_SELL", ref_id=str(car.id),
    ))
    await increment_quest(db, user.id, season.id, "weekly_capital", payout)
    await db.commit()
    return SellNpcResponse(sold_for=payout, new_balance=uss.balance)


@router.patch("/garage/{car_id}/showcase", response_model=UserCarOut)
async def toggle_showcase(
    car_id: UUID,
    req: ShowcaseUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    car = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.id == car_id,
                UserCar.owner_id == user.id,
                UserCar.season_id == season.id,
                UserCar.is_archived.is_(False),
            )
        )
    ).scalar_one_or_none()
    if not car:
        raise HTTPException(404, "CAR_NOT_FOUND")

    if req.is_showcased and not car.is_showcased:
        count = (
            await db.execute(
                select(func.count(UserCar.id)).where(
                    UserCar.owner_id == user.id,
                    UserCar.season_id == season.id,
                    UserCar.is_archived.is_(False),
                    UserCar.is_showcased.is_(True),
                )
            )
        ).scalar_one()
        if count >= SHOWCASE_LIMIT:
            raise HTTPException(409, "SHOWCASE_LIMIT_REACHED")

    car.is_showcased = req.is_showcased
    await db.commit()
    return to_car_out(car)


@router.post("/seasons/transfer")
async def transfer_season_cars(
    req: SeasonTransferRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    active_season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, active_season.id, lock=True)
    if uss.transfer_completed:
        raise HTTPException(409, "TRANSFER_ALREADY_COMPLETED")

    prev_season = (
        await db.execute(select(Season).where(Season.number == active_season.number - 1))
    ).scalar_one_or_none()
    if not prev_season:
        raise HTTPException(400, "NO_PREVIOUS_SEASON")

    cars = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.id.in_(req.car_ids),
                UserCar.owner_id == user.id,
                UserCar.season_id == prev_season.id,
            )
            .with_for_update()
        )
    ).scalars().all()
    if len(cars) != len(set(req.car_ids)):
        raise HTTPException(400, "INVALID_CAR_SELECTION")

    high_tier = sum(1 for c in cars if c.model.rarity in (CarRarity.Mythic, CarRarity.Secret))
    if high_tier > 1:
        raise HTTPException(400, "MAX_ONE_MYTHIC_OR_SECRET_ALLOWED")

    now = datetime.now(timezone.utc)
    flush_passive(uss, now)
    for c in cars:
        c.season_id = active_season.id
        c.is_archived = False
        c.lock_type = CarLockType.NONE
        c.lock_ref_id = None
        c.acquired_via = "TRANSFER"
        uss.total_cv += c.model.cv
        db.add(CarHistory(user_car_id=c.id, to_user_id=user.id, event_type="TRANSFER"))

    uss.transfer_completed = True
    await db.commit()
    return {"transferred": [str(c.id) for c in cars], "new_total_cv": uss.total_cv}
