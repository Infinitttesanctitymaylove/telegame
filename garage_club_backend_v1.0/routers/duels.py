import asyncio
import logging
import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import SessionLocal, get_db
from game_logic import pick_random_car, roll_car_instance, roll_drop_rarity
from models import (
    CarHistory, CarModel, CarRarity, ChatMessage, CurrencyLedger,
    Duel, User, UserBlock, UserCar
)
from routers.chat import _expires_at_iso, hub
from services import (
    add_notification, flush_passive, get_active_season,
    get_or_create_season_state, increment_quest, is_blocked_between,
    to_model_out
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1", tags=["duels"])

DUEL_MIN_BET = 5_000
DUEL_FEE_RATE = 0.05
DUEL_TTL_MINUTES = 10
DUEL_MAX_ACTIVE_PER_USER = 2
DUEL_CLEANUP_INTERVAL_SECONDS = 30


class CreateDuelRequest(BaseModel):
    bet_amount: int = Field(ge=DUEL_MIN_BET)
    target_id: int | None = None


async def _lock_user_states_ordered(db: AsyncSession, season_id: int, uid_a: int, uid_b: int):
    first_id, second_id = sorted([uid_a, uid_b])
    s1 = await get_or_create_season_state(db, first_id, season_id, lock=True)
    s2 = await get_or_create_season_state(db, second_id, season_id, lock=True)
    return (s1, s2) if first_id == uid_a else (s2, s1)


async def _roll_common_case_model(db: AsyncSession) -> CarModel:
    drop_rarity = roll_drop_rarity(CarRarity.Common)
    pool = (await db.execute(select(CarModel).where(CarModel.rarity == drop_rarity))).scalars().all()
    if not pool:
        pool = (await db.execute(select(CarModel).where(CarModel.rarity == CarRarity.Common))).scalars().all()
    return pick_random_car(pool)


async def _grant_duel_car(
    db: AsyncSession, user_id: int, uss, season_id: int, model: CarModel, inst: dict, now: datetime
) -> UserCar:
    flush_passive(uss, now)
    uss.total_cv += inst["final_cv"]
    car = UserCar(
        owner_id=user_id,
        season_id=season_id,
        model_id=model.id,
        acquired_via="DUEL",
        year=inst["year"],
        mileage_km=inst["mileage_km"],
        mileage_tier=inst["mileage_tier"],
        docs_tier=inst["docs_tier"],
        final_cv=inst["final_cv"],
    )
    db.add(car)
    await db.flush()
    db.add(CarHistory(user_car_id=car.id, to_user_id=user_id, event_type="DROP"))
    await increment_quest(db, user_id, season_id, "daily_new_car", 1)
    await increment_quest(db, user_id, season_id, "weekly_new_car", 1)
    return car


async def _serialize_duel(db: AsyncSession, duel: Duel) -> dict:
    user_ids = {duel.creator_id}
    if duel.target_id:
        user_ids.add(duel.target_id)
    if duel.opponent_id:
        user_ids.add(duel.opponent_id)
    if duel.winner_id:
        user_ids.add(duel.winner_id)

    users = (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars().all()
    umap = {u.id: u for u in users}

    model_ids = [m for m in (duel.creator_car_model_id, duel.opponent_car_model_id) if m is not None]
    mmap: dict[int, CarModel] = {}
    if model_ids:
        models_rows = (await db.execute(select(CarModel).where(CarModel.id.in_(model_ids)))).scalars().all()
        mmap = {m.id: m for m in models_rows}

    total_pot = duel.bet_amount * 2
    expected_fee = duel.fee_amount if duel.status == "COMPLETED" else int(round(total_pot * DUEL_FEE_RATE))
    expected_payout = duel.payout_amount if duel.status == "COMPLETED" else (total_pot - expected_fee)

    creator = umap.get(duel.creator_id)
    target = umap.get(duel.target_id) if duel.target_id else None
    opponent = umap.get(duel.opponent_id) if duel.opponent_id else None
    winner = umap.get(duel.winner_id) if duel.winner_id else None

    c_car = mmap.get(duel.creator_car_model_id) if duel.creator_car_model_id else None
    o_car = mmap.get(duel.opponent_car_model_id) if duel.opponent_car_model_id else None

    return {
        "id": str(duel.id),
        "creator_id": duel.creator_id,
        "creator_name": creator.display_name if creator else f"Player_{duel.creator_id}",
        "creator_avatar": creator.avatar_url if creator else None,
        "target_id": duel.target_id,
        "target_name": target.display_name if target else None,
        "opponent_id": duel.opponent_id,
        "opponent_name": opponent.display_name if opponent else None,
        "bet_amount": duel.bet_amount,
        "fee_amount": expected_fee,
        "payout_amount": expected_payout,
        "status": duel.status,
        "winner_id": duel.winner_id,
        "winner_name": winner.display_name if winner else None,
        "creator_car": to_model_out(c_car, cv_override=duel.creator_car_cv).model_dump() if c_car else None,
        "opponent_car": to_model_out(o_car, cv_override=duel.opponent_car_cv).model_dump() if o_car else None,
        "expires_at": duel.expires_at.isoformat(),
        "created_at": duel.created_at.isoformat(),
    }


async def expire_stale_duels() -> int:
    now = datetime.now(timezone.utc)
    expired_events: list[tuple[str, int, int | None]] = []

    async with SessionLocal() as db:
        duels = (
            await db.execute(
                select(Duel)
                .where(Duel.status == "OPEN", Duel.expires_at <= now)
                .with_for_update(skip_locked=True)
            )
        ).scalars().all()

        for d in duels:
            uss = await get_or_create_season_state(db, d.creator_id, d.season_id, lock=True)
            uss.balance += d.bet_amount
            d.status = "EXPIRED"
            db.add(CurrencyLedger(
                user_id=d.creator_id,
                season_id=d.season_id,
                delta=d.bet_amount,
                balance_after=uss.balance,
                reason="DUEL_REFUND",
                ref_id=str(d.id),
            ))
            expired_events.append((str(d.id), d.creator_id, d.target_id))

        if expired_events:
            await db.commit()

    for duel_id, creator_id, target_id in expired_events:
        payload = {"type": "duel.removed", "duel_id": duel_id, "reason": "EXPIRED", "creator_id": creator_id}
        if target_id:
            await hub.send_to_users({creator_id, target_id}, payload)
        else:
            await hub.broadcast(payload)

    return len(expired_events)


async def duel_cleanup_loop() -> None:
    while True:
        try:
            count = await expire_stale_duels()
            if count:
                logger.info("Duel cleanup: expired and refunded %d duels", count)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Duel cleanup failed")
        await asyncio.sleep(DUEL_CLEANUP_INTERVAL_SECONDS)


@router.get("/duels")
async def list_active_duels(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    blocked_ids = set(
        (await db.execute(select(UserBlock.blocked_id).where(UserBlock.blocker_id == user.id))).scalars().all()
    )
    blocked_by = set(
        (await db.execute(select(UserBlock.blocker_id).where(UserBlock.blocked_id == user.id))).scalars().all()
    )
    all_blocked = blocked_ids | blocked_by

    duels = (
        await db.execute(
            select(Duel)
            .where(
                Duel.season_id == season.id,
                Duel.status == "OPEN",
                Duel.expires_at > now,
                or_(
                    Duel.target_id.is_(None),
                    Duel.creator_id == user.id,
                    Duel.target_id == user.id,
                ),
            )
            .order_by(Duel.created_at.desc())
            .limit(30)
        )
    ).scalars().all()

    out = []
    for d in duels:
        if d.creator_id != user.id and d.creator_id in all_blocked:
            continue
        out.append(await _serialize_duel(db, d))
    return out


@router.post("/duels")
async def create_duel(
    req: CreateDuelRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if req.bet_amount < DUEL_MIN_BET:
        raise HTTPException(400, f"MIN_DUEL_BET_{DUEL_MIN_BET}")
    if req.target_id is not None:
        if req.target_id == user.id:
            raise HTTPException(400, "CANNOT_DUEL_SELF")
        if await is_blocked_between(db, user.id, req.target_id):
            raise HTTPException(403, "USER_BLOCKED")
        target = (await db.execute(select(User).where(User.id == req.target_id))).scalar_one_or_none()
        if not target or target.account_banned:
            raise HTTPException(404, "USER_NOT_FOUND")

    now = datetime.now(timezone.utc)
    season = await get_active_season(db)

    active_cnt = (
        await db.execute(
            select(func.count(Duel.id)).where(
                Duel.creator_id == user.id,
                Duel.status == "OPEN",
                Duel.expires_at > now,
            )
        )
    ).scalar_one()
    if active_cnt >= DUEL_MAX_ACTIVE_PER_USER:
        raise HTTPException(409, "MAX_ACTIVE_DUELS_REACHED")

    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    if uss.balance < req.bet_amount:
        raise HTTPException(400, "INSUFFICIENT_FUNDS")

    uss.balance -= req.bet_amount
    duel = Duel(
        season_id=season.id,
        creator_id=user.id,
        target_id=req.target_id,
        bet_amount=req.bet_amount,
        status="OPEN",
        expires_at=now + timedelta(minutes=DUEL_TTL_MINUTES),
    )
    db.add(duel)
    await db.flush()

    db.add(CurrencyLedger(
        user_id=user.id,
        season_id=season.id,
        delta=-req.bet_amount,
        balance_after=uss.balance,
        reason="DUEL_BET",
        ref_id=str(duel.id),
    ))

    if req.target_id is not None:
        await add_notification(
            db,
            req.target_id,
            "DUEL_INVITE",
            {"duel_id": str(duel.id), "from_user_id": user.id, "from_name": user.display_name, "bet_amount": req.bet_amount},
        )

    await db.commit()
    await db.refresh(duel)
    serialized = await _serialize_duel(db, duel)

    ws_payload = {"type": "duel.created", "duel": serialized}
    if req.target_id is not None:
        await hub.send_to_users({user.id, req.target_id}, ws_payload)
    else:
        blockers = set(
            (await db.execute(select(UserBlock.blocker_id).where(UserBlock.blocked_id == user.id))).scalars().all()
        )
        await hub.broadcast(ws_payload, sender_id=user.id, blocked_by_users=blockers)

    return serialized


@router.post("/duels/{duel_id}/accept")
async def accept_duel(
    duel_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    duel = (await db.execute(select(Duel).where(Duel.id == duel_id).with_for_update())).scalar_one_or_none()
    if not duel or duel.status != "OPEN":
        raise HTTPException(404, "DUEL_NOT_FOUND")
    if duel.creator_id == user.id:
        raise HTTPException(400, "CANNOT_ACCEPT_OWN_DUEL")
    if duel.target_id is not None and duel.target_id != user.id:
        raise HTTPException(403, "DUEL_IS_PRIVATE")
    if await is_blocked_between(db, duel.creator_id, user.id):
        raise HTTPException(403, "USER_BLOCKED")

    if duel.expires_at <= now:
        creator_uss = await get_or_create_season_state(db, duel.creator_id, duel.season_id, lock=True)
        creator_uss.balance += duel.bet_amount
        duel.status = "EXPIRED"
        db.add(CurrencyLedger(
            user_id=duel.creator_id,
            season_id=duel.season_id,
            delta=duel.bet_amount,
            balance_after=creator_uss.balance,
            reason="DUEL_REFUND",
            ref_id=str(duel.id),
        ))
        await db.commit()
        raise HTTPException(400, "DUEL_EXPIRED")

    creator_uss, acceptor_uss = await _lock_user_states_ordered(db, duel.season_id, duel.creator_id, user.id)
    if acceptor_uss.balance < duel.bet_amount:
        raise HTTPException(400, "INSUFFICIENT_FUNDS")

    creator_user = (await db.execute(select(User).where(User.id == duel.creator_id).with_for_update())).scalar_one()
    acceptor_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()

    acceptor_uss.balance -= duel.bet_amount
    db.add(CurrencyLedger(
        user_id=acceptor_user.id,
        season_id=duel.season_id,
        delta=-duel.bet_amount,
        balance_after=acceptor_uss.balance,
        reason="DUEL_BET",
        ref_id=str(duel.id),
    ))

    creator_model = await _roll_common_case_model(db)
    creator_inst = roll_car_instance(creator_model)

    opponent_model = await _roll_common_case_model(db)
    opponent_inst = roll_car_instance(opponent_model)
    for _ in range(10):
        if opponent_inst["final_cv"] != creator_inst["final_cv"]:
            break
        opponent_model = await _roll_common_case_model(db)
        opponent_inst = roll_car_instance(opponent_model)

    await _grant_duel_car(db, creator_user.id, creator_uss, duel.season_id, creator_model, creator_inst, now)
    await _grant_duel_car(db, acceptor_user.id, acceptor_uss, duel.season_id, opponent_model, opponent_inst, now)

    c_cv = creator_inst["final_cv"]
    o_cv = opponent_inst["final_cv"]
    if c_cv > o_cv:
        winner_user, winner_uss = creator_user, creator_uss
    elif o_cv > c_cv:
        winner_user, winner_uss = acceptor_user, acceptor_uss
    else:
        if secrets.randbelow(2) == 0:
            winner_user, winner_uss = creator_user, creator_uss
        else:
            winner_user, winner_uss = acceptor_user, acceptor_uss

    total_pot = duel.bet_amount * 2
    fee = int(round(total_pot * DUEL_FEE_RATE))
    payout = total_pot - fee
    net_profit = max(0, payout - duel.bet_amount)

    winner_uss.balance += payout
    winner_uss.season_earned += net_profit
    winner_user.total_earned += net_profit

    db.add(CurrencyLedger(
        user_id=winner_user.id,
        season_id=duel.season_id,
        delta=payout,
        balance_after=winner_uss.balance,
        reason="DUEL_WIN",
        ref_id=str(duel.id),
    ))

    duel.opponent_id = acceptor_user.id
    duel.winner_id = winner_user.id
    duel.creator_car_model_id = creator_model.id
    duel.opponent_car_model_id = opponent_model.id
    duel.creator_car_cv = c_cv
    duel.opponent_car_cv = o_cv
    duel.fee_amount = fee
    duel.payout_amount = payout
    duel.status = "COMPLETED"
    duel.completed_at = now

    fmt_payout = f"${payout:,}".replace(",", " ")
    fmt_c_cv = f"${c_cv:,}".replace(",", " ")
    fmt_o_cv = f"${o_cv:,}".replace(",", " ")
    sys_text = (
        f"⚔️ Дуэль: {creator_user.display_name} ({creator_model.brand} {creator_model.model}, {fmt_c_cv}) "
        f"vs {acceptor_user.display_name} ({opponent_model.brand} {opponent_model.model}, {fmt_o_cv}) "
        f"→ победил {winner_user.display_name} и забрал {fmt_payout}!"
    )
    sys_msg = ChatMessage(user_id=None, is_system=True, content=sys_text)
    db.add(sys_msg)

    await add_notification(
        db,
        creator_user.id,
        "DUEL_RESULT",
        {
            "duel_id": str(duel.id),
            "won": winner_user.id == creator_user.id,
            "opponent_name": acceptor_user.display_name,
            "payout": payout if winner_user.id == creator_user.id else 0,
            "car": f"{creator_model.brand} {creator_model.model}",
        },
    )

    await db.commit()
    await db.refresh(duel)
    await db.refresh(sys_msg)

    serialized = await _serialize_duel(db, duel)

    await hub.broadcast({"type": "duel.completed", "duel": serialized})
    await hub.broadcast(
        {
            "type": "chat.message",
            "id": sys_msg.id,
            "is_system": True,
            "user_id": None,
            "display_name": "GARAGE CLUB",
            "avatar_url": None,
            "content": sys_msg.content,
            "created_at": sys_msg.created_at.isoformat(),
            "expires_at": _expires_at_iso(sys_msg.created_at),
        }
    )

    return serialized


@router.delete("/duels/{duel_id}")
async def cancel_duel(
    duel_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    duel = (
        await db.execute(
            select(Duel).where(Duel.id == duel_id, Duel.creator_id == user.id).with_for_update()
        )
    ).scalar_one_or_none()
    if not duel or duel.status != "OPEN":
        raise HTTPException(404, "DUEL_NOT_FOUND")

    uss = await get_or_create_season_state(db, user.id, duel.season_id, lock=True)
    uss.balance += duel.bet_amount
    duel.status = "CANCELLED"
    db.add(CurrencyLedger(
        user_id=user.id,
        season_id=duel.season_id,
        delta=duel.bet_amount,
        balance_after=uss.balance,
        reason="DUEL_REFUND",
        ref_id=str(duel.id),
    ))
    await db.commit()

    payload = {"type": "duel.removed", "duel_id": str(duel.id), "reason": "CANCELLED", "creator_id": user.id}
    if duel.target_id:
        await hub.send_to_users({user.id, duel.target_id}, payload)
    else:
        await hub.broadcast(payload)

    return {"cancelled": True, "refunded": duel.bet_amount}


@router.post("/duels/{duel_id}/decline")
async def decline_duel(
    duel_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    duel = (
        await db.execute(
            select(Duel).where(Duel.id == duel_id, Duel.target_id == user.id).with_for_update()
        )
    ).scalar_one_or_none()
    if not duel or duel.status != "OPEN":
        raise HTTPException(404, "DUEL_NOT_FOUND")

    uss = await get_or_create_season_state(db, duel.creator_id, duel.season_id, lock=True)
    uss.balance += duel.bet_amount
    duel.status = "CANCELLED"
    db.add(CurrencyLedger(
        user_id=duel.creator_id,
        season_id=duel.season_id,
        delta=duel.bet_amount,
        balance_after=uss.balance,
        reason="DUEL_REFUND",
        ref_id=str(duel.id),
    ))
    await add_notification(
        db,
        duel.creator_id,
        "DUEL_DECLINED",
        {"duel_id": str(duel.id), "by_name": user.display_name, "refunded": duel.bet_amount},
    )
    await db.commit()

    payload = {"type": "duel.removed", "duel_id": str(duel.id), "reason": "DECLINED", "creator_id": duel.creator_id}
    await hub.send_to_users({duel.creator_id, user.id}, payload)
    return {"declined": True}
