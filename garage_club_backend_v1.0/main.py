import asyncio
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

import models  # noqa: F401
import models_v11  # noqa: F401
import models_v12  # noqa: F401
from database import Base, engine
from routers import (
    activities,
    auth,
    chat,
    clans,
    duels,
    games,
    garage,
    market,
    onboarding,
    payments,
    promo_referrals,
    social,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Safe additive migrations for existing DBs
        migrations = [
            "ALTER TABLE car_models ADD COLUMN IF NOT EXISTS year_min INTEGER DEFAULT 2015 NOT NULL",
            "ALTER TABLE car_models ADD COLUMN IF NOT EXISTS year_max INTEGER DEFAULT 2026 NOT NULL",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_xp BIGINT DEFAULT 0 NOT NULL",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_level INTEGER DEFAULT 1 NOT NULL",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS claimed_profile_level INTEGER DEFAULT 1 NOT NULL",
            "ALTER TABLE user_cars ADD COLUMN IF NOT EXISTS year INTEGER",
            "ALTER TABLE user_cars ADD COLUMN IF NOT EXISTS mileage_km INTEGER",
            "ALTER TABLE user_cars ADD COLUMN IF NOT EXISTS mileage_tier VARCHAR(16)",
            "ALTER TABLE user_cars ADD COLUMN IF NOT EXISTS docs_tier VARCHAR(16)",
            "ALTER TABLE user_cars ADD COLUMN IF NOT EXISTS final_cv BIGINT",
            "ALTER TABLE duels ADD COLUMN IF NOT EXISTS creator_car_cv BIGINT",
            "ALTER TABLE duels ADD COLUMN IF NOT EXISTS opponent_car_cv BIGINT",
            "UPDATE user_cars uc SET final_cv = cm.cv FROM car_models cm WHERE uc.model_id = cm.id AND uc.final_cv IS NULL",
            "CREATE INDEX IF NOT EXISTS idx_chat_messages_created_at ON chat_messages (created_at)",
            "CREATE INDEX IF NOT EXISTS idx_wheel_spins_user_day ON wheel_spins (user_id, day_key)",
            "CREATE INDEX IF NOT EXISTS idx_duels_status_expires ON duels (status, expires_at)",
        ]
        for sql in migrations:
            await conn.execute(text(sql))

    chat_task = asyncio.create_task(chat.chat_cleanup_loop())
    duel_task = asyncio.create_task(duels.duel_cleanup_loop())
    war_task = asyncio.create_task(clans.clan_war_cleanup_loop())
    try:
        yield
    finally:
        for task in (chat_task, duel_task, war_task):
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="GARAGE CLUB API", version="2.7.0", lifespan=lifespan)

os.makedirs("static/cars", exist_ok=True)
app.mount("/static", StaticFiles(directory="static"), name="static")

origins = os.getenv("CORS_ORIGINS", "*").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(garage.router)
app.include_router(market.router)
app.include_router(activities.router)
app.include_router(social.router)
app.include_router(chat.router)
app.include_router(duels.router)
app.include_router(payments.router)
app.include_router(promo_referrals.router)
app.include_router(clans.router)
app.include_router(games.router)
app.include_router(onboarding.router)


@app.get("/api/v1/health")
async def health():
    return {"status": "ok", "version": "2.6.0"}
