import asyncio
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

import models  # noqa: F401
from database import Base, engine
from routers import activities, auth, chat, garage, market, payments, social


@asynccontextmanager
async def lifespan(_: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(
            text("CREATE INDEX IF NOT EXISTS idx_chat_messages_created_at ON chat_messages (created_at)")
        )
        await conn.execute(
            text("CREATE INDEX IF NOT EXISTS idx_wheel_spins_user_day ON wheel_spins (user_id, day_key)")
        )
    cleanup_task = asyncio.create_task(chat.chat_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()
        try:
            await cleanup_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="GARAGE CLUB API", version="2.2.0", lifespan=lifespan)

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
app.include_router(payments.router)


@app.get("/api/v1/health")
async def health():
    return {"status": "ok", "version": "2.2.0"}
