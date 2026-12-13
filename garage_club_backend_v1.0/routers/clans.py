import asyncio
from datetime import datetime, timedelta, timezone
import os
import re
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import SessionLocal, get_db
from models import CarModel, CarRarity, CurrencyLedger, User, UserCar, UserQuestProgress
from models_v12 import (
    Clan,
    ClanChestClaim,
    ClanLog,
    ClanMember,
    ClanMessage,
    ClanWar,
    ClanWarParticipant,
)
from services import (
    DAILY_QUESTS,
    current_daily_key,
    get_active_season,
    get_or_create_season_state,
)

router = APIRouter(prefix="/api/v1/clans", tags=["clans"])

BOT_USERNAME = os.getenv("TELEGRAM_BOT_USERNAME", "GarageClubGamingBot")
CLAN_CREATE_COST = 50_000
CLAN_MAX_LEVEL = 10
WAR_DURATION_HOURS = 48
WAR_MIN_POINTS_FOR_REWARD = 50
DAILY_ACTIVE_QUESTS_REQUIRED = 3

TAG_RE = re.compile(r"^[A-Z0-9]{2,6}$")

# Level -> (max_members, xp_to_next, win_cash, win_energy)
CLAN_LEVELS: dict[int, tuple[int, int, int, int]] = {
    1: (10, 500, 25_000, 30),
    2: (12, 800, 30_000, 35),
    3: (14, 1_200, 35_000, 40),
    4: (16, 1_800, 45_000, 50),
    5: (18, 2_500, 55_000, 60),
    6: (20, 3_500, 65_000, 70),
    7: (22, 5_000, 75_000, 80),
    8: (24, 7_000, 90_000, 95),
    9: (26, 10_000, 105_000, 110),
    10: (30, 0, 120_000, 120),
}

WAR_LOSE_CASH = 10_000
WAR_LOSE_ENERGY = 10

CHEST_TIERS: list[dict] = [
    {"tier": 3, "energy": 15, "cash": 5_000},
    {"tier": 5, "energy": 25, "cash": 10_000},
    {"tier": 10, "energy": 40, "cash": 20_000},
    {"tier": 15, "energy": 55, "cash": 35_000},
    {"tier": 20, "energy": 75, "cash": 55_000},
    {"tier": 25, "energy": 100, "cash": 100_000},
]

RARITY_WAR_POINTS: dict[CarRarity, int] = {
    CarRarity.Common: 10,
    CarRarity.Uncommon: 15,
    CarRarity.Rare: 25,
    CarRarity.Epic: 40,
    CarRarity.Legendary: 70,
    CarRarity.Mythic: 120,
    CarRarity.Secret: 200,
}

WAR_TASKS_INFO = [
    {"title": "Открытие контейнеров", "desc": "Common +10 · Rare +25 · Epic +40 · Leg +70 · Mythic +120"},
    {"title": "Дневные задания", "desc": "+35 очков за каждое забранное дневное задание"},
    {"title": "Крафт и мини-игры", "desc": "+30 очков за машину из крафта или мини-игры"},
    {"title": "Взнос в казну клана", "desc": "+10 очков за каждые $10 000 взноса (макс. +150 за войну)"},
]


class ClanCreateRequest(BaseModel):
    name: str = Field(..., min_length=3, max_length=32)
    tag: str = Field(..., min_length=2, max_length=6)
    description: str = Field("", max_length=160)


class ClanDonateRequest(BaseModel):
    amount: int = Field(..., ge=5_000, le=500_000)


class ClanRoleRequest(BaseModel):
    role: str = Field(..., pattern="^(OFFICER|MEMBER)$")


class ClanChatRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=300)


def _lvl_info(level: int) -> tuple[int, int, int, int]:
    lvl = max(1, min(CLAN_MAX_LEVEL, int(level)))
    return CLAN_LEVELS[lvl]


async def _add_log(db: AsyncSession, clan_id: int, event_type: str, text: str) -> None:
    db.add(ClanLog(clan_id=clan_id, event_type=event_type, text=text[:240]))


async def _get_season_cv_map(
    db: AsyncSession, season_id: int, user_ids: list[int], uss_cls
) -> dict[int, int]:
    if not user_ids:
        return {}
    rows = (
        await db.execute(
            select(uss_cls.user_id, uss_cls.total_cv).where(
                uss_cls.season_id == season_id,
                uss_cls.user_id.in_(user_ids),
            )
        )
    ).all()
    return {int(uid): int(cv or 0) for uid, cv in rows}


async def _get_active_today_map(
    db: AsyncSession, season_id: int, user_ids: list[int], now: datetime
) -> dict[int, int]:
    if not user_ids:
        return {}
    day_key = current_daily_key(now)
    daily_codes = list(DAILY_QUESTS.keys())
    rows = (
        await db.execute(
            select(UserQuestProgress.user_id, func.count(UserQuestProgress.id))
            .where(
                UserQuestProgress.season_id == season_id,
                UserQuestProgress.user_id.in_(user_ids),
                UserQuestProgress.period_key == day_key,
                UserQuestProgress.quest_code.in_(daily_codes),
                UserQuestProgress.claimed == True,  # noqa: E712
            )
            .group_by(UserQuestProgress.user_id)
        )
    ).all()
    return {int(uid): int(cnt) for uid, cnt in rows}


def _war_day_keys(start_dt: datetime, end_dt: datetime) -> list[str]:
    keys: set[str] = set()
    cur = start_dt
    while cur <= end_dt + timedelta(hours=1):
        keys.add(current_daily_key(cur))
        cur += timedelta(hours=12)
    keys.add(current_daily_key(end_dt))
    return list(keys)


async def _compute_user_war_points(
    db: AsyncSession,
    season_id: int,
    user_ids: list[int],
    start_dt: datetime,
    end_dt: datetime,
) -> dict[int, int]:
    if not user_ids:
        return {}

    pts: dict[int, int] = {uid: 0 for uid in user_ids}

    # 1. Containers, craft, minigames cars acquired during war
    car_rows = (
        await db.execute(
            select(UserCar.owner_id, UserCar.acquired_via, CarModel.rarity)
            .join(CarModel, UserCar.model_id == CarModel.id)
            .where(
                UserCar.owner_id.in_(user_ids),
                UserCar.acquired_at >= start_dt,
                UserCar.acquired_at <= end_dt,
                UserCar.acquired_via.in_(["CONTAINER", "CONTAINER_ENERGY", "CRAFT", "MINIGAME"]),
            )
        )
    ).all()
    for uid, via, rarity in car_rows:
        uid_i = int(uid)
        if via in ("CONTAINER", "CONTAINER_ENERGY"):
            pts[uid_i] = pts.get(uid_i, 0) + RARITY_WAR_POINTS.get(rarity, 10)
        else:
            pts[uid_i] = pts.get(uid_i, 0) + 30

    # 2. Claimed daily quests in war period
    day_keys = _war_day_keys(start_dt, end_dt)
    daily_codes = list(DAILY_QUESTS.keys())
    quest_rows = (
        await db.execute(
            select(UserQuestProgress.user_id, func.count(UserQuestProgress.id))
            .where(
                UserQuestProgress.season_id == season_id,
                UserQuestProgress.user_id.in_(user_ids),
                UserQuestProgress.period_key.in_(day_keys),
                UserQuestProgress.quest_code.in_(daily_codes),
                UserQuestProgress.claimed == True,  # noqa: E712
            )
            .group_by(UserQuestProgress.user_id)
        )
    ).all()
    for uid, cnt in quest_rows:
        uid_i = int(uid)
        pts[uid_i] = pts.get(uid_i, 0) + int(cnt) * 35

    # 3. Clan donations during war (capped at 150 pts per user per war)
    donate_rows = (
        await db.execute(
            select(CurrencyLedger.user_id, func.sum(-CurrencyLedger.delta))
            .where(
                CurrencyLedger.user_id.in_(user_ids),
                CurrencyLedger.reason == "CLAN_DONATE",
                CurrencyLedger.created_at >= start_dt,
                CurrencyLedger.created_at <= end_dt,
            )
            .group_by(CurrencyLedger.user_id)
        )
    ).all()
    for uid, total_donated in donate_rows:
        uid_i = int(uid)
        bonus = min(150, int((total_donated or 0) // 1_000))
        pts[uid_i] = pts.get(uid_i, 0) + bonus

    return pts


async def _sync_and_maybe_finish_war(
    db: AsyncSession, war: ClanWar, season_id: int, now: datetime
) -> None:
    if war.status != "ACTIVE" or not war.started_at or not war.ends_at or not war.clan2_id:
        return

    calc_end = min(now, war.ends_at)
    m1_ids = [
        int(x)
        for x in (
            await db.execute(select(ClanMember.user_id).where(ClanMember.clan_id == war.clan1_id))
        )
        .scalars()
        .all()
    ]
    m2_ids = [
        int(x)
        for x in (
            await db.execute(select(ClanMember.user_id).where(ClanMember.clan_id == war.clan2_id))
        )
        .scalars()
        .all()
    ]

    all_ids = list(set(m1_ids + m2_ids))
    pts_map = await _compute_user_war_points(db, season_id, all_ids, war.started_at, calc_end)

    war.clan1_score = sum(pts_map.get(uid, 0) for uid in m1_ids)
    war.clan2_score = sum(pts_map.get(uid, 0) for uid in m2_ids)

    existing_parts = {
        p.user_id: p
        for p in (
            await db.execute(select(ClanWarParticipant).where(ClanWarParticipant.war_id == war.id))
        )
        .scalars()
        .all()
    }

    for cid, uids in ((war.clan1_id, m1_ids), (war.clan2_id, m2_ids)):
        for uid in uids:
            score = pts_map.get(uid, 0)
            part = existing_parts.get(uid)
            if part:
                part.points = score
            elif score > 0 or now >= war.ends_at:
                db.add(
                    ClanWarParticipant(
                        war_id=war.id,
                        clan_id=cid,
                        user_id=uid,
                        points=score,
                        reward_claimed=False,
                    )
                )

    if now >= war.ends_at:
        war.status = "FINISHED"
        c1 = (await db.execute(select(Clan).where(Clan.id == war.clan1_id).with_for_update())).scalar_one_or_none()
        c2 = (await db.execute(select(Clan).where(Clan.id == war.clan2_id).with_for_update())).scalar_one_or_none()

        # Accumulate total war points onto members
        for uid, score in pts_map.items():
            if score > 0:
                mem = (
                    await db.execute(select(ClanMember).where(ClanMember.user_id == uid))
                ).scalar_one_or_none()
                if mem:
                    mem.war_points_total += score

        if war.clan1_score > war.clan2_score:
            war.winner_clan_id = war.clan1_id
            if c1:
                c1.wins += 1
                if c1.level < CLAN_MAX_LEVEL:
                    c1.level += 1
                await _add_log(
                    db,
                    c1.id,
                    "WAR_WIN",
                    f"Победа в битве против [{c2.tag if c2 else '?'}] ({war.clan1_score}:{war.clan2_score})! Уровень клана: {c1.level}",
                )
            if c2:
                c2.losses += 1
                await _add_log(
                    db,
                    c2.id,
                    "WAR_LOSS",
                    f"Поражение в битве против [{c1.tag if c1 else '?'}] ({war.clan2_score}:{war.clan1_score})",
                )
        elif war.clan2_score > war.clan1_score:
            war.winner_clan_id = war.clan2_id
            if c2:
                c2.wins += 1
                if c2.level < CLAN_MAX_LEVEL:
                    c2.level += 1
                await _add_log(
                    db,
                    c2.id,
                    "WAR_WIN",
                    f"Победа в битве против [{c1.tag if c1 else '?'}] ({war.clan2_score}:{war.clan1_score})! Уровень клана: {c2.level}",
                )
            if c1:
                c1.losses += 1
                await _add_log(
                    db,
                    c1.id,
                    "WAR_LOSS",
                    f"Поражение в битве против [{c2.tag if c2 else '?'}] ({war.clan1_score}:{war.clan2_score})",
                )
        else:
            war.winner_clan_id = None
            if c1:
                await _add_log(db, c1.id, "WAR_DRAW", f"Ничья в битве кланов ({war.clan1_score}:{war.clan2_score})")
            if c2:
                await _add_log(db, c2.id, "WAR_DRAW", f"Ничья в битве кланов ({war.clan2_score}:{war.clan1_score})")


async def clan_war_cleanup_loop():
    while True:
        try:
            await asyncio.sleep(60)
            now = datetime.now(timezone.utc)
            async with SessionLocal() as db:
                season = await get_active_season(db)
                expired = (
                    await db.execute(
                        select(ClanWar).where(
                            ClanWar.status == "ACTIVE",
                            ClanWar.ends_at <= now,
                        )
                    )
                ).scalars().all()
                for war in expired:
                    await _sync_and_maybe_finish_war(db, war, season.id, now)
                if expired:
                    await db.commit()
        except asyncio.CancelledError:
            break
        except Exception:
            await asyncio.sleep(10)


async def _get_latest_clan_war(db: AsyncSession, clan_id: int) -> ClanWar | None:
    return (
        await db.execute(
            select(ClanWar)
            .where(or_(ClanWar.clan1_id == clan_id, ClanWar.clan2_id == clan_id))
            .order_by(ClanWar.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


@router.get("/me")
async def get_my_clan(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()

    if not membership:
        return {"clan": None, "create_cost": CLAN_CREATE_COST, "badge_count": 0}

    membership.last_seen_at = now
    clan = (
        await db.execute(select(Clan).where(Clan.id == membership.clan_id))
    ).scalar_one_or_none()
    if not clan:
        return {"clan": None, "create_cost": CLAN_CREATE_COST, "badge_count": 0}

    season = await get_active_season(db)
    my_uss = await get_or_create_season_state(db, user.id, season.id)
    uss_cls = type(my_uss)

    # Active / latest war
    war = await _get_latest_clan_war(db, clan.id)
    if war and war.status == "ACTIVE":
        await _sync_and_maybe_finish_war(db, war, season.id, now)

    # All members of this clan
    member_rows = (
        await db.execute(
            select(ClanMember, User)
            .join(User, ClanMember.user_id == User.id)
            .where(ClanMember.clan_id == clan.id)
        )
    ).all()
    user_ids = [u.id for _, u in member_rows]
    cv_map = await _get_season_cv_map(db, season.id, user_ids, uss_cls)
    daily_q_map = await _get_active_today_map(db, season.id, user_ids, now)

    # Compute clan rank among all clans
    all_clans = (await db.execute(select(Clan.id))).scalars().all()
    all_mems = (await db.execute(select(ClanMember.clan_id, ClanMember.user_id))).all()
    all_uids = [int(uid) for _, uid in all_mems]
    all_cv_map = await _get_season_cv_map(db, season.id, all_uids, uss_cls)
    clan_cv_totals: dict[int, int] = {cid: 0 for cid in all_clans}
    for cid, uid in all_mems:
        clan_cv_totals[cid] = clan_cv_totals.get(cid, 0) + all_cv_map.get(int(uid), 0)
    ranked_ids = sorted(clan_cv_totals.keys(), key=lambda cid: (-clan_cv_totals[cid], cid))
    rank = ranked_ids.index(clan.id) + 1 if clan.id in ranked_ids else 1

    # Unread chat count
    unread_chat = (
        await db.execute(
            select(func.count(ClanMessage.id)).where(
                ClanMessage.clan_id == clan.id,
                ClanMessage.id > membership.last_chat_read_id,
                ClanMessage.user_id != user.id,
            )
        )
    ).scalar_one()

    # War summary + claimable reward check
    war_summary = None
    war_reward_claimable = False
    if war:
        opp_id = war.clan2_id if war.clan1_id == clan.id else war.clan1_id
        opp_clan = None
        if opp_id:
            opp_clan = (await db.execute(select(Clan).where(Clan.id == opp_id))).scalar_one_or_none()
        my_score = war.clan1_score if war.clan1_id == clan.id else war.clan2_score
        opp_score = war.clan2_score if war.clan1_id == clan.id else war.clan1_score

        if war.status == "FINISHED":
            my_part = (
                await db.execute(
                    select(ClanWarParticipant).where(
                        ClanWarParticipant.war_id == war.id,
                        ClanWarParticipant.user_id == user.id,
                    )
                )
            ).scalar_one_or_none()
            if my_part and not my_part.reward_claimed and my_part.points >= WAR_MIN_POINTS_FOR_REWARD:
                war_reward_claimable = True

        war_summary = {
            "id": war.id,
            "status": war.status,
            "my_score": my_score,
            "opp_score": opp_score,
            "opponent_name": opp_clan.name if opp_clan else None,
            "opponent_tag": opp_clan.tag if opp_clan else None,
            "winner_clan_id": war.winner_clan_id,
            "is_winner": war.winner_clan_id == clan.id,
            "ends_at": war.ends_at.isoformat() if war.ends_at else None,
            "reward_claimable": war_reward_claimable,
        }

    # Daily chest
    day_key = current_daily_key(now)
    active_today_count = sum(
        1 for uid in user_ids if daily_q_map.get(uid, 0) >= DAILY_ACTIVE_QUESTS_REQUIRED
    )
    my_daily_claimed = daily_q_map.get(user.id, 0)
    me_active_today = my_daily_claimed >= DAILY_ACTIVE_QUESTS_REQUIRED

    claimed_tiers = set(
        (
            await db.execute(
                select(ClanChestClaim.tier).where(
                    ClanChestClaim.user_id == user.id,
                    ClanChestClaim.day_key == day_key,
                )
            )
        )
        .scalars()
        .all()
    )

    chest_claimable_count = 0
    chest_items = []
    for t in CHEST_TIERS:
        unlocked = active_today_count >= t["tier"]
        claimed = t["tier"] in claimed_tiers
        can_claim = unlocked and me_active_today and not claimed
        if can_claim:
            chest_claimable_count += 1
        chest_items.append(
            {
                "tier": t["tier"],
                "energy": t["energy"],
                "cash": t["cash"],
                "unlocked": unlocked,
                "claimed": claimed,
                "can_claim": can_claim,
                "remaining": max(0, t["tier"] - active_today_count),
            }
        )

    # Members list
    online_cutoff = now - timedelta(minutes=5)
    members = []
    total_cv = 0
    for m, u in member_rows:
        u_cv = cv_map.get(u.id, 0)
        total_cv += u_cv
        members.append(
            {
                "user_id": u.id,
                "display_name": u.display_name,
                "avatar_url": u.avatar_url,
                "profile_level": u.profile_level,
                "role": m.role,
                "total_cv": u_cv,
                "war_points": m.war_points_total,
                "donated_total": m.donated_total,
                "is_online": bool(m.last_seen_at and m.last_seen_at >= online_cutoff),
                "is_active_today": daily_q_map.get(u.id, 0) >= DAILY_ACTIVE_QUESTS_REQUIRED,
            }
        )

    max_members, xp_to_next, win_cash, win_energy = _lvl_info(clan.level)
    can_upgrade = clan.level < CLAN_MAX_LEVEL and xp_to_next > 0 and clan.xp >= xp_to_next

    await db.commit()

    badge_count = chest_claimable_count + (1 if war_reward_claimable else 0) + (1 if can_upgrade else 0)

    return {
        "create_cost": CLAN_CREATE_COST,
        "badge_count": badge_count,
        "clan": {
            "id": clan.id,
            "name": clan.name,
            "tag": clan.tag,
            "description": clan.description,
            "is_open": clan.is_open,
            "level": clan.level,
            "max_level": CLAN_MAX_LEVEL,
            "xp": clan.xp,
            "xp_to_next": xp_to_next,
            "can_upgrade": can_upgrade,
            "max_members": max_members,
            "member_count": len(members),
            "active_today": active_today_count,
            "rank": rank,
            "total_cv": total_cv,
            "wins": clan.wins,
            "losses": clan.losses,
            "my_role": membership.role,
            "unread_chat": int(unread_chat),
            "invite_link": f"https://t.me/{BOT_USERNAME}?startapp=clan_{clan.id}",
            "war_reward_preview": {"cash": win_cash, "energy": win_energy},
            "war": war_summary,
            "daily_chest": {
                "active_today": active_today_count,
                "member_count": len(members),
                "my_quests_done": my_daily_claimed,
                "required_quests": DAILY_ACTIVE_QUESTS_REQUIRED,
                "me_active": me_active_today,
                "tiers": chest_items,
            },
            "members": members,
        },
    }


@router.get("/top")
async def get_clans_top(
    q: str = Query(default="", max_length=32),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    season = await get_active_season(db)
    my_uss = await get_or_create_season_state(db, user.id, season.id)
    uss_cls = type(my_uss)

    stmt = select(Clan)
    search = q.strip()
    if search:
        like = f"%{search}%"
        stmt = stmt.where((Clan.name.ilike(like)) | (Clan.tag.ilike(like)))

    clans = (await db.execute(stmt)).scalars().all()
    if not clans:
        return {"clans": []}

    clan_ids = [c.id for c in clans]
    all_members = (
        await db.execute(
            select(ClanMember.clan_id, ClanMember.user_id).where(ClanMember.clan_id.in_(clan_ids))
        )
    ).all()
    cv_map = await _get_season_cv_map(db, season.id, [int(u) for _, u in all_members], uss_cls)

    count_map: dict[int, int] = {}
    clan_cv_map: dict[int, int] = {}
    for cid, uid in all_members:
        count_map[cid] = count_map.get(cid, 0) + 1
        clan_cv_map[cid] = clan_cv_map.get(cid, 0) + cv_map.get(int(uid), 0)

    items = []
    for c in clans:
        max_m, _, _, _ = _lvl_info(c.level)
        items.append(
            {
                "id": c.id,
                "name": c.name,
                "tag": c.tag,
                "description": c.description,
                "level": c.level,
                "wins": c.wins,
                "member_count": count_map.get(c.id, 0),
                "max_members": max_m,
                "total_cv": clan_cv_map.get(c.id, 0),
            }
        )
    items.sort(key=lambda x: (-x["total_cv"], -x["level"], -x["member_count"], x["id"]))
    return {"clans": items[:50]}


@router.post("/create")
async def create_clan(
    req: ClanCreateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    name = req.name.strip()
    tag = req.tag.strip().upper()
    desc = req.description.strip()

    if len(name) < 3:
        raise HTTPException(400, "Название клана от 3 символов")
    if not TAG_RE.match(tag):
        raise HTTPException(400, "Тег: 2–6 латинских букв или цифр")

    if (await db.execute(select(ClanMember.id).where(ClanMember.user_id == user.id))).scalar_one_or_none():
        raise HTTPException(400, "Вы уже состоите в клане")

    dup = (
        await db.execute(
            select(Clan.id).where((func.lower(Clan.name) == name.lower()) | (Clan.tag == tag))
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(400, "Клан с таким названием или тегом уже существует")

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    if uss.balance < CLAN_CREATE_COST:
        raise HTTPException(400, f"Недостаточно средств (нужно ${CLAN_CREATE_COST:,})")

    uss.balance -= CLAN_CREATE_COST
    clan = Clan(name=name, tag=tag, description=desc, owner_id=user.id, level=1, xp=0, is_open=True)
    db.add(clan)
    await db.flush()

    db.add(ClanMember(clan_id=clan.id, user_id=user.id, role="LEADER"))
    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=-CLAN_CREATE_COST,
            balance_after=uss.balance,
            reason="CLAN_CREATE",
            ref_id=str(clan.id),
        )
    )
    await _add_log(db, clan.id, "CREATE", f"{user.display_name} основал клан [{tag}] {name}")
    await db.commit()
    return {"id": clan.id, "name": clan.name, "tag": clan.tag, "new_balance": uss.balance}


@router.post("/{clan_id}/join")
async def join_clan(
    clan_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if (await db.execute(select(ClanMember.id).where(ClanMember.user_id == user.id))).scalar_one_or_none():
        raise HTTPException(400, "Вы уже состоите в клане")

    clan = (await db.execute(select(Clan).where(Clan.id == clan_id).with_for_update())).scalar_one_or_none()
    if not clan:
        raise HTTPException(404, "Клан не найден")

    max_m, _, _, _ = _lvl_info(clan.level)
    count = (
        await db.execute(select(func.count(ClanMember.id)).where(ClanMember.clan_id == clan.id))
    ).scalar_one()
    if count >= max_m:
        raise HTTPException(400, "В клане нет свободных мест")

    db.add(ClanMember(clan_id=clan.id, user_id=user.id, role="MEMBER"))
    await _add_log(db, clan.id, "JOIN", f"{user.display_name} вступил в клан")
    await db.commit()
    return {"joined": True, "clan_id": clan.id, "clan_name": clan.name}


@router.post("/leave")
async def leave_clan(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id).with_for_update())
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    clan = (await db.execute(select(Clan).where(Clan.id == membership.clan_id).with_for_update())).scalar_one_or_none()

    if membership.role == "LEADER" and clan:
        others = (
            await db.execute(
                select(ClanMember)
                .where(ClanMember.clan_id == clan.id, ClanMember.user_id != user.id)
                .order_by(ClanMember.joined_at.asc())
            )
        ).scalars().all()
        if others:
            officers = [m for m in others if m.role == "OFFICER"]
            successor = officers[0] if officers else others[0]
            successor.role = "LEADER"
            clan.owner_id = successor.user_id
            await db.delete(membership)
            await _add_log(db, clan.id, "LEAVE", f"{user.display_name} покинул клан и передал лидерство")
        else:
            await db.delete(membership)
            await db.delete(clan)
    else:
        cid = membership.clan_id
        await db.delete(membership)
        await _add_log(db, cid, "LEAVE", f"{user.display_name} покинул клан")

    await db.commit()
    return {"left": True}


@router.post("/donate")
async def donate_to_clan(
    req: ClanDonateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id).with_for_update())
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    clan = (await db.execute(select(Clan).where(Clan.id == membership.clan_id).with_for_update())).scalar_one()
    if clan.level >= CLAN_MAX_LEVEL:
        raise HTTPException(400, "Клан уже достиг максимального 10 уровня")

    season = await get_active_season(db)
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    if uss.balance < req.amount:
        raise HTTPException(400, "Недостаточно средств")

    xp_gain = max(1, req.amount // 100)
    uss.balance -= req.amount
    clan.xp += xp_gain
    membership.donated_total += req.amount

    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=-req.amount,
            balance_after=uss.balance,
            reason="CLAN_DONATE",
            ref_id=str(clan.id),
        )
    )
    await _add_log(db, clan.id, "DONATE", f"{user.display_name} внёс ${req.amount:,} (+{xp_gain} опыта)")
    await db.commit()
    return {"xp_gained": xp_gain, "clan_xp": clan.xp, "new_balance": uss.balance}


@router.post("/upgrade")
async def upgrade_clan(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    clan = (await db.execute(select(Clan).where(Clan.id == membership.clan_id).with_for_update())).scalar_one()
    if clan.level >= CLAN_MAX_LEVEL:
        raise HTTPException(400, "Клан уже на максимальном 10 уровне")

    _, xp_need, _, _ = _lvl_info(clan.level)
    if clan.xp < xp_need:
        raise HTTPException(400, f"Недостаточно опыта ({clan.xp}/{xp_need})")

    clan.xp -= xp_need
    clan.level += 1
    await _add_log(db, clan.id, "UPGRADE", f"Клан улучшен до {clan.level} уровня!")
    await db.commit()
    return {"level": clan.level, "xp": clan.xp}


@router.post("/chest/{tier}/claim")
async def claim_daily_chest(
    tier: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tier_cfg = next((t for t in CHEST_TIERS if t["tier"] == tier), None)
    if not tier_cfg:
        raise HTTPException(404, "Сундук не найден")

    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    now = datetime.now(timezone.utc)
    day_key = current_daily_key(now)
    season = await get_active_season(db)

    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    already = (
        await db.execute(
            select(ClanChestClaim.id).where(
                ClanChestClaim.user_id == user.id,
                ClanChestClaim.day_key == day_key,
                ClanChestClaim.tier == tier,
            )
        )
    ).scalar_one_or_none()
    if already is not None:
        raise HTTPException(400, "Этот сундук сегодня уже забран")

    member_ids = [
        int(x)
        for x in (
            await db.execute(select(ClanMember.user_id).where(ClanMember.clan_id == membership.clan_id))
        )
        .scalars()
        .all()
    ]
    daily_q_map = await _get_active_today_map(db, season.id, member_ids, now)
    if daily_q_map.get(user.id, 0) < DAILY_ACTIVE_QUESTS_REQUIRED:
        raise HTTPException(400, f"Выполните и заберите {DAILY_ACTIVE_QUESTS_REQUIRED} дневных задания, чтобы стать активным")

    active_today = sum(1 for uid in member_ids if daily_q_map.get(uid, 0) >= DAILY_ACTIVE_QUESTS_REQUIRED)
    if active_today < tier:
        raise HTTPException(400, f"Нужно {tier} активных участников (сейчас {active_today})")

    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)
    uss.balance += tier_cfg["cash"]
    db_user.energy += tier_cfg["energy"]

    db.add(ClanChestClaim(clan_id=membership.clan_id, user_id=user.id, day_key=day_key, tier=tier))
    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=tier_cfg["cash"],
            balance_after=uss.balance,
            reason="CLAN_CHEST",
            ref_id=f"{tier}:{day_key}",
        )
    )
    await db.commit()
    return {
        "tier": tier,
        "cash": tier_cfg["cash"],
        "energy": tier_cfg["energy"],
        "new_balance": uss.balance,
        "new_energy": db_user.energy,
    }


@router.get("/war")
async def get_clan_war(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    clan = (await db.execute(select(Clan).where(Clan.id == membership.clan_id))).scalar_one()
    season = await get_active_season(db)
    war = await _get_latest_clan_war(db, clan.id)

    if war and war.status == "ACTIVE":
        await _sync_and_maybe_finish_war(db, war, season.id, now)
        await db.commit()

    _, _, win_cash, win_energy = _lvl_info(clan.level)
    if not war:
        return {
            "war": None,
            "my_role": membership.role,
            "tasks": WAR_TASKS_INFO,
            "reward_win": {"cash": win_cash, "energy": win_energy},
            "reward_lose": {"cash": WAR_LOSE_CASH, "energy": WAR_LOSE_ENERGY},
            "min_points": WAR_MIN_POINTS_FOR_REWARD,
        }

    c1 = (await db.execute(select(Clan).where(Clan.id == war.clan1_id))).scalar_one_or_none()
    c2 = (await db.execute(select(Clan).where(Clan.id == war.clan2_id))).scalar_one_or_none() if war.clan2_id else None

    part_rows = (
        await db.execute(
            select(ClanWarParticipant, User)
            .join(User, ClanWarParticipant.user_id == User.id)
            .where(ClanWarParticipant.war_id == war.id, ClanWarParticipant.clan_id == clan.id)
            .order_by(ClanWarParticipant.points.desc())
        )
    ).all()

    my_part = next((p for p, _ in part_rows if p.user_id == user.id), None)
    can_claim = bool(
        war.status == "FINISHED"
        and my_part
        and not my_part.reward_claimed
        and my_part.points >= WAR_MIN_POINTS_FOR_REWARD
    )

    is_c1 = war.clan1_id == clan.id
    return {
        "my_role": membership.role,
        "tasks": WAR_TASKS_INFO,
        "reward_win": {"cash": win_cash, "energy": win_energy},
        "reward_lose": {"cash": WAR_LOSE_CASH, "energy": WAR_LOSE_ENERGY},
        "min_points": WAR_MIN_POINTS_FOR_REWARD,
        "war": {
            "id": war.id,
            "status": war.status,
            "my_clan": {
                "id": clan.id,
                "name": clan.name,
                "tag": clan.tag,
                "level": clan.level,
                "score": war.clan1_score if is_c1 else war.clan2_score,
            },
            "opponent": {
                "id": (c2.id if is_c1 else c1.id),
                "name": (c2.name if is_c1 else c1.name),
                "tag": (c2.tag if is_c1 else c1.tag),
                "level": (c2.level if is_c1 else c1.level),
                "score": war.clan2_score if is_c1 else war.clan1_score,
            }
            if (c2 if is_c1 else c1)
            else None,
            "winner_clan_id": war.winner_clan_id,
            "is_winner": war.winner_clan_id == clan.id,
            "started_at": war.started_at.isoformat() if war.started_at else None,
            "ends_at": war.ends_at.isoformat() if war.ends_at else None,
            "my_points": my_part.points if my_part else 0,
            "reward_claimed": my_part.reward_claimed if my_part else False,
            "can_claim": can_claim,
            "participants": [
                {
                    "user_id": u.id,
                    "display_name": u.display_name,
                    "points": p.points,
                }
                for p, u in part_rows
            ],
        },
    }


@router.post("/war/start")
async def start_clan_war(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership or membership.role not in ("LEADER", "OFFICER"):
        raise HTTPException(403, "Начать битву может только глава или офицер клана")

    clan_id = membership.clan_id
    active = (
        await db.execute(
            select(ClanWar).where(
                or_(ClanWar.clan1_id == clan_id, ClanWar.clan2_id == clan_id),
                ClanWar.status.in_(["SEARCHING", "ACTIVE"]),
            )
        )
    ).scalar_one_or_none()
    if active:
        raise HTTPException(400, "Клан уже участвует в битве или ищет соперника")

    # Try to match with another searching clan
    waiting = (
        await db.execute(
            select(ClanWar)
            .where(ClanWar.status == "SEARCHING", ClanWar.clan1_id != clan_id)
            .order_by(ClanWar.created_at.asc())
            .with_for_update()
            .limit(1)
        )
    ).scalar_one_or_none()

    if waiting:
        waiting.clan2_id = clan_id
        waiting.status = "ACTIVE"
        waiting.started_at = now
        waiting.ends_at = now + timedelta(hours=WAR_DURATION_HOURS)

        c1 = (await db.execute(select(Clan).where(Clan.id == waiting.clan1_id))).scalar_one()
        c2 = (await db.execute(select(Clan).where(Clan.id == clan_id))).scalar_one()
        await _add_log(db, c1.id, "WAR_START", f"Началась битва кланов против [{c2.tag}] {c2.name} (48ч)!")
        await _add_log(db, c2.id, "WAR_START", f"Началась битва кланов против [{c1.tag}] {c1.name} (48ч)!")
        await db.commit()
        return {"war_id": waiting.id, "status": "ACTIVE"}

    new_war = ClanWar(clan1_id=clan_id, status="SEARCHING")
    db.add(new_war)
    await db.flush()
    await _add_log(db, clan_id, "WAR_SEARCH", f"{user.display_name} запустил поиск соперника для битвы кланов")
    await db.commit()
    return {"war_id": new_war.id, "status": "SEARCHING"}


@router.post("/war/{war_id}/claim")
async def claim_war_reward(
    war_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    war = (await db.execute(select(ClanWar).where(ClanWar.id == war_id))).scalar_one_or_none()
    if not war or war.status != "FINISHED":
        raise HTTPException(400, "Битва ещё не завершена")

    part = (
        await db.execute(
            select(ClanWarParticipant)
            .where(ClanWarParticipant.war_id == war_id, ClanWarParticipant.user_id == user.id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not part:
        raise HTTPException(404, "Вы не участвовали в этой битве")
    if part.reward_claimed:
        raise HTTPException(400, "Награда за битву уже получена")
    if part.points < WAR_MIN_POINTS_FOR_REWARD:
        raise HTTPException(400, f"Нужно минимум {WAR_MIN_POINTS_FOR_REWARD} очков для получения награды")

    clan = (await db.execute(select(Clan).where(Clan.id == part.clan_id))).scalar_one_or_none()
    is_win = war.winner_clan_id == part.clan_id
    if is_win and clan:
        _, _, cash, energy = _lvl_info(clan.level)
    else:
        cash, energy = WAR_LOSE_CASH, WAR_LOSE_ENERGY

    season = await get_active_season(db)
    db_user = (await db.execute(select(User).where(User.id == user.id).with_for_update())).scalar_one()
    uss = await get_or_create_season_state(db, user.id, season.id, lock=True)

    uss.balance += cash
    db_user.energy += energy
    part.reward_claimed = True

    db.add(
        CurrencyLedger(
            user_id=user.id,
            season_id=season.id,
            delta=cash,
            balance_after=uss.balance,
            reason="CLAN_WAR_REWARD",
            ref_id=str(war.id),
        )
    )
    await db.commit()
    return {"cash": cash, "energy": energy, "new_balance": uss.balance, "new_energy": db_user.energy}


@router.get("/logs")
async def get_clan_logs(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    rows = (
        await db.execute(
            select(ClanLog)
            .where(ClanLog.clan_id == membership.clan_id)
            .order_by(ClanLog.id.desc())
            .limit(40)
        )
    ).scalars().all()
    return {
        "logs": [
            {
                "id": r.id,
                "event_type": r.event_type,
                "text": r.text,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.post("/kick/{target_user_id}")
async def kick_member(
    target_user_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_user_id == user.id:
        raise HTTPException(400, "Нельзя исключить самого себя")

    me = (await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))).scalar_one_or_none()
    if not me or me.role not in ("LEADER", "OFFICER"):
        raise HTTPException(403, "Недостаточно прав")

    target = (
        await db.execute(
            select(ClanMember).where(ClanMember.clan_id == me.clan_id, ClanMember.user_id == target_user_id)
        )
    ).scalar_one_or_none()
    if not target:
        raise HTTPException(404, "Участник не найден")
    if target.role == "LEADER" or (me.role == "OFFICER" and target.role == "OFFICER"):
        raise HTTPException(403, "Недостаточно прав")

    target_user = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    await db.delete(target)
    await _add_log(
        db,
        me.clan_id,
        "KICK",
        f"{user.display_name} исключил {target_user.display_name if target_user else target_user_id}",
    )
    await db.commit()
    return {"kicked": True}


@router.post("/role/{target_user_id}")
async def set_member_role(
    target_user_id: int,
    req: ClanRoleRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if target_user_id == user.id:
        raise HTTPException(400, "Нельзя изменить свою роль")

    me = (await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))).scalar_one_or_none()
    if not me or me.role != "LEADER":
        raise HTTPException(403, "Только глава клана может менять роли")

    target = (
        await db.execute(
            select(ClanMember).where(ClanMember.clan_id == me.clan_id, ClanMember.user_id == target_user_id)
        )
    ).scalar_one_or_none()
    if not target:
        raise HTTPException(404, "Участник не найден")

    target.role = req.role
    await db.commit()
    return {"user_id": target_user_id, "role": target.role}


@router.get("/chat")
async def get_clan_chat(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    rows = (
        await db.execute(
            select(ClanMessage, User)
            .join(User, ClanMessage.user_id == User.id)
            .where(ClanMessage.clan_id == membership.clan_id)
            .order_by(ClanMessage.id.desc())
            .limit(50)
        )
    ).all()

    if rows:
        membership.last_chat_read_id = max(membership.last_chat_read_id, rows[0][0].id)
    membership.last_seen_at = datetime.now(timezone.utc)
    await db.commit()

    return {
        "messages": [
            {
                "id": msg.id,
                "user_id": u.id,
                "display_name": u.display_name,
                "content": msg.content,
                "created_at": msg.created_at.isoformat() if msg.created_at else None,
            }
            for msg, u in reversed(rows)
        ]
    }


@router.post("/chat")
async def send_clan_chat(
    req: ClanChatRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = (
        await db.execute(select(ClanMember).where(ClanMember.user_id == user.id))
    ).scalar_one_or_none()
    if not membership:
        raise HTTPException(400, "Вы не состоите в клане")

    text = req.content.strip()
    if not text:
        raise HTTPException(400, "Пустое сообщение")

    msg = ClanMessage(clan_id=membership.clan_id, user_id=user.id, content=text)
    db.add(msg)
    await db.flush()
    membership.last_chat_read_id = msg.id
    membership.last_seen_at = datetime.now(timezone.utc)

    old_ids = (
        await db.execute(
            select(ClanMessage.id)
            .where(ClanMessage.clan_id == membership.clan_id)
            .order_by(ClanMessage.id.desc())
            .offset(100)
        )
    ).scalars().all()
    if old_ids:
        await db.execute(delete(ClanMessage).where(ClanMessage.id.in_(old_ids)))

    await db.commit()
    return {
        "id": msg.id,
        "user_id": user.id,
        "display_name": user.display_name,
        "content": msg.content,
        "created_at": msg.created_at.isoformat() if msg.created_at else None,
    }
