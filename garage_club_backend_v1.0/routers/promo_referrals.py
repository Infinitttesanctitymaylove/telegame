from datetime import datetime, timezone
import os
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import get_db
from models import CarModel, CarRarity, CurrencyLedger, User, UserCar
from models_v11 import PromoCode, PromoRedemption, Referral, ReferralMythicClaim
from services import get_active_season, get_or_create_season_state

router = APIRouter(prefix="/api/v1", tags=["promo_referrals"])

BOT_USERNAME = os.getenv("TELEGRAM_BOT_USERNAME", "GarageClubGamingBot")
ADMIN_SECRET = os.getenv("ADMIN_SECRET", "")

REF_WELCOME_CASH = 5_000
REF_LVL5_CASH = 25_000
REF_LVL5_ENERGY = 50
REF_MYTHIC_DAILY_CASH = 30_000
REF_TARGET_LEVEL = 5


class PromoRedeemRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)


class PromoCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    reward_cash: int = Field(0, ge=0)
    reward_energy: int = Field(0, ge=0)
    max_uses: int | None = Field(None, ge=1)


class ReferralBindRequest(BaseModel):
    start_param: str = Field(..., min_length=1, max_length=64)


async def _opened_mythic_today(db: AsyncSession, user_id: int, day_start: datetime) -> bool:
    cash_open = (
        await db.execute(
            select(CurrencyLedger.id)
            .where(
                CurrencyLedger.user_id == user_id,
                CurrencyLedger.reason == "CONTAINER_BUY",
                CurrencyLedger.ref_id == CarRarity.Mythic.value,
                CurrencyLedger.created_at >= day_start,
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if cash_open is not None:
        return True

    energy_open = (
        await db.execute(
            select(UserCar.id)
            .join(CarModel, UserCar.model_id == CarModel.id)
            .where(
                UserCar.owner_id == user_id,
                UserCar.acquired_via == "CONTAINER_ENERGY",
                UserCar.acquired_at >= day_start,
                CarModel.rarity.in_([CarRarity.Mythic, CarRarity.Secret]),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    return energy_open is not None


@router.post("/promo/redeem")
async def redeem_promo(
    req: PromoRedeemRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    code = req.code.strip().upper()
    now = datetime.now(timezone.utc)

    promo = (
        await db.execute(select(PromoCode).where(PromoCode.code == code).with_for_update())
    ).scalar_one_or_none()

    if not promo or not promo.is_active:
        raise HTTPException(404, "Промокод не найден или неактивен")
    if promo.expires_at and promo.expires_at < now:
        raise HTTPException(400, "Срок действия промокода истёк")
    if promo.max_uses is not None and promo.used_count >= promo.max_uses:
        raise HTTPException(400, "Лимит активаций промокода исчерпан")

    already = (
        await db.execute(
            select(PromoRedemption.id).where(
                PromoRedemption.promo_id == promo.id,
                PromoRedemption.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if already is not None:
        raise HTTPException(400, "Вы уже активировали этот промокод")

    season = await get_active_season(db)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    if promo.reward_cash > 0:
        uss.balance += promo.reward_cash
        db.add(
            CurrencyLedger(
                user_id=db_user.id,
                season_id=season.id,
                delta=promo.reward_cash,
                balance_after=uss.balance,
                reason="PROMO_CODE",
                ref_id=promo.code,
            )
        )
    if promo.reward_energy > 0:
        db_user.energy += promo.reward_energy

    promo.used_count += 1
    db.add(PromoRedemption(promo_id=promo.id, user_id=db_user.id))
    await db.commit()

    return {
        "code": promo.code,
        "reward_cash": promo.reward_cash,
        "reward_energy": promo.reward_energy,
        "new_balance": uss.balance,
        "new_energy": db_user.energy,
    }


@router.post("/promo/admin/create")
async def admin_create_promo(
    req: PromoCreateRequest,
    x_admin_secret: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    if not ADMIN_SECRET or x_admin_secret != ADMIN_SECRET:
        raise HTTPException(403, "FORBIDDEN")
    code = req.code.strip().upper()
    existing = (await db.execute(select(PromoCode).where(PromoCode.code == code))).scalar_one_or_none()
    if existing:
        raise HTTPException(400, "PROMO_EXISTS")
    promo = PromoCode(
        code=code,
        reward_cash=req.reward_cash,
        reward_energy=req.reward_energy,
        max_uses=req.max_uses,
        is_active=True,
    )
    db.add(promo)
    await db.commit()
    return {"id": promo.id, "code": promo.code}


@router.post("/referrals/bind")
async def bind_referral(
    req: ReferralBindRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    param = req.start_param.strip()
    if not param.startswith("ref_"):
        return {"bound": False, "bonus_cash": 0}

    try:
        referrer_id = int(param.replace("ref_", "", 1))
    except ValueError:
        return {"bound": False, "bonus_cash": 0}

    if referrer_id <= 0 or referrer_id == user.id:
        return {"bound": False, "bonus_cash": 0}

    existing = (
        await db.execute(select(Referral.id).where(Referral.referred_id == user.id))
    ).scalar_one_or_none()
    if existing is not None:
        return {"bound": False, "bonus_cash": 0}

    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    if db_user.profile_level >= REF_TARGET_LEVEL:
        return {"bound": False, "bonus_cash": 0}

    referrer = (await db.execute(select(User).where(User.id == referrer_id))).scalar_one_or_none()
    if not referrer:
        return {"bound": False, "bonus_cash": 0}

    reverse = (
        await db.execute(
            select(Referral.id).where(
                Referral.referrer_id == user.id,
                Referral.referred_id == referrer_id,
            )
        )
    ).scalar_one_or_none()
    if reverse is not None:
        return {"bound": False, "bonus_cash": 0}

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    uss.balance += REF_WELCOME_CASH

    db.add(Referral(referrer_id=referrer_id, referred_id=user.id, welcome_paid=True, lvl5_claimed=False))
    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=REF_WELCOME_CASH,
            balance_after=uss.balance,
            reason="REFERRAL_WELCOME",
            ref_id=str(referrer_id),
        )
    )
    await db.commit()
    return {"bound": True, "bonus_cash": REF_WELCOME_CASH}


@router.get("/referrals/me")
async def get_my_referrals(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    day_start = datetime(now.year, now.month, now.day, tzinfo=timezone.utc)
    day_key = now.strftime("%Y-%m-%d")

    rows = (
        await db.execute(
            select(Referral, User)
            .join(User, Referral.referred_id == User.id)
            .where(Referral.referrer_id == user.id)
            .order_by(Referral.created_at.desc())
        )
    ).all()

    claimed_mythic_ids = set(
        (
            await db.execute(
                select(ReferralMythicClaim.referred_id).where(
                    ReferralMythicClaim.referrer_id == user.id,
                    ReferralMythicClaim.day_key == day_key,
                )
            )
        ).scalars().all()
    )

    items = []
    claimable_count = 0

    for ref, friend in rows:
        lvl5_ready = friend.profile_level >= REF_TARGET_LEVEL and not ref.lvl5_claimed
        mythic_claimed = friend.id in claimed_mythic_ids
        mythic_opened = False
        if not mythic_claimed:
            mythic_opened = await _opened_mythic_today(db, friend.id, day_start)
        mythic_ready = mythic_opened and not mythic_claimed

        if lvl5_ready:
            claimable_count += 1
        if mythic_ready:
            claimable_count += 1

        items.append(
            {
                "user_id": friend.id,
                "display_name": friend.display_name,
                "profile_level": friend.profile_level,
                "lvl5_ready": lvl5_ready,
                "lvl5_claimed": ref.lvl5_claimed,
                "mythic_today_ready": mythic_ready,
                "mythic_today_claimed": mythic_claimed,
            }
        )

    return {
        "bot_username": BOT_USERNAME,
        "referral_link": f"https://t.me/{BOT_USERNAME}?startapp=ref_{user.id}",
        "total_invited": len(items),
        "claimable_count": claimable_count,
        "rewards": {
            "welcome_cash": REF_WELCOME_CASH,
            "lvl5_cash": REF_LVL5_CASH,
            "lvl5_energy": REF_LVL5_ENERGY,
            "mythic_daily_cash": REF_MYTHIC_DAILY_CASH,
            "target_level": REF_TARGET_LEVEL,
        },
        "referrals": items,
    }


@router.post("/referrals/{referred_id}/claim-lvl5")
async def claim_referral_lvl5(
    referred_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ref = (
        await db.execute(
            select(Referral)
            .where(Referral.referrer_id == user.id, Referral.referred_id == referred_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not ref:
        raise HTTPException(404, "Реферал не найден")
    if ref.lvl5_claimed:
        raise HTTPException(400, "Награда за 5 уровень уже получена")

    friend = (await db.execute(select(User).where(User.id == referred_id))).scalar_one_or_none()
    if not friend or friend.profile_level < REF_TARGET_LEVEL:
        raise HTTPException(400, "Друг ещё не достиг 5 уровня")

    season = await get_active_season(db)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    uss.balance += REF_LVL5_CASH
    db_user.energy += REF_LVL5_ENERGY
    ref.lvl5_claimed = True

    db.add(
        CurrencyLedger(
            user_id=db_user.id,
            season_id=season.id,
            delta=REF_LVL5_CASH,
            balance_after=uss.balance,
            reason="REFERRAL_LVL5",
            ref_id=str(referred_id),
        )
    )
    await db.commit()

    return {
        "cash": REF_LVL5_CASH,
        "energy": REF_LVL5_ENERGY,
        "new_balance": uss.balance,
        "new_energy": db_user.energy,
    }


@router.post("/referrals/{referred_id}/claim-mythic")
async def claim_referral_mythic(
    referred_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    day_start = datetime(now.year, now.month, now.day, tzinfo=timezone.utc)
    day_key = now.strftime("%Y-%m-%d")

    ref = (
        await db.execute(
            select(Referral)
            .where(Referral.referrer_id == user.id, Referral.referred_id == referred_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not ref:
        raise HTTPException(404, "Реферал не найден")

    already = (
        await db.execute(
            select(ReferralMythicClaim.id).where(
                ReferralMythicClaim.referrer_id == user.id,
                ReferralMythicClaim.referred_id == referred_id,
                ReferralMythicClaim.day_key == day_key,
            )
        )
    ).scalar_one_or_none()
    if already is not None:
        raise HTTPException(400, "Сегодняшний бонус за Mythic уже получен")

    opened = await _opened_mythic_today(db, referred_id, day_start)
    if not opened:
        raise HTTPException(400, "Друг ещё не открывал Mythic-кейс сегодня")

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    uss.balance += REF_MYTHIC_DAILY_CASH

    db.add(
        ReferralMythicClaim(
            referrer_id=user.id,
            referred_id=referred_id,
            day_key=day_key,
        )
    )
    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=REF_MYTHIC_DAILY_CASH,
            balance_after=uss.balance,
            reason="REFERRAL_MYTHIC_DAILY",
            ref_id=f"{referred_id}:{day_key}",
        )
    )
    await db.commit()

    return {
        "cash": REF_MYTHIC_DAILY_CASH,
        "new_balance": uss.balance,
    }
