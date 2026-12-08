import asyncio
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from auth import decode_access_token, get_current_user
from database import SessionLocal, get_db
from game_logic import sanitize_chat_text
from models import ChatMessage, ChatReport, User, UserBlock
from schemas import ChatReportRequest

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1", tags=["chat"])

SLOWMODE_SECONDS = 5
CHAT_TTL_HOURS = int(os.getenv("CHAT_MESSAGE_TTL_HOURS", "24"))
CHAT_CLEANUP_INTERVAL_SECONDS = int(os.getenv("CHAT_CLEANUP_INTERVAL_SECONDS", "300"))


def _chat_cutoff() -> datetime:
    return datetime.now(timezone.utc) - timedelta(hours=CHAT_TTL_HOURS)


def _expires_at_iso(created_at: datetime) -> str:
    return (created_at + timedelta(hours=CHAT_TTL_HOURS)).isoformat()


async def cleanup_expired_chat_messages() -> int:
    cutoff = _chat_cutoff()
    async with SessionLocal() as db:
        expired_ids = select(ChatMessage.id).where(ChatMessage.created_at < cutoff)
        await db.execute(delete(ChatReport).where(ChatReport.message_id.in_(expired_ids)))
        res = await db.execute(delete(ChatMessage).where(ChatMessage.created_at < cutoff))
        await db.commit()
        return res.rowcount or 0


async def chat_cleanup_loop() -> None:
    while True:
        try:
            deleted = await cleanup_expired_chat_messages()
            if deleted:
                logger.info("Chat cleanup: deleted %d expired messages", deleted)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Chat cleanup failed")
        await asyncio.sleep(CHAT_CLEANUP_INTERVAL_SECONDS)


class ChatHub:
    def __init__(self):
        self.connections: dict[int, set[WebSocket]] = {}
        self.last_sent: dict[int, float] = {}

    async def connect(self, user_id: int, ws: WebSocket):
        await ws.accept()
        self.connections.setdefault(user_id, set()).add(ws)

    def disconnect(self, user_id: int, ws: WebSocket):
        if user_id in self.connections:
            self.connections[user_id].discard(ws)
            if not self.connections[user_id]:
                del self.connections[user_id]

    async def broadcast(self, payload: dict, sender_id: int | None = None, blocked_by_users: set[int] | None = None):
        skip = blocked_by_users or set()
        for uid, sockets in list(self.connections.items()):
            if sender_id and uid in skip:
                continue
            for ws in list(sockets):
                try:
                    await ws.send_json(payload)
                except Exception:
                    self.disconnect(uid, ws)

    async def send_to_users(self, user_ids: set[int], payload: dict):
        for uid in user_ids:
            sockets = self.connections.get(uid)
            if not sockets:
                continue
            for ws in list(sockets):
                try:
                    await ws.send_json(payload)
                except Exception:
                    self.disconnect(uid, ws)


hub = ChatHub()


@router.get("/chat/messages")
async def get_chat_history(
    limit: int = 50,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    blocked_ids = set(
        (await db.execute(select(UserBlock.blocked_id).where(UserBlock.blocker_id == user.id))).scalars().all()
    )
    cutoff = _chat_cutoff()
    rows = (
        await db.execute(
            select(ChatMessage, User)
            .outerjoin(User, User.id == ChatMessage.user_id)
            .where(
                ChatMessage.is_deleted.is_(False),
                ChatMessage.created_at >= cutoff,
            )
            .order_by(ChatMessage.id.desc())
            .limit(min(limit, 100))
        )
    ).all()

    out = []
    for msg, author in reversed(rows):
        if msg.user_id and msg.user_id in blocked_ids:
            continue
        out.append({
            "id": msg.id,
            "is_system": msg.is_system,
            "user_id": msg.user_id,
            "display_name": author.display_name if author else "GARAGE CLUB",
            "avatar_url": author.avatar_url if author else None,
            "content": msg.content,
            "created_at": msg.created_at.isoformat(),
            "expires_at": _expires_at_iso(msg.created_at),
        })
    return out


@router.post("/chat/messages/{message_id}/report")
async def report_chat_message(
    message_id: int,
    req: ChatReportRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    msg = (await db.execute(select(ChatMessage).where(ChatMessage.id == message_id))).scalar_one_or_none()
    if not msg or msg.is_system:
        raise HTTPException(404, "MESSAGE_NOT_FOUND")

    stmt = pg_insert(ChatReport).values(
        message_id=message_id, reporter_id=user.id, reason=req.reason
    ).on_conflict_do_nothing(index_elements=["message_id", "reporter_id"])
    await db.execute(stmt)
    await db.commit()
    return {"reported": True}


@router.websocket("/ws")
async def chat_websocket(ws: WebSocket, token: str | None = None, dev_telegram_id: int | None = None):
    async with SessionLocal() as db:
        if token:
            try:
                payload = decode_access_token(token)
                user = (await db.execute(select(User).where(User.id == int(payload["sub"])))).scalar_one_or_none()
            except HTTPException:
                await ws.close(code=4001)
                return
        elif dev_telegram_id:
            user = (await db.execute(select(User).where(User.telegram_id == dev_telegram_id))).scalar_one_or_none()
        else:
            await ws.close(code=4001)
            return

        if not user or user.account_banned:
            await ws.close(code=4003)
            return

    await hub.connect(user.id, ws)
    try:
        while True:
            data = await ws.receive_json()
            if data.get("type") != "chat.send":
                continue

            now_ts = time.monotonic()
            if now_ts - hub.last_sent.get(user.id, 0.0) < SLOWMODE_SECONDS:
                await ws.send_json({"type": "error", "code": "CHAT_SLOWMODE"})
                continue

            try:
                clean_text = sanitize_chat_text(str(data.get("text", "")))
            except ValueError as e:
                await ws.send_json({"type": "error", "code": str(e)})
                continue

            async with SessionLocal() as db:
                db_user = (await db.execute(select(User).where(User.id == user.id))).scalar_one()
                now = datetime.now(timezone.utc)
                if db_user.chat_banned_perm or (db_user.chat_muted_until and db_user.chat_muted_until > now):
                    await ws.send_json({"type": "error", "code": "CHAT_MUTED"})
                    continue

                msg = ChatMessage(user_id=db_user.id, is_system=False, content=clean_text)
                db.add(msg)
                await db.commit()
                await db.refresh(msg)

                blockers = set(
                    (await db.execute(select(UserBlock.blocker_id).where(UserBlock.blocked_id == db_user.id))).scalars().all()
                )

            hub.last_sent[user.id] = now_ts
            await hub.broadcast(
                {
                    "type": "chat.message",
                    "id": msg.id,
                    "is_system": False,
                    "user_id": db_user.id,
                    "display_name": db_user.display_name,
                    "avatar_url": db_user.avatar_url,
                    "content": msg.content,
                    "created_at": msg.created_at.isoformat(),
                    "expires_at": _expires_at_iso(msg.created_at),
                },
                sender_id=db_user.id,
                blocked_by_users=blockers,
            )
    except WebSocketDisconnect:
        hub.disconnect(user.id, ws)
