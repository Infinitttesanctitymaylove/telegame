import hashlib
import hmac
import json
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl
import jwt
from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from models import User

BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
JWT_SECRET = os.getenv("JWT_SECRET", "change-me-in-production")
JWT_TTL_HOURS = int(os.getenv("JWT_TTL_HOURS", "24"))
DEV_MODE = os.getenv("DEV_MODE", "1") == "1"


def verify_telegram_init_data(init_data: str, max_age_seconds: int = 86400) -> dict:
    if not BOT_TOKEN:
        raise HTTPException(500, "TELEGRAM_BOT_TOKEN_NOT_CONFIGURED")
    parsed = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = parsed.pop("hash", None)
    if not received_hash:
        raise HTTPException(401, "INVALID_INIT_DATA")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(parsed.items()))
    secret_key = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    expected_hash = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(expected_hash, received_hash):
        raise HTTPException(401, "INVALID_INIT_DATA_SIGNATURE")

    auth_date = int(parsed.get("auth_date", "0"))
    now_ts = int(datetime.now(timezone.utc).timestamp())
    if now_ts - auth_date > max_age_seconds:
        raise HTTPException(401, "INIT_DATA_EXPIRED")

    user_raw = parsed.get("user")
    if not user_raw:
        raise HTTPException(401, "MISSING_TELEGRAM_USER")
    return json.loads(user_raw)


def create_access_token(user_id: int, telegram_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "tg": telegram_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=JWT_TTL_HOURS)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_access_token(token: str) -> dict:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "INVALID_TOKEN")


async def get_current_user(
    authorization: str | None = Header(default=None),
    x_dev_telegram_id: int | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> User:
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        payload = decode_access_token(token)
        user_id = int(payload["sub"])
        user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
        if not user:
            raise HTTPException(401, "USER_NOT_FOUND")
        if user.account_banned:
            raise HTTPException(403, "ACCOUNT_BANNED")
        return user

    if DEV_MODE:
        tg_id = x_dev_telegram_id or 100001
        user = (await db.execute(select(User).where(User.telegram_id == tg_id))).scalar_one_or_none()
        if not user:
            user = User(telegram_id=tg_id, display_name=f"Player_{tg_id}")
            db.add(user)
            await db.commit()
            await db.refresh(user)
        if user.account_banned:
            raise HTTPException(403, "ACCOUNT_BANNED")
        return user

    raise HTTPException(401, "UNAUTHORIZED")
