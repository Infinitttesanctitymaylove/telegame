from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from auth import get_current_user
from database import get_db
from models import (
    Follow, Friendship, GarageLike, Notification, User, UserBlock,
    UserCar, UserSeasonState
)
from schemas import PublicProfileOut
from services import (
    add_notification, get_active_season, get_or_create_season_state,
    increment_quest, is_blocked_between, to_car_out
)

router = APIRouter(prefix="/api/v1", tags=["social"])


@router.get("/users/{target_id}/profile", response_model=PublicProfileOut)
async def get_public_profile(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_id != user.id and await is_blocked_between(db, user.id, target_id):
        raise HTTPException(403, "USER_BLOCKED")

    target = (await db.execute(select(User).where(User.id == target_id))).scalar_one_or_none()
    if not target:
        raise HTTPException(404, "USER_NOT_FOUND")

    season = await get_active_season(db)
    target_uss = await get_or_create_season_state(db, target.id, season.id)

    if target_id != user.id:
        viewer_uss = await get_or_create_season_state(db, user.id, season.id)
        viewer_uss.season_garages_visited += 1
        await increment_quest(db, user.id, season.id, "weekly_visits", 1)

    showcase_cars = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.owner_id == target.id,
                UserCar.season_id == season.id,
                UserCar.is_archived.is_(False),
                UserCar.is_showcased.is_(True),
            )
        )
    ).scalars().all()

    friends_count = (
        await db.execute(
            select(func.count()).select_from(Friendship).where(
                Friendship.status == "ACCEPTED",
                or_(Friendship.user_a == target.id, Friendship.user_b == target.id),
            )
        )
    ).scalar_one()
    followers_count = (
        await db.execute(select(func.count()).select_from(Follow).where(Follow.target_id == target.id))
    ).scalar_one()

    is_self = target.id == user.id
    is_liked = False
    is_following = False
    friendship_status = "NONE"

    if not is_self:
        liked_row = (
            await db.execute(
                select(GarageLike).where(
                    GarageLike.liker_id == user.id,
                    GarageLike.target_id == target.id,
                    GarageLike.season_id == season.id,
                )
            )
        ).scalar_one_or_none()
        is_liked = liked_row is not None

        follow_row = (
            await db.execute(
                select(Follow).where(Follow.follower_id == user.id, Follow.target_id == target.id)
            )
        ).scalar_one_or_none()
        is_following = follow_row is not None

        ua, ub = sorted([user.id, target.id])
        fr_row = (
            await db.execute(select(Friendship).where(Friendship.user_a == ua, Friendship.user_b == ub))
        ).scalar_one_or_none()
        if fr_row:
            if fr_row.status == "ACCEPTED":
                friendship_status = "ACCEPTED"
            elif fr_row.requester_id == user.id:
                friendship_status = "PENDING_SENT"
            else:
                friendship_status = "PENDING_RECEIVED"

    await db.commit()
    return PublicProfileOut(
        user_id=target.id,
        display_name=target.display_name,
        avatar_url=target.avatar_url,
        season_level=min(30, target_uss.season_xp // 1000),
        has_premium_pass=target_uss.has_premium_pass,
        total_cv=target_uss.total_cv,
        season_likes_count=target_uss.season_likes_count,
        friends_count=friends_count,
        followers_count=followers_count,
        is_self=is_self,
        is_liked=is_liked,
        is_following=is_following,
        friendship_status=friendship_status,
        showcase=[to_car_out(c) for c in showcase_cars],
        created_at=target.created_at,
    )


@router.post("/users/{target_id}/like")
async def toggle_garage_like(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_id == user.id:
        raise HTTPException(400, "CANNOT_LIKE_SELF")
    if await is_blocked_between(db, user.id, target_id):
        raise HTTPException(403, "USER_BLOCKED")

    season = await get_active_season(db)
    target_uss = await get_or_create_season_state(db, target_id, season.id, lock=True)
    existing = (
        await db.execute(
            select(GarageLike).where(
                GarageLike.liker_id == user.id,
                GarageLike.target_id == target_id,
                GarageLike.season_id == season.id,
            )
        )
    ).scalar_one_or_none()

    if existing:
        await db.delete(existing)
        target_uss.season_likes_count = max(0, target_uss.season_likes_count - 1)
        liked = False
    else:
        db.add(GarageLike(liker_id=user.id, target_id=target_id, season_id=season.id))
        target_uss.season_likes_count += 1
        liked = True
        await add_notification(db, target_id, "GARAGE_LIKE", {"from_user_id": user.id, "from_name": user.display_name})

    await db.commit()
    return {"liked": liked, "season_likes_count": target_uss.season_likes_count}


@router.post("/users/{target_id}/follow")
async def follow_user(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_id == user.id:
        raise HTTPException(400, "CANNOT_FOLLOW_SELF")
    if await is_blocked_between(db, user.id, target_id):
        raise HTTPException(403, "USER_BLOCKED")

    existing = (
        await db.execute(select(Follow).where(Follow.follower_id == user.id, Follow.target_id == target_id))
    ).scalar_one_or_none()
    if not existing:
        db.add(Follow(follower_id=user.id, target_id=target_id))
        await add_notification(db, target_id, "NEW_FOLLOWER", {"from_user_id": user.id, "from_name": user.display_name})
        await db.commit()
    return {"following": True}


@router.delete("/users/{target_id}/follow")
async def unfollow_user(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await db.execute(delete(Follow).where(Follow.follower_id == user.id, Follow.target_id == target_id))
    await db.commit()
    return {"following": False}


@router.post("/users/{target_id}/friend-request")
async def friend_request(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_id == user.id:
        raise HTTPException(400, "CANNOT_FRIEND_SELF")
    if await is_blocked_between(db, user.id, target_id):
        raise HTTPException(403, "USER_BLOCKED")

    ua, ub = sorted([user.id, target_id])
    fr = (await db.execute(select(Friendship).where(Friendship.user_a == ua, Friendship.user_b == ub))).scalar_one_or_none()
    if not fr:
        db.add(Friendship(user_a=ua, user_b=ub, requester_id=user.id, status="PENDING"))
        await add_notification(db, target_id, "FRIEND_REQUEST", {"from_user_id": user.id, "from_name": user.display_name})
        await db.commit()
        return {"status": "PENDING"}

    if fr.status == "PENDING" and fr.requester_id != user.id:
        fr.status = "ACCEPTED"
        await add_notification(db, target_id, "FRIEND_ACCEPTED", {"from_user_id": user.id, "from_name": user.display_name})
        await db.commit()
        return {"status": "ACCEPTED"}

    return {"status": fr.status}


@router.post("/users/{target_id}/block")
async def block_user(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_id == user.id:
        raise HTTPException(400, "CANNOT_BLOCK_SELF")

    existing = (
        await db.execute(select(UserBlock).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == target_id))
    ).scalar_one_or_none()
    if not existing:
        db.add(UserBlock(blocker_id=user.id, blocked_id=target_id))

    # Full block removes friendship and mutual follows
    ua, ub = sorted([user.id, target_id])
    await db.execute(delete(Friendship).where(Friendship.user_a == ua, Friendship.user_b == ub))
    await db.execute(
        delete(Follow).where(
            or_(
                and_(Follow.follower_id == user.id, Follow.target_id == target_id),
                and_(Follow.follower_id == target_id, Follow.target_id == user.id),
            )
        )
    )
    await db.commit()
    return {"blocked": True}


@router.delete("/users/{target_id}/block")
async def unblock_user(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await db.execute(delete(UserBlock).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == target_id))
    await db.commit()
    return {"blocked": False}


@router.get("/leaderboards/{board_type}")
async def get_leaderboard(
    board_type: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if board_type not in ("cv", "likes"):
        raise HTTPException(400, "INVALID_LEADERBOARD_TYPE")

    season = await get_active_season(db)
    order_col = UserSeasonState.total_cv.desc() if board_type == "cv" else UserSeasonState.season_likes_count.desc()
    rows = (
        await db.execute(
            select(UserSeasonState, User)
            .join(User, User.id == UserSeasonState.user_id)
            .where(UserSeasonState.season_id == season.id)
            .order_by(order_col)
            .limit(100)
        )
    ).all()

    cars_map: dict[int, int] = {}
    if board_type == "cv" and rows:
        from sqlalchemy import func as _func
        from models import UserCar as _UserCar
        uids = [u.id for _, u in rows]
        c_rows = (
            await db.execute(
                select(_UserCar.owner_id, _func.count(_UserCar.id))
                .where(_UserCar.owner_id.in_(uids))
                .group_by(_UserCar.owner_id)
            )
        ).all()
        cars_map = {int(uid): int(cnt) for uid, cnt in c_rows}

    return {
        "season_number": season.number,
        "type": board_type,
        "top": [
            {
                "rank": idx + 1,
                "user_id": u.id,
                "display_name": u.display_name,
                "avatar_url": u.avatar_url,
                "value": uss.total_cv if board_type == "cv" else uss.season_likes_count,
                "cars_count": cars_map.get(u.id, 0) if board_type == "cv" else None,
            }
            for idx, (uss, u) in enumerate(rows)
        ],
    }


@router.get("/notifications")
async def get_notifications(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    items = (
        await db.execute(
            select(Notification)
            .where(Notification.user_id == user.id)
            .order_by(Notification.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [
        {
            "id": n.id,
            "type": n.type,
            "payload": n.payload,
            "is_read": n.is_read,
            "created_at": n.created_at,
        }
        for n in items
    ]


@router.post("/notifications/read")
async def mark_notifications_read(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    items = (
        await db.execute(
            select(Notification).where(Notification.user_id == user.id, Notification.is_read.is_(False))
        )
    ).scalars().all()
    for n in items:
        n.is_read = True
    await db.commit()
    return {"marked_read": len(items)}


@router.get("/users/{target_id}/garage")
async def get_user_tradeable_garage(
    target_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    from models import CarLockType
    if target_id != user.id and await is_blocked_between(db, user.id, target_id):
        raise HTTPException(403, "USER_BLOCKED")
    season = await get_active_season(db)
    cars = (
        await db.execute(
            select(UserCar)
            .options(selectinload(UserCar.model))
            .where(
                UserCar.owner_id == target_id,
                UserCar.season_id == season.id,
                UserCar.is_archived.is_(False),
                UserCar.lock_type == CarLockType.NONE,
            )
            .order_by(UserCar.acquired_at.desc())
        )
    ).scalars().all()
    return [to_car_out(c) for c in cars]


@router.get("/users/search")
async def search_users(
    q: str = "",
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    stmt = (
        select(User, UserSeasonState)
        .outerjoin(
            UserSeasonState,
            and_(UserSeasonState.user_id == User.id, UserSeasonState.season_id == season.id),
        )
        .where(User.id != user.id, User.account_banned.is_(False))
    )
    if q.strip():
        stmt = stmt.where(User.display_name.ilike(f"%{q.strip()}%"))
    rows = (await db.execute(stmt.order_by(User.id.asc()).limit(20))).all()
    return [
        {
            "user_id": u.id,
            "display_name": u.display_name,
            "total_cv": uss.total_cv if uss else 0,
            "season_level": min(30, (uss.season_xp // 1000)) if uss else 0,
        }
        for u, uss in rows
    ]
