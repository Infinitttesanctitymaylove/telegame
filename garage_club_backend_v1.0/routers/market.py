from datetime import datetime, timedelta, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from auth import get_current_user
from database import get_db
from game_logic import (
    MAX_CARS_PER_DEAL, MAX_MARKET_LISTINGS, TRADE_MIN_PASS_LEVEL,
    validate_market_price, validate_trade_balance
)
from models import (
    CarHistory, CarLockType, CarModel, CarRarity, CurrencyLedger,
    MarketListing, MarketListingCar, TradeOffer, TradeOfferCar,
    TradeStatus, User, UserCar, UserSeasonState
)
from schemas import (
    CreateDirectTradeRequest, CreateListingRequest, CreateMarketOfferRequest,
    MarketListingOut, TradeOfferOut, TradeRespondRequest, UpdateListingRequest
)
from services import (
    add_notification, flush_passive, get_active_season,
    get_or_create_season_state, is_blocked_between, to_car_out
)

router = APIRouter(prefix="/api/v1", tags=["market_and_trades"])


async def _ensure_trade_allowed(user: User, uss: UserSeasonState):
    if user.trade_banned:
        raise HTTPException(403, "TRADE_BANNED")
    if uss.season_xp // 1000 < TRADE_MIN_PASS_LEVEL:
        raise HTTPException(403, "TRADE_LOCKED_LOW_LEVEL")


async def _load_listing_out(db: AsyncSession, listing: MarketListing) -> MarketListingOut:
    seller = (await db.execute(select(User).where(User.id == listing.seller_id))).scalar_one()
    car_ids = (
        await db.execute(select(MarketListingCar.user_car_id).where(MarketListingCar.listing_id == listing.id))
    ).scalars().all()
    cars = (
        await db.execute(select(UserCar).options(selectinload(UserCar.model)).where(UserCar.id.in_(car_ids)))
    ).scalars().all()
    return MarketListingOut(
        id=listing.id,
        seller_id=listing.seller_id,
        seller_name=seller.display_name,
        price=listing.price,
        total_cv=listing.total_cv,
        status=listing.status,
        cars=[to_car_out(c) for c in cars],
        created_at=listing.created_at,
    )


async def _load_trade_out(db: AsyncSession, offer: TradeOffer) -> TradeOfferOut:
    rows = (await db.execute(select(TradeOfferCar).where(TradeOfferCar.offer_id == offer.id))).scalars().all()
    init_ids = [r.user_car_id for r in rows if r.side == "INITIATOR"]
    rec_ids = [r.user_car_id for r in rows if r.side == "RECIPIENT"]
    init_cars = (
        await db.execute(select(UserCar).options(selectinload(UserCar.model)).where(UserCar.id.in_(init_ids)))
    ).scalars().all() if init_ids else []
    rec_cars = (
        await db.execute(select(UserCar).options(selectinload(UserCar.model)).where(UserCar.id.in_(rec_ids)))
    ).scalars().all() if rec_ids else []
    init_u = (await db.execute(select(User).where(User.id == offer.initiator_id))).scalar_one()
    rec_u = (await db.execute(select(User).where(User.id == offer.recipient_id))).scalar_one()
    return TradeOfferOut(
        id=offer.id,
        listing_id=offer.listing_id,
        initiator_id=offer.initiator_id,
        initiator_name=init_u.display_name,
        recipient_id=offer.recipient_id,
        recipient_name=rec_u.display_name,
        initiator_cash=offer.initiator_cash,
        recipient_cash=offer.recipient_cash,
        initiator_confirmed=offer.initiator_confirmed,
        recipient_confirmed=offer.recipient_confirmed,
        status=offer.status,
        expires_at=offer.expires_at,
        initiator_cars=[to_car_out(c) for c in init_cars],
        recipient_cars=[to_car_out(c) for c in rec_cars],
    )


async def _lock_user_states_ordered(db: AsyncSession, season_id: int, uid_a: int, uid_b: int):
    first_id, second_id = sorted([uid_a, uid_b])
    s1 = await get_or_create_season_state(db, first_id, season_id, lock=True)
    s2 = await get_or_create_season_state(db, second_id, season_id, lock=True)
    return (s1, s2) if first_id == uid_a else (s2, s1)


@router.get("/market/listings", response_model=list[MarketListingOut])
async def list_market(
    min_price: int | None = None,
    max_price: int | None = None,
    sort: str = "newest",
    limit: int = 50,
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    stmt = select(MarketListing).where(MarketListing.season_id == season.id, MarketListing.status == "ACTIVE")
    if min_price is not None:
        stmt = stmt.where(MarketListing.price >= min_price)
    if max_price is not None:
        stmt = stmt.where(MarketListing.price <= max_price)
    stmt = stmt.order_by(MarketListing.price.asc() if sort == "price_asc" else MarketListing.created_at.desc())
    listings = (await db.execute(stmt.limit(min(limit, 100)))).scalars().all()
    return [await _load_listing_out(db, l) for l in listings]


@router.post("/market/listings", response_model=MarketListingOut)
async def create_listing(
    req: CreateListingRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id)
    await _ensure_trade_allowed(user, uss)

    active_cnt = (
        await db.execute(
            select(func.count(MarketListing.id)).where(
                MarketListing.seller_id == user.id,
                MarketListing.season_id == season.id,
                MarketListing.status == "ACTIVE",
            )
        )
    ).scalar_one()
    if active_cnt >= MAX_MARKET_LISTINGS:
        raise HTTPException(409, "MAX_ACTIVE_LISTINGS_REACHED")

    unique_ids = list(dict.fromkeys(req.car_ids))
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
            .order_by(UserCar.id)
            .with_for_update()
        )
    ).scalars().all()
    if len(cars) != len(unique_ids):
        raise HTTPException(404, "CAR_NOT_FOUND")
    if any(c.lock_type != CarLockType.NONE for c in cars):
        raise HTTPException(409, "CAR_LOCKED_IN_DEAL")

    total_cv = sum(c.model.cv for c in cars)
    if not validate_market_price(total_cv, req.price):
        raise HTTPException(409, "PRICE_OUT_OF_CORRIDOR")

    listing = MarketListing(season_id=season.id, seller_id=user.id, price=req.price, total_cv=total_cv)
    db.add(listing)
    await db.flush()

    for c in cars:
        c.lock_type = CarLockType.MARKET_LISTING
        c.lock_ref_id = listing.id
        db.add(MarketListingCar(listing_id=listing.id, user_car_id=c.id))

    await db.commit()
    return await _load_listing_out(db, listing)


@router.delete("/market/listings/{listing_id}", status_code=204)
async def cancel_listing(
    listing_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    listing = (
        await db.execute(
            select(MarketListing).where(MarketListing.id == listing_id, MarketListing.seller_id == user.id).with_for_update()
        )
    ).scalar_one_or_none()
    if not listing or listing.status != "ACTIVE":
        raise HTTPException(404, "LISTING_NOT_FOUND")

    car_ids = (
        await db.execute(select(MarketListingCar.user_car_id).where(MarketListingCar.listing_id == listing.id))
    ).scalars().all()
    cars = (await db.execute(select(UserCar).where(UserCar.id.in_(car_ids)).with_for_update())).scalars().all()
    for c in cars:
        c.lock_type = CarLockType.NONE
        c.lock_ref_id = None

    listing.status = "CANCELLED"
    # Cancel pending market offers on this listing
    pending_offers = (
        await db.execute(
            select(TradeOffer).where(
                TradeOffer.listing_id == listing.id,
                TradeOffer.status.in_([TradeStatus.PENDING, TradeStatus.ACCEPTED_WAIT_CONFIRM]),
            )
        )
    ).scalars().all()
    for o in pending_offers:
        o.status = TradeStatus.CANCELLED
    await db.commit()


@router.post("/market/listings/{listing_id}/buy")
async def buy_listing(
    listing_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    listing = (
        await db.execute(select(MarketListing).where(MarketListing.id == listing_id).with_for_update())
    ).scalar_one_or_none()
    if not listing or listing.status != "ACTIVE":
        raise HTTPException(404, "LISTING_NOT_FOUND")
    if listing.seller_id == user.id:
        raise HTTPException(400, "CANNOT_BUY_OWN_LISTING")
    if await is_blocked_between(db, user.id, listing.seller_id):
        raise HTTPException(403, "USER_BLOCKED")

    buyer_uss, seller_uss = await _lock_user_states_ordered(db, season.id, user.id, listing.seller_id)
    await _ensure_trade_allowed(user, buyer_uss)
    if buyer_uss.balance < listing.price:
        raise HTTPException(400, "INSUFFICIENT_FUNDS")

    car_ids = (
        await db.execute(select(MarketListingCar.user_car_id).where(MarketListingCar.listing_id == listing.id))
    ).scalars().all()
    cars = (
        await db.execute(
            select(UserCar).options(selectinload(UserCar.model)).where(UserCar.id.in_(car_ids)).order_by(UserCar.id).with_for_update()
        )
    ).scalars().all()

    flush_passive(buyer_uss, now)
    flush_passive(seller_uss, now)

    buyer_uss.balance -= listing.price
    seller_uss.balance += listing.price
    total_cv = sum(c.model.cv for c in cars)
    seller_uss.total_cv = max(0, seller_uss.total_cv - total_cv)
    buyer_uss.total_cv += total_cv

    for c in cars:
        c.owner_id = user.id
        c.is_showcased = False
        c.lock_type = CarLockType.NONE
        c.lock_ref_id = None
        c.acquired_via = "MARKET"
        db.add(CarHistory(
            user_car_id=c.id, from_user_id=listing.seller_id, to_user_id=user.id,
            event_type="MARKET_SALE", price=listing.price,
        ))

    listing.status = "SOLD"
    db.add(CurrencyLedger(user_id=user.id, season_id=season.id, delta=-listing.price, balance_after=buyer_uss.balance, reason="MARKET", ref_id=str(listing.id)))
    db.add(CurrencyLedger(user_id=listing.seller_id, season_id=season.id, delta=listing.price, balance_after=seller_uss.balance, reason="MARKET", ref_id=str(listing.id)))
    await add_notification(db, listing.seller_id, "MARKET_SOLD", {"listing_id": str(listing.id), "price": listing.price, "buyer": user.display_name})

    seller_user = (await db.execute(select(User).where(User.id == listing.seller_id))).scalar_one()
    user.total_trades += 1
    seller_user.total_trades += 1
    await db.commit()
    return {"status": "SOLD", "price": listing.price, "new_balance": buyer_uss.balance}


@router.post("/trades", response_model=TradeOfferOut)
async def create_direct_trade(
    req: CreateDirectTradeRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if req.recipient_id == user.id:
        raise HTTPException(400, "CANNOT_TRADE_WITH_SELF")
    if await is_blocked_between(db, user.id, req.recipient_id):
        raise HTTPException(403, "USER_BLOCKED")

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id)
    await _ensure_trade_allowed(user, uss)

    init_cars = (
        await db.execute(
            select(UserCar).options(selectinload(UserCar.model)).where(
                UserCar.id.in_(req.offer_car_ids), UserCar.owner_id == user.id,
                UserCar.season_id == season.id, UserCar.is_archived.is_(False),
            )
        )
    ).scalars().all() if req.offer_car_ids else []
    rec_cars = (
        await db.execute(
            select(UserCar).options(selectinload(UserCar.model)).where(
                UserCar.id.in_(req.request_car_ids), UserCar.owner_id == req.recipient_id,
                UserCar.season_id == season.id, UserCar.is_archived.is_(False),
            )
        )
    ).scalars().all() if req.request_car_ids else []

    if len(init_cars) != len(set(req.offer_car_ids)) or len(rec_cars) != len(set(req.request_car_ids)):
        raise HTTPException(404, "CAR_NOT_FOUND")
    if any(c.lock_type != CarLockType.NONE for c in init_cars + rec_cars):
        raise HTTPException(409, "CAR_LOCKED_IN_DEAL")

    side_a = sum(c.model.cv for c in init_cars) + req.offer_cash
    side_b = sum(c.model.cv for c in rec_cars) + req.request_cash
    if not validate_trade_balance(side_a, side_b):
        raise HTTPException(409, "TRADE_VALUE_IMBALANCE")

    offer = TradeOffer(
        season_id=season.id,
        initiator_id=user.id,
        recipient_id=req.recipient_id,
        initiator_cash=req.offer_cash,
        recipient_cash=req.request_cash,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=48),
    )
    db.add(offer)
    await db.flush()

    for c in init_cars:
        db.add(TradeOfferCar(offer_id=offer.id, user_car_id=c.id, side="INITIATOR"))
    for c in rec_cars:
        db.add(TradeOfferCar(offer_id=offer.id, user_car_id=c.id, side="RECIPIENT"))

    await add_notification(db, req.recipient_id, "TRADE_NEW", {"offer_id": str(offer.id), "from": user.display_name})
    await db.commit()
    return await _load_trade_out(db, offer)


@router.post("/trades/{offer_id}/respond", response_model=TradeOfferOut)
async def respond_trade(
    offer_id: UUID,
    req: TradeRespondRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    offer = (await db.execute(select(TradeOffer).where(TradeOffer.id == offer_id).with_for_update())).scalar_one_or_none()
    if not offer or offer.status != TradeStatus.PENDING:
        raise HTTPException(404, "OFFER_NOT_FOUND")
    if offer.recipient_id != user.id:
        raise HTTPException(403, "NOT_RECIPIENT")
    if offer.expires_at < datetime.now(timezone.utc):
        offer.status = TradeStatus.EXPIRED
        await db.commit()
        raise HTTPException(400, "OFFER_EXPIRED")

    if req.action == "REJECT":
        offer.status = TradeStatus.REJECTED
        await add_notification(db, offer.initiator_id, "TRADE_REJECTED", {"offer_id": str(offer.id)})
    elif req.action == "ACCEPT":
        offer.status = TradeStatus.ACCEPTED_WAIT_CONFIRM
        offer.initiator_confirmed = False
        offer.recipient_confirmed = False
        await add_notification(db, offer.initiator_id, "TRADE_ACCEPTED", {"offer_id": str(offer.id)})
    elif req.action == "COUNTER":
        offer.initiator_confirmed = False
        offer.recipient_confirmed = False
        if req.offer_cash is not None:
            offer.initiator_cash = req.offer_cash
        if req.request_cash is not None:
            offer.recipient_cash = req.request_cash
        offer.initiator_id, offer.recipient_id = offer.recipient_id, offer.initiator_id
        offer.initiator_cash, offer.recipient_cash = offer.recipient_cash, offer.initiator_cash
        offer.expires_at = datetime.now(timezone.utc) + timedelta(hours=48)
        await add_notification(db, offer.recipient_id, "TRADE_COUNTER", {"offer_id": str(offer.id)})

    await db.commit()
    return await _load_trade_out(db, offer)


@router.post("/trades/{offer_id}/confirm", response_model=TradeOfferOut)
async def confirm_trade(
    offer_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    offer = (await db.execute(select(TradeOffer).where(TradeOffer.id == offer_id).with_for_update())).scalar_one_or_none()
    if not offer or offer.status != TradeStatus.ACCEPTED_WAIT_CONFIRM:
        raise HTTPException(404, "OFFER_NOT_READY")
    if user.id == offer.initiator_id:
        offer.initiator_confirmed = True
    elif user.id == offer.recipient_id:
        offer.recipient_confirmed = True
    else:
        raise HTTPException(403, "NOT_PARTICIPANT")

    if offer.initiator_confirmed and offer.recipient_confirmed:
        init_uss, rec_uss = await _lock_user_states_ordered(db, offer.season_id, offer.initiator_id, offer.recipient_id)
        if init_uss.balance < offer.initiator_cash or rec_uss.balance < offer.recipient_cash:
            raise HTTPException(400, "INSUFFICIENT_FUNDS")

        car_links = (await db.execute(select(TradeOfferCar).where(TradeOfferCar.offer_id == offer.id))).scalars().all()
        all_car_ids = sorted([l.user_car_id for l in car_links])
        cars = (
            await db.execute(
                select(UserCar).options(selectinload(UserCar.model)).where(UserCar.id.in_(all_car_ids)).order_by(UserCar.id).with_for_update()
            )
        ).scalars().all() if all_car_ids else []
        car_map = {c.id: c for c in cars}

        init_cv = 0
        rec_cv = 0
        for link in car_links:
            c = car_map.get(link.user_car_id)
            expected_owner = offer.initiator_id if link.side == "INITIATOR" else offer.recipient_id
            if not c or c.owner_id != expected_owner or c.is_archived or c.lock_type != CarLockType.NONE:
                raise HTTPException(409, "CAR_NO_LONGER_AVAILABLE")
            if link.side == "INITIATOR":
                init_cv += c.model.cv
            else:
                rec_cv += c.model.cv

        flush_passive(init_uss, now)
        flush_passive(rec_uss, now)

        init_uss.balance = init_uss.balance - offer.initiator_cash + offer.recipient_cash
        rec_uss.balance = rec_uss.balance - offer.recipient_cash + offer.initiator_cash
        init_uss.total_cv = max(0, init_uss.total_cv - init_cv + rec_cv)
        rec_uss.total_cv = max(0, rec_uss.total_cv - rec_cv + init_cv)

        for link in car_links:
            c = car_map[link.user_car_id]
            new_owner = offer.recipient_id if link.side == "INITIATOR" else offer.initiator_id
            old_owner = c.owner_id
            c.owner_id = new_owner
            c.is_showcased = False
            c.acquired_via = "TRADE"
            db.add(CarHistory(user_car_id=c.id, from_user_id=old_owner, to_user_id=new_owner, event_type="DIRECT_TRADE"))

        offer.status = TradeStatus.COMPLETED
        u_init = (await db.execute(select(User).where(User.id == offer.initiator_id))).scalar_one()
        u_rec = (await db.execute(select(User).where(User.id == offer.recipient_id))).scalar_one()
        u_init.total_trades += 1
        u_rec.total_trades += 1
        await add_notification(db, offer.initiator_id, "TRADE_COMPLETED", {"offer_id": str(offer.id)})
        await add_notification(db, offer.recipient_id, "TRADE_COMPLETED", {"offer_id": str(offer.id)})

    await db.commit()
    return await _load_trade_out(db, offer)


@router.get("/trades", response_model=list[TradeOfferOut])
async def list_my_trades(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    offers = (
        await db.execute(
            select(TradeOffer)
            .where(
                TradeOffer.season_id == season.id,
                or_(TradeOffer.initiator_id == user.id, TradeOffer.recipient_id == user.id),
            )
            .order_by(TradeOffer.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [await _load_trade_out(db, o) for o in offers]


@router.delete("/trades/{offer_id}", status_code=204)
async def cancel_trade(
    offer_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    offer = (
        await db.execute(select(TradeOffer).where(TradeOffer.id == offer_id).with_for_update())
    ).scalar_one_or_none()
    if not offer or offer.status not in (TradeStatus.PENDING, TradeStatus.ACCEPTED_WAIT_CONFIRM):
        raise HTTPException(404, "OFFER_NOT_FOUND")
    if user.id not in (offer.initiator_id, offer.recipient_id):
        raise HTTPException(403, "NOT_PARTICIPANT")
    offer.status = TradeStatus.CANCELLED
    other_id = offer.recipient_id if user.id == offer.initiator_id else offer.initiator_id
    await add_notification(db, other_id, "TRADE_CANCELLED", {"offer_id": str(offer.id)})
    await db.commit()
