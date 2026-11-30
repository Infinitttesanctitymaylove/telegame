from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import get_db
from game_logic import compute_energy
from models import CosmeticItem, StarPayment, User, UserCosmetic
from schemas import StarInvoiceRequest, StarWebhookRequest
from services import get_active_season, get_or_create_season_state

router = APIRouter(prefix="/api/v1/payments/stars", tags=["payments"])

ENERGY_PACKS = {
    "energy_50": 50,
    "energy_150": 150,
    "energy_350": 350,
}


@router.post("/invoice")
async def create_stars_invoice(
    req: StarInvoiceRequest,
    user: User = Depends(get_current_user),
):
    # Integrate Telegram Bot API createInvoiceLink with currency="XTR"
    return {
        "product_type": req.product_type,
        "product_id": req.product_id,
        "payload": f"{user.id}:{req.product_type}:{req.product_id}",
        "invoice_link": None,
    }


@router.post("/webhook")
async def stars_webhook(
    req: StarWebhookRequest,
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    user = (await db.execute(select(User).where(User.telegram_id == req.telegram_id).with_for_update())).scalar_one_or_none()
    if not user:
        raise HTTPException(404, "USER_NOT_FOUND")
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    if req.event == "successful_payment":
        dup = (
            await db.execute(select(StarPayment).where(StarPayment.telegram_charge_id == req.telegram_charge_id))
        ).scalar_one_or_none()
        if dup:
            return {"status": "DUPLICATE_IGNORED"}

        db.add(StarPayment(
            user_id=user.id,
            telegram_charge_id=req.telegram_charge_id,
            product_type=req.product_type,
            product_id=req.product_id,
            stars_amount=req.stars_amount,
            status="PAID",
        ))
        if req.product_type == "PREMIUM_PASS":
            uss.has_premium_pass = True
        elif req.product_type == "ENERGY_PACK":
            add_e = ENERGY_PACKS.get(req.product_id, 50)
            cur_e, _ = compute_energy(user.energy, user.energy_updated_at, now)
            user.energy = cur_e + add_e
            user.energy_updated_at = now
        elif req.product_type == "COSMETIC":
            item = (await db.execute(select(CosmeticItem).where(CosmeticItem.code == req.product_id))).scalar_one_or_none()
            if item:
                db.add(UserCosmetic(user_id=user.id, cosmetic_id=item.id))

        await db.commit()
        return {"status": "FULFILLED"}

    # Chargeback / refund handling
    payment = (
        await db.execute(select(StarPayment).where(StarPayment.telegram_charge_id == req.telegram_charge_id).with_for_update())
    ).scalar_one_or_none()
    if not payment or payment.status == "REFUNDED":
        return {"status": "ALREADY_REFUNDED"}

    payment.status = "REFUNDED"
    if payment.product_type == "PREMIUM_PASS":
        uss.has_premium_pass = False
    elif payment.product_type == "COSMETIC":
        item = (await db.execute(select(CosmeticItem).where(CosmeticItem.code == payment.product_id))).scalar_one_or_none()
        if item:
            await db.execute(delete(UserCosmetic).where(UserCosmetic.user_id == user.id, UserCosmetic.cosmetic_id == item.id))
    elif payment.product_type == "ENERGY_PACK":
        deduct = ENERGY_PACKS.get(payment.product_id, 50)
        if user.energy >= deduct:
            user.energy -= deduct
        else:
            user.energy = 0
            user.trade_banned = True

    await db.commit()
    return {"status": "REFUND_PROCESSED"}
