import asyncio
import os
from datetime import datetime, timedelta, timezone
import pandas as pd
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from database import SessionLocal, engine, Base
from models import (
    Achievement, BodyType, CarModel, CarRarity, CosmeticItem,
    CosmeticSlot, PassRewardType, Season, SeasonPassReward
)

CATALOG_XLSX = (
    "GARAGE_CLUB_catalog_350_v1.1.xlsx"
    if os.path.exists("GARAGE_CLUB_catalog_350_v1.1.xlsx")
    else "GARAGE_CLUB_catalog_350_v1.0.xlsx"
)

SEASON_1_COSMETICS = [
    ("s1_bg_free", CosmeticSlot.PROFILE_BG, "Оформление профиля S1"),
    ("s1_bg_prem", CosmeticSlot.PROFILE_BG, "Премиум-фон профиля S1"),
    ("s1_badge_p6", CosmeticSlot.BADGE, "Значок участника S1"),
    ("s1_badge_f13", CosmeticSlot.BADGE, "Значок коллекционера S1"),
    ("s1_badge_f23", CosmeticSlot.BADGE, "Значок мастера S1"),
    ("s1_frame_p13", CosmeticSlot.AVATAR_FRAME, "Рамка профиля S1"),
    ("s1_frame_f28", CosmeticSlot.AVATAR_FRAME, "Серебряная рамка S1"),
    ("s1_frame_p28", CosmeticSlot.AVATAR_FRAME, "Эксклюзивная рамка S1"),
    ("s1_garage_f18", CosmeticSlot.GARAGE_THEME, "Оформление гаража S1"),
    ("s1_garage_p23", CosmeticSlot.GARAGE_THEME, "Премиум-гараж S1"),
    ("s1_title_p18", CosmeticSlot.CHAT_TITLE, "Титул «Резидент S1»"),
    ("s1_title_f22", CosmeticSlot.CHAT_TITLE, "Титул «Гонщик S1»"),
]

SEASON_PASS_TABLE = [
    (1,  ("CASH", 3000), ("CASH", 3750)),
    (2,  ("ENERGY", 15), ("ENERGY", 25)),
    (3,  ("CONTAINER", CarRarity.Common), ("COSMETIC", "s1_bg_prem")),
    (4,  ("CASH", 3000), ("CASH", 3750)),
    (5,  ("CONTAINER", CarRarity.Common), ("CONTAINER", CarRarity.Uncommon)),
    (6,  ("ENERGY", 15), ("COSMETIC", "s1_badge_p6")),
    (7,  ("CASH", 3750), ("CASH", 4500)),
    (8,  ("COSMETIC", "s1_bg_free"), ("CONTAINER", CarRarity.Uncommon)),
    (9,  ("ENERGY", 15), ("ENERGY", 25)),
    (10, ("CONTAINER", CarRarity.Uncommon), ("CONTAINER", CarRarity.Rare)),
    (11, ("CASH", 3750), ("CASH", 4500)),
    (12, ("ENERGY", 15), ("ENERGY", 25)),
    (13, ("COSMETIC", "s1_badge_f13"), ("COSMETIC", "s1_frame_p13")),
    (14, ("CASH", 3750), ("CASH", 5250)),
    (15, ("CONTAINER", CarRarity.Uncommon), ("CONTAINER", CarRarity.Rare)),
    (16, ("ENERGY", 15), ("ENERGY", 25)),
    (17, ("CASH", 4500), ("CASH", 5250)),
    (18, ("COSMETIC", "s1_garage_f18"), ("COSMETIC", "s1_title_p18")),
    (19, ("ENERGY", 15), ("ENERGY", 25)),
    (20, ("CONTAINER", CarRarity.Rare), ("CONTAINER", CarRarity.Rare)),
    (21, ("CASH", 4500), ("CASH", 6000)),
    (22, ("COSMETIC", "s1_title_f22"), ("ENERGY", 25)),
    (23, ("COSMETIC", "s1_badge_f23"), ("COSMETIC", "s1_garage_p23")),
    (24, ("CASH", 4500), ("CASH", 6000)),
    (25, ("CONTAINER", CarRarity.Rare), ("CONTAINER", CarRarity.Epic)),
    (26, ("ENERGY", 15), ("ENERGY", 25)),
    (27, ("CASH", 4500), ("CASH", 6750)),
    (28, ("COSMETIC", "s1_frame_f28"), ("COSMETIC", "s1_frame_p28")),
    (29, ("CASH", 5250), ("CASH", 7500)),
    (30, ("CONTAINER", CarRarity.Epic), ("SECRET_CAR", None)),
]

ACHIEVEMENTS_DATA = [
    ("col_10", "collector", "Первый гараж", "Собрать 10 разных автомобилей", False, 10, {"cash": 1000, "energy": 15}),
    ("col_50", "collector", "Коллекционер", "Собрать 50 разных автомобилей", False, 50, {"cash": 5000, "container": "Rare"}),
    ("col_150", "collector", "Автопарк", "Собрать 150 разных автомобилей", False, 150, {"cash": 15000, "cosmetic": "badge_col_150"}),
    ("col_all", "collector", "Полная коллекция", "Собрать все автомобили", False, 350, {"cosmetic": "title_collector_all", "frame": "frame_collector_all"}),
    ("col_legendary", "collector", "Первая легенда", "Получить Legendary-автомобиль", False, 1, {"cash": 5000, "energy": 25}),
    ("col_secret", "collector", "Секретный экземпляр", "Получить Secret-автомобиль", False, 1, {"cash": 25000, "cosmetic": "badge_secret"}),
    ("open_10", "openings", "Первые ключи", "Открыть 10 контейнеров", False, 10, {"cash": 1000, "energy": 15}),
    ("open_100", "openings", "Охотник за дропом", "Открыть 100 контейнеров", False, 100, {"cash": 5000, "container": "Uncommon"}),
    ("open_500", "openings", "Мастер контейнеров", "Открыть 500 контейнеров", False, 500, {"cash": 10000, "cosmetic": "badge_open_500"}),
    ("open_plus2", "openings", "Редкая удача", "Выбить машину на 2 редкости выше контейнера", False, 1, {"cash": 5000, "energy": 25}),
    ("open_mythic_secret", "openings", "Шанс 0,5%", "Выбить Secret из Mythic-контейнера", False, 1, {"cosmetic": "title_lucky", "frame": "frame_lucky"}),
    ("trade_1", "trading", "Первая сделка", "Провести 1 обмен или продажу на рынке", False, 1, {"cash": 2000, "energy": 15}),
    ("trade_25", "trading", "Перекуп", "Провести 25 сделок", False, 25, {"cash": 5000, "energy": 25}),
    ("trade_100", "trading", "Автодилер", "Провести 100 сделок", False, 100, {"cash": 10000, "cosmetic": "badge_dealer"}),
    ("trade_big_lot", "trading", "Крупная продажа", "Продать лот на рынке от $100 000", False, 100000, {"cash": 2000, "energy": 20}),
    ("trade_1m", "trading", "Миллионный оборот", "Наторговать на $1 000 000", False, 1000000, {"cosmetic": "title_dealer"}),
    ("soc_showcase", "social", "На виду", "Поставить 5 машин на витрину", False, 5, {"cash": 1500}),
    ("soc_friends_5", "social", "Своя компания", "Добавить 5 друзей", False, 5, {"cash": 3000, "energy": 15}),
    ("soc_visits_50", "social", "Частый гость", "Зайти в 50 чужих гаражей", False, 50, {"cash": 5000, "energy": 20}),
    ("soc_likes_50", "social", "50 лайков", "Получить 50 лайков гаража", False, 50, {"energy": 25, "cosmetic": "badge_likes_50"}),
    ("soc_likes_250", "social", "Популярный гараж", "Получить 250 лайков гаража", False, 250, {"cosmetic": "bg_popular"}),
    ("act_win_10", "activity", "Знаток", "Выиграть в мини-играх 10 раз", False, 10, {"cash": 2000, "energy": 15}),
    ("act_win_100", "activity", "Эксперт", "Выиграть в мини-играх 100 раз", False, 100, {"cash": 4000, "cosmetic": "badge_expert"}),
    ("act_streak_11", "activity", "Без ошибок", "Дать 11 правильных ответов подряд", False, 11, {"cash": 5000, "energy": 25}),
    ("act_daily_7", "activity", "Неделя в игре", "Выполнять все ежедневные задания 7 дней подряд", False, 7, {"container": "Rare", "energy": 20}),
    ("act_passive_100k", "activity", "Пассивный доход", "Собрать $100 000 пассивного дохода", False, 100000, {"cosmetic": "title_magnate"}),
    ("sea_pass_30", "seasonal", "30-й уровень", "Дойти до 30-го уровня Season Pass", True, 30, {"xp": 500, "cosmetic": "badge_s_pass30"}),
    ("sea_cv_1m", "seasonal", "Гараж на миллион", "Набрать стоимость гаража $1 000 000 за сезон", True, 1000000, {"energy": 30, "cosmetic": "frame_s_1m"}),
    ("sea_top100_cv", "seasonal", "Топ-100 по гаражу", "Закончить сезон в топ-100 по стоимости гаража", True, 100, {"cosmetic": "title_top100_cv"}),
    ("sea_top100_likes", "seasonal", "Топ-100 по лайкам", "Закончить сезон в топ-100 по лайкам", True, 100, {"cosmetic": "badge_top100_likes"}),
]


async def run_seed():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("ALTER TABLE car_models ADD COLUMN IF NOT EXISTS year_min INTEGER DEFAULT 2015 NOT NULL"))
        await conn.execute(text("ALTER TABLE car_models ADD COLUMN IF NOT EXISTS year_max INTEGER DEFAULT 2026 NOT NULL"))

    df = pd.read_excel(CATALOG_XLSX, sheet_name="Каталог 350")
    has_years = "year_min" in df.columns and "year_max" in df.columns

    async with SessionLocal() as db:
        for _, row in df.iterrows():
            ymin = int(row["year_min"]) if has_years and pd.notna(row["year_min"]) else 2015
            ymax = int(row["year_max"]) if has_years and pd.notna(row["year_max"]) else 2026
            stmt = pg_insert(CarModel).values(
                code=str(row["ID"]).strip(),
                brand=str(row["Марка"]).strip(),
                model=str(row["Модель / поколение"]).strip(),
                body_type=BodyType(str(row["Тип кузова"]).strip()),
                rarity=CarRarity(str(row["Редкость"]).strip()),
                cv=int(row["Коллекционная стоимость ($)"]),
                image_slug=str(row["image_slug"]).strip(),
                year_min=ymin,
                year_max=ymax,
            ).on_conflict_do_update(
                index_elements=["code"],
                set_={"year_min": ymin, "year_max": ymax},
            )
            await db.execute(stmt)
        await db.commit()

        secret_car = (
            await db.execute(select(CarModel).where(CarModel.code == "CAR-350"))
        ).scalar_one()

        season = (await db.execute(select(Season).where(Season.number == 1))).scalar_one_or_none()
        if not season:
            now = datetime.now(timezone.utc)
            season = Season(
                number=1,
                starts_at=now,
                ends_at=now + timedelta(days=30),
                secret_car_model_id=secret_car.id,
                is_active=True,
            )
            db.add(season)
            await db.commit()
            await db.refresh(season)

        for code, slot, name in SEASON_1_COSMETICS:
            stmt = pg_insert(CosmeticItem).values(
                code=code, slot=slot, name=name, season_id=season.id
            ).on_conflict_do_nothing(index_elements=["code"])
            await db.execute(stmt)
        await db.commit()

        rows = (await db.execute(select(CosmeticItem))).scalars().all()
        cosmetic_map = {c.code: c.id for c in rows}

        for level, free_spec, prem_spec in SEASON_PASS_TABLE:
            for track, spec in (("FREE", free_spec), ("PREMIUM", prem_spec)):
                rtype, val = spec
                row_vals = {
                    "season_id": season.id,
                    "level": level,
                    "track": track,
                    "reward_type": PassRewardType(rtype),
                    "reward_amount": val if rtype in ("CASH", "ENERGY") else None,
                    "container_rarity": val if rtype == "CONTAINER" else None,
                    "cosmetic_item_id": cosmetic_map[val] if rtype == "COSMETIC" else None,
                }
                stmt = pg_insert(SeasonPassReward).values(**row_vals).on_conflict_do_nothing(
                    index_elements=["season_id", "level", "track"]
                )
                await db.execute(stmt)

        for code, cat, title, desc, is_sea, target, payload in ACHIEVEMENTS_DATA:
            stmt = pg_insert(Achievement).values(
                code=code,
                category=cat,
                title=title,
                description=desc,
                is_seasonal=is_sea,
                target_value=target,
                reward_payload=payload,
            ).on_conflict_do_nothing(index_elements=["code"])
            await db.execute(stmt)

        await db.commit()
        print(f"Seed completed from {CATALOG_XLSX}: 350 cars (years updated), Season 1, 60 pass rewards, 30 achievements.")


if __name__ == "__main__":
    asyncio.run(run_seed())
