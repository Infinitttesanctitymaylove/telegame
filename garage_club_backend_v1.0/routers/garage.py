import hashlib
import random
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Literal
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from auth import get_current_user
from database import get_db
from game_logic import (
    CONTAINER_ENERGY_PRICES, CONTAINER_PRICES, CRAFT_RECIPES, ENERGY_MAX,
    PASSIVE_HOURLY_RATE, PASSIVE_MAX_HOURS, SHOWCASE_LIMIT, car_effective_cv,
    compute_energy, compute_passive_income, compute_profile_level,
    current_daily_key, npc_sell_price, pick_random_car, roll_car_instance,
    roll_drop_rarity
)
from models import (
    BodyType, CarHistory, CarLockType, CarModel, CarRarity, ChatMessage,
    CurrencyLedger, Notification, Season, User, UserCar, VasyaClaim
)
from schemas import (
    CarHistoryOut, CarModelOut, DashboardResponse, OpenContainerResponse,
    PassiveClaimResponse, SeasonTransferRequest, SellNpcResponse,
    ShowcaseUpdateRequest, UserCarDetailOut, UserCarOut
)
from services import (
    add_profile_xp, flush_passive, get_active_season,
    get_or_create_season_state, increment_quest, set_achievement_progress,
    to_car_out, to_model_out
)

router = APIRouter(prefix="/api/v1", tags=["garage"])


class OpenContainerPayload(BaseModel):
    rarity: CarRarity
    payment_method: Literal["CASH", "ENERGY"] = "CASH"


class CraftCarsRequest(BaseModel):
    car_ids: list[UUID] = Field(min_length=5, max_length=10)


class VasyaSellRequest(BaseModel):
    slot_index: int = Field(ge=0, le=2)
    car_id: UUID


VASYA_QUALITIES = [
    {"kind": "DOCS", "value": "TAXI"},
    {"kind": "DOCS", "value": "DUPLICATE"},
    {"kind": "DOCS", "value": "IDEAL"},
    {"kind": "MILEAGE", "value": "HUGE"},
    {"kind": "MILEAGE", "value": "HIGH"},
    {"kind": "MILEAGE", "value": "ZERO"},
]


def _build_vasya_daily_orders(day_key: str, all_models: list[CarModel]) -> list[dict]:
    seed_int = int(hashlib.sha256(f"vasya_orders:{day_key}".encode()).hexdigest()[:12], 16)
    rng = random.Random(seed_int)

    # Slot 0: Mass (115%) — Common/Uncommon/Rare + quality
    q0 = rng.choice(VASYA_QUALITIES)

    # Slot 1: Medium (135%) — specific brand or body_type + quality
    q1_pool = [q for q in VASYA_QUALITIES if q != q0]
    q1 = rng.choice(q1_pool)
    brand_counts: dict[str, int] = {}
    for m in all_models:
        if m.rarity in (CarRarity.Common, CarRarity.Uncommon, CarRarity.Rare, CarRarity.Epic):
            brand_counts[m.brand] = brand_counts.get(m.brand, 0) + 1
    popular_brands = sorted([b for b, cnt in brand_counts.items() if cnt >= 5])
    use_brand = bool(popular_brands) and rng.random() < 0.55
    slot1_brand = rng.choice(popular_brands) if use_brand else None
    slot1_body = None if use_brand else rng.choice([
        BodyType.Sedan.value, BodyType.Coupe.value, BodyType.Hatchback.value, BodyType.SUV.value
    ])

    # Slot 2: Special (150% + 100 Season XP) — specific model (Common/Uncommon/Rare) + quality
    special_pool = [m for m in all_models if m.rarity in (CarRarity.Common, CarRarity.Uncommon, CarRarity.Rare)]
    if not special_pool:
        special_pool = all_models
    special_model = rng.choice(special_pool)
    q2 = rng.choice([
        {"kind": "DOCS", "value": "TAXI"},
        {"kind": "DOCS", "value": "DUPLICATE"},
        {"kind": "MILEAGE", "value": "HUGE"},
        {"kind": "MILEAGE", "value": "ZERO"},
        {"kind": "DOCS", "value": "IDEAL"},
    ])

    return [
        {
            "slot_index": 0,
            "tier": "MASS",
            "multiplier": 1.15,
            "payout_pct": 115,
            "xp_bonus": 0,
            "allowed_rarities": [CarRarity.Common.value, CarRarity.Uncommon.value, CarRarity.Rare.value],
            "brand": None,
            "body_type": None,
            "model_id": None,
            "model_name": None,
            "quality_kind": q0["kind"],
            "quality_value": q0["value"],
        },
        {
            "slot_index": 1,
            "tier": "MEDIUM",
            "multiplier": 1.35,
            "payout_pct": 135,
            "xp_bonus": 0,
            "allowed_rarities": None,
            "brand": slot1_brand,
            "body_type": slot1_body,
            "model_id": None,
            "model_name": None,
            "quality_kind": q1["kind"],
            "quality_value": q1["value"],
        },
        {
            "slot_index": 2,
            "tier": "SPECIAL",
            "multiplier": 1.50,
            "payout_pct": 150,
            "xp_bonus": 100,
            "allowed_rarities": None,
            "brand": special_model.brand,
            "body_type": None,
            "model_id": special_model.id,
            "model_name": f"{special_model.brand} {special_model.model}",
            "quality_kind": q2["kind"],
            "quality_value": q2["value"],
        },
    ]


def _car_matches_vasya_slot(car: UserCar, slot: dict) -> bool:
    if car.lock_type != CarLockType.NONE or car.is_archived:
        return False
    if slot["allowed_rarities"] is not None:
        if car.model.rarity.value not in slot["allowed_rarities"]:
            return False
    if slot["model_id"] is not None:
        if car.model_id != slot["model_id"]:
            return False
    else:
        if slot["brand"] is not None and car.model.brand != slot["brand"]:
            return False
        if slot["body_type"] is not None and car.model.body_type.value != slot["body_type"]:
            return False

    if slot["quality_kind"] == "DOCS":
        return car.docs_tier == slot["quality_value"]
    if slot["quality_kind"] == "MILEAGE":
        return car.mileage_tier == slot["quality_value"]
    return False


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

    new_energy, new_energy_ts = compute_energy(user.energy, user.energy_updated_at, now)
    if new_energy != user.energy or new_energy_ts != user.energy_updated_at:
        db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
        banked_e, banked_ts = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        db_user.energy = banked_e
        db_user.energy_updated_at = banked_ts
        energy = banked_e
        prof_xp = db_user.profile_xp or 0
    else:
        energy = new_energy
        prof_xp = user.profile_xp or 0

    prof_lvl, prof_cur, prof_next = compute_profile_level(prof_xp)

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
        avatar_url=user.avatar_url,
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
        profile_level=prof_lvl,
        profile_xp=prof_xp,
        profile_xp_current=prof_cur,
        profile_xp_next=prof_next,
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
    req: OpenContainerPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if req.rarity not in CONTAINER_PRICES:
        raise HTTPException(400, "CONTAINER_NOT_AVAILABLE")

    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    if req.payment_method == "ENERGY":
        energy_cost = CONTAINER_ENERGY_PRICES.get(req.rarity)
        if energy_cost is None:
            raise HTTPException(400, "CONTAINER_NOT_AVAILABLE")
        cur_e, new_ts = compute_energy(db_user.energy, db_user.energy_updated_at, now)
        if cur_e < energy_cost:
            raise HTTPException(400, "INSUFFICIENT_ENERGY")
        db_user.energy = cur_e - energy_cost
        db_user.energy_updated_at = new_ts
        cash_spent = 0
    else:
        price = CONTAINER_PRICES[req.rarity]
        if uss.balance < price:
            raise HTTPException(400, "INSUFFICIENT_FUNDS")
        uss.balance -= price
        cash_spent = price

    drop_rarity = roll_drop_rarity(req.rarity)
    pool = (await db.execute(select(CarModel).where(CarModel.rarity == drop_rarity))).scalars().all()
    dropped_model = pick_random_car(pool)
    inst = roll_car_instance(dropped_model)

    flush_passive(uss, now)
    uss.total_cv += inst["final_cv"]
    uss.season_containers += 1
    db_user.total_containers += 1
    add_profile_xp(db_user, req.rarity)

    user_car = UserCar(
        owner_id=db_user.id,
        season_id=season.id,
        model_id=dropped_model.id,
        acquired_via="CONTAINER_ENERGY" if req.payment_method == "ENERGY" else "CONTAINER",
        year=inst["year"],
        mileage_km=inst["mileage_km"],
        mileage_tier=inst["mileage_tier"],
        docs_tier=inst["docs_tier"],
        final_cv=inst["final_cv"],
    )
    db.add(user_car)
    await db.flush()
    db.add(CarHistory(user_car_id=user_car.id, to_user_id=db_user.id, event_type="DROP"))
    if cash_spent > 0:
        db.add(CurrencyLedger(
            user_id=db_user.id, season_id=season.id, delta=-cash_spent,
            balance_after=uss.balance, reason="CONTAINER_BUY", ref_id=req.rarity.value,
        ))

    await increment_quest(db, db_user.id, season.id, "daily_containers", 1)
    await increment_quest(db, db_user.id, season.id, "weekly_containers", 1)
    await increment_quest(db, db_user.id, season.id, "daily_new_car", 1)
    await increment_quest(db, db_user.id, season.id, "weekly_new_car", 1)

    is_secret_from_mythic = req.rarity == CarRarity.Mythic and drop_rarity == CarRarity.Secret
    if is_secret_from_mythic:
        msg = f"{db_user.display_name} выбил Secret {dropped_model.brand} {dropped_model.model} из Mythic-контейнера!"
        db.add(ChatMessage(user_id=None, is_system=True, content=msg))
        await set_achievement_progress(db, db_user.id, "open_mythic_secret", 1)

    rarity_order = [
        CarRarity.Common, CarRarity.Uncommon, CarRarity.Rare,
        CarRarity.Epic, CarRarity.Legendary, CarRarity.Mythic, CarRarity.Secret
    ]
    if rarity_order.index(drop_rarity) - rarity_order.index(req.rarity) >= 2:
        await set_achievement_progress(db, db_user.id, "open_plus2", 1)

    await db.commit()
    await db.refresh(user_car)
    user_car.model = dropped_model

    return OpenContainerResponse(
        user_car=to_car_out(user_car),
        is_secret_from_mythic=is_secret_from_mythic,
        new_balance=uss.balance,
    )


@router.post("/garage/craft", response_model=OpenContainerResponse)
async def craft_cars(
    req: CraftCarsRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    unique_ids = list(dict.fromkeys(req.car_ids))
    if len(unique_ids) != len(req.car_ids):
        raise HTTPException(400, "INVALID_CRAFT_SELECTION")

    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    cars = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.id.in_(unique_ids),
                UserCar.owner_id == user.id,
                UserCar.season_id == season.id,
                UserCar.is_archived.is_(False),
            )
            .with_for_update()
        )
    ).scalars().all()

    if len(cars) != len(unique_ids):
        raise HTTPException(400, "INVALID_CRAFT_SELECTION")

    for c in cars:
        if c.lock_type != CarLockType.NONE:
            raise HTTPException(409, "CAR_LOCKED_IN_DEAL")

    rarities = {c.model.rarity for c in cars}
    if len(rarities) != 1:
        raise HTTPException(400, "CRAFT_RARITY_MISMATCH")

    source_rarity = next(iter(rarities))
    recipe = CRAFT_RECIPES.get(source_rarity)
    if not recipe:
        raise HTTPException(400, "CRAFT_NOT_AVAILABLE")

    target_rarity, required_count = recipe
    if len(cars) != required_count:
        raise HTTPException(400, "INVALID_CRAFT_SELECTION")

    pool = (await db.execute(select(CarModel).where(CarModel.rarity == target_rarity))).scalars().all()
    if not pool:
        raise HTTPException(503, "CRAFT_NOT_AVAILABLE")
    crafted_model = pick_random_car(pool)
    inst = roll_car_instance(crafted_model)

    flush_passive(uss, now)
    burned_cv = sum(car_effective_cv(c) for c in cars)
    for c in cars:
        c.is_archived = True
        c.is_showcased = False
        db.add(CarHistory(user_car_id=c.id, from_user_id=user.id, event_type="CRAFT_BURN"))

    uss.total_cv = max(0, uss.total_cv - burned_cv) + inst["final_cv"]

    new_car = UserCar(
        owner_id=user.id,
        season_id=season.id,
        model_id=crafted_model.id,
        acquired_via="CRAFT",
        year=inst["year"],
        mileage_km=inst["mileage_km"],
        mileage_tier=inst["mileage_tier"],
        docs_tier=inst["docs_tier"],
        final_cv=inst["final_cv"],
    )
    db.add(new_car)
    await db.flush()
    db.add(CarHistory(user_car_id=new_car.id, to_user_id=user.id, event_type="CRAFT"))

    await increment_quest(db, user.id, season.id, "daily_new_car", 1)
    await increment_quest(db, user.id, season.id, "weekly_new_car", 1)

    if target_rarity == CarRarity.Secret:
        msg = f"🔥 {user.display_name} скрафтил Secret {crafted_model.brand} {crafted_model.model} из 10 Mythic!"
        db.add(ChatMessage(user_id=None, is_system=True, content=msg))

    await db.commit()
    await db.refresh(new_car)
    new_car.model = crafted_model

    return OpenContainerResponse(
        user_car=to_car_out(new_car),
        is_secret_from_mythic=(target_rarity == CarRarity.Secret),
        new_balance=uss.balance,
    )


@router.get("/vasya/orders")
async def get_vasya_orders(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    day_key = current_daily_key(now)
    next_reset = (now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)).isoformat()

    season = await get_active_season(db)
    all_models = (await db.execute(select(CarModel).order_by(CarModel.id))).scalars().all()
    slots = _build_vasya_daily_orders(day_key, all_models)

    claimed_rows = (
        await db.execute(
            select(VasyaClaim.slot_index).where(
                VasyaClaim.user_id == user.id,
                VasyaClaim.day_key == day_key,
            )
        )
    ).scalars().all()
    claimed_set = set(claimed_rows)

    user_cars = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.owner_id == user.id,
                UserCar.season_id == season.id,
                UserCar.is_archived.is_(False),
                UserCar.lock_type == CarLockType.NONE,
            )
        )
    ).scalars().all()

    out_orders = []
    for slot in slots:
        matched = []
        if slot["slot_index"] not in claimed_set:
            for c in user_cars:
                if _car_matches_vasya_slot(c, slot):
                    eff = car_effective_cv(c)
                    payout = int(round(eff * slot["multiplier"]))
                    car_data = to_car_out(c).model_dump()
                    car_data["vasya_payout"] = payout
                    matched.append(car_data)
            matched.sort(key=lambda x: x["vasya_payout"], reverse=True)

        out_orders.append({
            **slot,
            "claimed": slot["slot_index"] in claimed_set,
            "matching_cars": matched,
        })

    return {
        "day_key": day_key,
        "next_reset_at": next_reset,
        "orders": out_orders,
    }


@router.post("/vasya/sell")
async def sell_to_vasya(
    req: VasyaSellRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    day_key = current_daily_key(now)
    season = await get_active_season(db)

    existing_claim = (
        await db.execute(
            select(VasyaClaim).where(
                VasyaClaim.user_id == user.id,
                VasyaClaim.day_key == day_key,
                VasyaClaim.slot_index == req.slot_index,
            )
        )
    ).scalar_one_or_none()
    if existing_claim:
        raise HTTPException(409, "VASYA_SLOT_ALREADY_CLAIMED")

    all_models = (await db.execute(select(CarModel).order_by(CarModel.id))).scalars().all()
    slots = _build_vasya_daily_orders(day_key, all_models)
    slot = slots[req.slot_index]

    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()

    car = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.id == req.car_id,
                UserCar.owner_id == user.id,
                UserCar.season_id == season.id,
                UserCar.is_archived.is_(False),
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not car:
        raise HTTPException(404, "CAR_NOT_FOUND")
    if car.lock_type != CarLockType.NONE:
        raise HTTPException(409, "CAR_LOCKED_IN_DEAL")
    if not _car_matches_vasya_slot(car, slot):
        raise HTTPException(400, "VASYA_CAR_NOT_MATCHING")

    eff_cv = car_effective_cv(car)
    payout = int(round(eff_cv * slot["multiplier"]))
    xp_bonus = int(slot["xp_bonus"])

    flush_passive(uss, now)
    uss.total_cv = max(0, uss.total_cv - eff_cv)
    uss.balance += payout
    uss.season_earned += payout
    if xp_bonus > 0:
        uss.season_xp += xp_bonus
    db_user.total_earned += payout

    car.is_archived = True
    car.is_showcased = False

    db.add(VasyaClaim(user_id=user.id, day_key=day_key, slot_index=req.slot_index))
    db.add(CarHistory(user_car_id=car.id, from_user_id=user.id, event_type="VASYA_SELL", price=payout))
    db.add(CurrencyLedger(
        user_id=user.id, season_id=season.id, delta=payout,
        balance_after=uss.balance, reason="VASYA_SELL", ref_id=f"{day_key}:{req.slot_index}",
    ))
    await increment_quest(db, user.id, season.id, "weekly_capital", payout)
    await db.commit()

    return {
        "sold_for": payout,
        "xp_bonus": xp_bonus,
        "new_balance": uss.balance,
    }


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

    stmt = stmt.order_by(
        func.coalesce(UserCar.final_cv, CarModel.cv).desc()
        if sort == "cv_desc"
        else UserCar.acquired_at.desc()
    )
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

    eff_cv = car_effective_cv(car)
    payout = npc_sell_price(eff_cv)
    flush_passive(uss, now)
    uss.total_cv = max(0, uss.total_cv - eff_cv)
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
        uss.total_cv += car_effective_cv(c)
        db.add(CarHistory(user_car_id=c.id, to_user_id=user.id, event_type="TRANSFER"))

    uss.transfer_completed = True
    await db.commit()
    return {"transferred": [str(c.id) for c in cars], "new_total_cv": uss.total_cv}
