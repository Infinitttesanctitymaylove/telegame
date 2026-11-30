from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import create_access_token, verify_telegram_init_data
from database import get_db
from models import CarHistory, CarModel, CarRarity, User, UserCar
from game_logic import pick_random_car
from schemas import TelegramAuthRequest, TelegramAuthResponse
from services import get_active_season, get_or_create_season_state

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/telegram", response_model=TelegramAuthResponse)
async def telegram_auth(req: TelegramAuthRequest, db: AsyncSession = Depends(get_db)):
    tg_user = verify_telegram_init_data(req.init_data)
    tg_id = int(tg_user["id"])
    first_name = tg_user.get("first_name", "")
    last_name = tg_user.get("last_name", "")
    display_name = (f"{first_name} {last_name}".strip() or tg_user.get("username") or f"Player_{tg_id}")[:64]

    season = await get_active_season(db)
    user = (await db.execute(select(User).where(User.telegram_id == tg_id))).scalar_one_or_none()
    is_new = user is None

    if is_new:
        user = User(
            telegram_id=tg_id,
            username=tg_user.get("username"),
            display_name=display_name,
            avatar_url=tg_user.get("photo_url"),
        )
        db.add(user)
        await db.flush()
    else:
        user.username = tg_user.get("username")
        user.display_name = display_name
        if tg_user.get("photo_url"):
            user.avatar_url = tg_user["photo_url"]

    uss = await get_or_create_season_state(db, user.id, season.id)

    # Starter Common car for new user onboarding
    if is_new:
        common_pool = (await db.execute(select(CarModel).where(CarModel.rarity == CarRarity.Common))).scalars().all()
        if common_pool:
            starter_model = pick_random_car(common_pool)
            car = UserCar(owner_id=user.id, season_id=season.id, model_id=starter_model.id, acquired_via="ONBOARDING")
            db.add(car)
            await db.flush()
            uss.total_cv += starter_model.cv
            db.add(CarHistory(user_car_id=car.id, to_user_id=user.id, event_type="DROP"))

    await db.commit()
    token = create_access_token(user.id, user.telegram_id)
    return TelegramAuthResponse(
        access_token=token,
        user_id=user.id,
        telegram_id=user.telegram_id,
        display_name=user.display_name,
        season_number=season.number,
    )
