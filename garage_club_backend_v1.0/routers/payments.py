import asyncio
import json
import os
import urllib.request
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import get_db
from game_logic import compute_energy, pick_random_car, roll_car_instance, roll_drop_rarity
from models import (
    CarHistory, CarModel, CarRarity, ChatMessage, CosmeticItem,
    StarPayment, User, UserCar, UserCosmetic
)
from schemas import StarInvoiceRequest, StarWebhookRequest
from services import (
    add_profile_xp, flush_passive, get_active_season,
    get_or_create_season_state, increment_quest, set_achievement_progress,
    to_car_out
)

router = APIRouter(prefix="/api/v1/payments/stars", tags=["payments"])

STARS_CATALOG: dict[str, dict] = {
    "premium_pass": {
        "id": "premium_pass",
        "product_type": "PREMIUM_PASS",
        "title": "Premium Season Pass",
        "description": "Unlocks all Premium Season Pass rewards for the current season",
        "stars": 250,
    },
    "energy_100": {
        "id": "energy_100",
        "product_type": "ENERGY_PACK",
        "title": "+100 Energy",
        "description": "Instant +100 Energy for containers and mini-games",
        "stars": 25,
        "energy_amount": 100,
    },
    "energy_500": {
        "id": "energy_500",
        "product_type": "ENERGY_PACK",
        "title": "+500 Energy",
        "description": "Best value: instant +500 Energy with no upper cap",
        "stars": 100,
        "energy_amount": 500,
    },
    "case_rare": {
        "id": "case_rare",
        "product_type": "CONTAINER",
        "title": "Rare Container",
        "description": "Opens 1 Rare container immediately",
        "stars": 35,
        "rarity": CarRarity.Rare.value,
    },
    "case_epic": {
        "id": "case_epic",
        "product_type": "CONTAINER",
        "title": "Epic Container",
        "description": "Opens 1 Epic container immediately",
        "stars": 100,
        "rarity": CarRarity.Epic.value,
    },
    "case_legendary": {
        "id": "case_legendary",
        "product_type": "CONTAINER",
        "title": "Legendary Container",
        "description": "Opens 1 Legendary container immediately",
        "stars": 300,
        "rarity": CarRarity.Legendary.value,
    },
    "case_mythic": {
        "id": "case_mythic",
        "product_type": "CONTAINER",
        "title": "Mythic Container",
        "description": "Opens 1 Mythic container with 0.5% Secret chance",
        "stars": 900,
        "rarity": CarRarity.Mythic.value,
    },
}

LEGACY_ENERGY_PACKS = {
    "energy_50": 50,
    "energy_100": 100,
    "energy_150": 150,
    "energy_350": 350,
    "energy_500": 500,
}


class DevStarsFulfillRequest(BaseModel):
    product_id: str


def _bot_token() -> str:
    return os.getenv("TELEGRAM_BOT_TOKEN", "").strip()


def _is_dev_stars_enabled() -> bool:
    if os.getenv("DEV_STARS_PURCHASE", "").lower() in ("1", "true", "yes"):
        return True
    return not bool(_bot_token())


def _tg_api_call(token: str, method: str, payload: dict) -> dict:
    url = f"https://api.telegram.org/bot{token}/{method}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def _fulfill_star_purchase(
    db: AsyncSession,
    user: User,
    product_type: str,
    product_id: str,
    stars_amount: int,
    charge_id: str,
) -> dict:
    dup = (
        await db.execute(select(StarPayment).where(StarPayment.telegram_charge_id == charge_id))
    ).scalar_one_or_none()
    if dup:
        return {"status": "DUPLICATE_IGNORED", "dropped_car": None}

    now = datetime.now(timezone.utc)
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    db.add(StarPayment(
        user_id=user.id,
        telegram_charge_id=charge_id,
        product_type=product_type,
        product_id=product_id,
        stars_amount=stars_amount,
        status="PAID",
    ))

    dropped_car_out = None
    is_secret_from_mythic = False

    if product_type == "PREMIUM_PASS":
        uss.has_premium_pass = True
    elif product_type == "ENERGY_PACK":
        item = STARS_CATALOG.get(product_id)
        add_e = item["energy_amount"] if item and "energy_amount" in item else LEGACY_ENERGY_PACKS.get(product_id, 50)
        cur_e, new_ts = compute_energy(user.energy, user.energy_updated_at, now)
        user.energy = cur_e + add_e
        user.energy_updated_at = new_ts
    elif product_type == "CONTAINER":
        item = STARS_CATALOG.get(product_id)
        if not item or "rarity" not in item:
            raise HTTPException(400, "PRODUCT_NOT_FOUND")
        container_rarity = CarRarity(item["rarity"])
        drop_rarity = roll_drop_rarity(container_rarity)
        pool = (await db.execute(select(CarModel).where(CarModel.rarity == drop_rarity))).scalars().all()
        dropped_model = pick_random_car(pool)
        inst = roll_car_instance(dropped_model)

        flush_passive(uss, now)
        uss.total_cv += inst["final_cv"]
        uss.season_containers += 1
        user.total_containers += 1
        add_profile_xp(user, container_rarity)

        user_car = UserCar(
            owner_id=user.id,
            season_id=season.id,
            model_id=dropped_model.id,
            acquired_via="STARS",
            year=inst["year"],
            mileage_km=inst["mileage_km"],
            mileage_tier=inst["mileage_tier"],
            docs_tier=inst["docs_tier"],
            final_cv=inst["final_cv"],
        )
        db.add(user_car)
        await db.flush()
        db.add(CarHistory(user_car_id=user_car.id, to_user_id=user.id, event_type="DROP"))
        await increment_quest(db, user.id, season.id, "daily_containers", 1)
        await increment_quest(db, user.id, season.id, "weekly_containers", 1)
        await increment_quest(db, user.id, season.id, "daily_new_car", 1)
        await increment_quest(db, user.id, season.id, "weekly_new_car", 1)

        is_secret_from_mythic = container_rarity == CarRarity.Mythic and drop_rarity == CarRarity.Secret
        if is_secret_from_mythic:
            msg = f"{user.display_name} выбил Secret {dropped_model.brand} {dropped_model.model} из Mythic-контейнера!"
            db.add(ChatMessage(user_id=None, is_system=True, content=msg))
            await set_achievement_progress(db, user.id, "open_mythic_secret", 1)

        user_car.model = dropped_model
        dropped_car_out = to_car_out(user_car).model_dump()
    elif product_type == "COSMETIC":
        cosmetic = (await db.execute(select(CosmeticItem).where(CosmeticItem.code == product_id))).scalar_one_or_none()
        if cosmetic:
            db.add(UserCosmetic(user_id=user.id, cosmetic_id=cosmetic.id))

    await db.commit()
    return {
        "status": "FULFILLED",
        "dropped_car": dropped_car_out,
        "is_secret_from_mythic": is_secret_from_mythic,
        "new_balance": uss.balance,
        "new_energy": user.energy,
    }


@router.get("/catalog")
async def get_stars_catalog(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id)
    return {
        "dev_mode": _is_dev_stars_enabled(),
        "has_premium_pass": uss.has_premium_pass,
        "items": list(STARS_CATALOG.values()),
    }


@router.post("/invoice")
async def create_stars_invoice(
    req: StarInvoiceRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = STARS_CATALOG.get(req.product_id)
    if not item:
        raise HTTPException(404, "PRODUCT_NOT_FOUND")

    if item["product_type"] == "PREMIUM_PASS":
        season = await get_active_season(db)
        uss = await get_or_create_season_state(db, user.id, season.id)
        if uss.has_premium_pass:
            raise HTTPException(409, "ALREADY_HAS_PREMIUM")

    payload_str = f"{user.id}:{item['product_type']}:{item['id']}"
    token = _bot_token()

    if not token:
        return {
            "product_type": item["product_type"],
            "product_id": item["id"],
            "stars": item["stars"],
            "payload": payload_str,
            "invoice_link": None,
            "dev_mode": _is_dev_stars_enabled(),
        }

    try:
        tg_resp = await asyncio.to_thread(
            _tg_api_call,
            token,
            "createInvoiceLink",
            {
                "title": item["title"],
                "description": item["description"],
                "payload": payload_str,
                "provider_token": "",
                "currency": "XTR",
                "prices": [{"label": item["title"], "amount": item["stars"]}],
            },
        )
    except Exception as exc:
        raise HTTPException(502, "STARS_NOT_CONFIGURED") from exc

    if not tg_resp.get("ok") or not tg_resp.get("result"):
        raise HTTPException(502, "STARS_NOT_CONFIGURED")

    return {
        "product_type": item["product_type"],
        "product_id": item["id"],
        "stars": item["stars"],
        "payload": payload_str,
        "invoice_link": tg_resp["result"],
        "dev_mode": False,
    }


@router.post("/dev-fulfill")
async def dev_fulfill_stars(
    req: DevStarsFulfillRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not _is_dev_stars_enabled():
        raise HTTPException(403, "HTTP_403")

    item = STARS_CATALOG.get(req.product_id)
    if not item:
        raise HTTPException(404, "PRODUCT_NOT_FOUND")

    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    if item["product_type"] == "PREMIUM_PASS":
        season = await get_active_season(db)
        uss = await get_or_create_season_state(db, db_user.id, season.id)
        if uss.has_premium_pass:
            raise HTTPException(409, "ALREADY_HAS_PREMIUM")

    charge_id = f"dev_{uuid.uuid4().hex}"
    return await _fulfill_star_purchase(
        db=db,
        user=db_user,
        product_type=item["product_type"],
        product_id=item["id"],
        stars_amount=item["stars"],
        charge_id=charge_id,
    )


@router.post("/telegram-webhook")
async def telegram_bot_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    expected_secret = os.getenv("TELEGRAM_WEBHOOK_SECRET", "").strip()
    if expected_secret and x_telegram_bot_api_secret_token != expected_secret:
        raise HTTPException(403, "HTTP_403")

    update = await request.json()
    token = _bot_token()

    if "pre_checkout_query" in update:
        query_id = update["pre_checkout_query"]["id"]
        if token:
            await asyncio.to_thread(
                _tg_api_call,
                token,
                "answerPreCheckoutQuery",
                {"pre_checkout_query_id": query_id, "ok": True},
            )
        return {"ok": True}

    msg = update.get("message") or {}
    payment = msg.get("successful_payment")
    if payment and payment.get("currency") == "XTR":
        payload_parts = str(payment.get("invoice_payload", "")).split(":")
        if len(payload_parts) == 3:
            uid_str, product_type, product_id = payload_parts
            user = (await db.execute(select(User).where(User.id == int(uid_str)).with_for_update())).scalar_one_or_none()
            if user:
                await _fulfill_star_purchase(
                    db=db,
                    user=user,
                    product_type=product_type,
                    product_id=product_id,
                    stars_amount=int(payment.get("total_amount", 0)),
                    charge_id=str(payment.get("telegram_payment_charge_id")),
                )
    return {"ok": True}


@router.post("/webhook")
async def stars_webhook(
    req: StarWebhookRequest,
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    user = (await db.execute(select(User).where(User.telegram_id == req.telegram_id).with_for_update())).scalar_one_or_none()
    if not user:
        raise HTTPException(404, "USER_NOT_FOUND")

    if req.event == "successful_payment":
        return await _fulfill_star_purchase(
            db=db,
            user=user,
            product_type=req.product_type,
            product_id=req.product_id,
            stars_amount=req.stars_amount,
            charge_id=req.telegram_charge_id,
        )

    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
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
        deduct = LEGACY_ENERGY_PACKS.get(payment.product_id, 50)
        if user.energy >= deduct:
            user.energy -= deduct
        else:
            user.energy = 0
            user.trade_banned = True

    await db.commit()
    return {"status": "REFUND_PROCESSED"}
