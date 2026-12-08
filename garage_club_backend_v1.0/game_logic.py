import html
import re
import secrets
import unicodedata
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from models import CarRarity

CONTAINER_PRICES: dict[CarRarity, int] = {
    CarRarity.Common: 1_000,
    CarRarity.Uncommon: 2_500,
    CarRarity.Rare: 6_000,
    CarRarity.Epic: 25_000,
    CarRarity.Legendary: 140_000,
    CarRarity.Mythic: 900_000,
}

CONTAINER_ENERGY_PRICES: dict[CarRarity, int] = {
    CarRarity.Common: 10,
    CarRarity.Uncommon: 20,
    CarRarity.Rare: 50,
    CarRarity.Epic: 100,
    CarRarity.Legendary: 180,
    CarRarity.Mythic: 300,
}

PROFILE_XP_BY_RARITY: dict[CarRarity, int] = {
    CarRarity.Common: 10,
    CarRarity.Uncommon: 20,
    CarRarity.Rare: 50,
    CarRarity.Epic: 100,
    CarRarity.Legendary: 180,
    CarRarity.Mythic: 300,
}

PROFILE_MAX_LEVEL = 100


def _build_profile_level_thresholds() -> list[int]:
    # Hardcore hyperbolic progression: L=1 -> 0 XP, L=2 -> 60 XP, L=8 -> 2,400 XP, L=100 -> ~3.7M XP
    thresholds = [0]
    for L in range(1, PROFILE_MAX_LEVEL):
        raw = 40 + 15 * (L ** 1.75) + 20_000_000 / ((108 - L) ** 2) - 20_000_000 / (107 ** 2)
        step = max(10, int(round(raw / 10.0) * 10))
        thresholds.append(thresholds[-1] + step)
    return thresholds


PROFILE_LEVEL_THRESHOLDS: list[int] = _build_profile_level_thresholds()


def compute_profile_level(total_xp: int) -> tuple[int, int, int]:
    """Returns (level [1..100], xp_into_current_level, xp_needed_for_next_level)."""
    xp = max(0, int(total_xp))
    level = 1
    for lvl in range(2, PROFILE_MAX_LEVEL + 1):
        if xp >= PROFILE_LEVEL_THRESHOLDS[lvl - 1]:
            level = lvl
        else:
            break
    if level >= PROFILE_MAX_LEVEL:
        return PROFILE_MAX_LEVEL, 0, 0
    cur_base = PROFILE_LEVEL_THRESHOLDS[level - 1]
    next_base = PROFILE_LEVEL_THRESHOLDS[level]
    return level, xp - cur_base, next_base - cur_base


CRAFT_RECIPES: dict[CarRarity, tuple[CarRarity, int]] = {
    CarRarity.Common: (CarRarity.Uncommon, 5),
    CarRarity.Uncommon: (CarRarity.Rare, 5),
    CarRarity.Rare: (CarRarity.Epic, 5),
    CarRarity.Epic: (CarRarity.Legendary, 5),
    CarRarity.Legendary: (CarRarity.Mythic, 5),
    CarRarity.Mythic: (CarRarity.Secret, 10),
}

DROP_TABLES: dict[CarRarity, list[tuple[CarRarity, int]]] = {
    CarRarity.Common: [(CarRarity.Common, 989), (CarRarity.Uncommon, 10), (CarRarity.Rare, 1)],
    CarRarity.Uncommon: [(CarRarity.Uncommon, 989), (CarRarity.Rare, 10), (CarRarity.Epic, 1)],
    CarRarity.Rare: [(CarRarity.Rare, 989), (CarRarity.Epic, 10), (CarRarity.Legendary, 1)],
    CarRarity.Epic: [(CarRarity.Epic, 989), (CarRarity.Legendary, 10), (CarRarity.Mythic, 1)],
    CarRarity.Legendary: [(CarRarity.Legendary, 989), (CarRarity.Mythic, 10), (CarRarity.Secret, 1)],
    CarRarity.Mythic: [(CarRarity.Mythic, 995), (CarRarity.Secret, 5)],
}

# Instance Multipliers (E[K] = 1.000 for each factor)
MILEAGE_TIERS: list[tuple[str, int, float]] = [
    ("ZERO", 5, 1.36),
    ("LOW", 20, 1.12),
    ("MEDIUM", 45, 1.00),
    ("HIGH", 20, 0.88),
    ("HUGE", 10, 0.82),
]

MILEAGE_RANGES_KM: dict[str, dict[str, tuple[int, int]]] = {
    "LOW_RARITY": {
        "ZERO": (0, 1_000),
        "LOW": (1_000, 25_000),
        "MEDIUM": (25_000, 100_000),
        "HIGH": (100_000, 220_000),
        "HUGE": (220_000, 400_000),
    },
    "MID_RARITY": {
        "ZERO": (0, 500),
        "LOW": (500, 12_000),
        "MEDIUM": (12_000, 50_000),
        "HIGH": (50_000, 100_000),
        "HUGE": (100_000, 150_000),
    },
    "HIGH_RARITY": {
        "ZERO": (0, 200),
        "LOW": (200, 5_000),
        "MEDIUM": (5_000, 18_000),
        "HIGH": (18_000, 35_000),
        "HUGE": (35_000, 60_000),
    },
}

DOCS_TIERS: list[tuple[str, int, float]] = [
    ("IDEAL", 15, 1.20),
    ("CLEAN", 55, 1.00),
    ("DUPLICATE", 20, 0.92),
    ("TAXI", 10, 0.86),
]

MINIGAME_REWARDS: dict[int, int] = {
    5: 2_000,
    6: 3_000,
    7: 4_000,
    8: 5_000,
    9: 6_500,
    10: 8_000,
}
MINIGAME_ENERGY_COST = 10
MINIGAME_XP_REWARD = 200
MINIGAME_QUESTION_SECONDS = 7
MINIGAME_NETWORK_BUFFER_SECONDS = 1.5

PRICE_BRACKETS: list[tuple[int, int | None, str]] = [
    (0, 1_500, "до $1 500"),
    (1_500, 3_000, "$1 500 – $3 000"),
    (3_000, 6_000, "$3 000 – $6 000"),
    (6_000, 12_000, "$6 000 – $12 000"),
    (12_000, 25_000, "$12 000 – $25 000"),
    (25_000, 60_000, "$25 000 – $60 000"),
    (60_000, 150_000, "$60 000 – $150 000"),
    (150_000, 400_000, "$150 000 – $400 000"),
    (400_000, 1_000_000, "$400 000 – $1 000 000"),
    (1_000_000, None, "$1 000 000+"),
]

DAILY_QUESTS = {
    "daily_activity": {"title": "Автомобильный знаток", "target": 1, "xp": 100},
    "daily_containers": {"title": "Охотник за машинами", "target": 2, "xp": 100},
    "daily_new_car": {"title": "Коллекционер", "target": 1, "xp": 100},
}
DAILY_ALL_BONUS_ENERGY = 15

WEEKLY_QUESTS = {
    "weekly_activity": {"title": "Мастер активности", "target": 10, "xp": 500},
    "weekly_containers": {"title": "Охотник за контейнерами", "target": 15, "xp": 500},
    "weekly_new_car": {"title": "Пополнение гаража", "target": 5, "xp": 500},
    "weekly_capital": {"title": "Автомобильный капитал", "target": 50_000, "xp": 500},
    "weekly_visits": {"title": "Социальная активность", "target": 20, "xp": 500},
}
WEEKLY_ALL_BONUS_ENERGY = 40

NPC_TAX_MULTIPLIER = Decimal("0.87")
PASSIVE_HOURLY_RATE = Decimal("0.003")
PASSIVE_MAX_HOURS = Decimal("6")

# Energy: 1 energy per 6 minutes = 60 energy per 6 hours (capped at 6h offline accumulation, no total cap)
ENERGY_REGEN_SECONDS = 360
ENERGY_REGEN_MAX_HOURS = 6
ENERGY_MAX = 60

SHOWCASE_LIMIT = 12
TRADE_MIN_PASS_LEVEL = 3
MAX_MARKET_LISTINGS = 3
MAX_CARS_PER_DEAL = 3

URL_PATTERN = re.compile(r"(https?://|t\.me/|www\.|\b[a-z0-9-]+\.(ru|com|net|org|io|me|gg)\b)", re.I)


def roll_drop_rarity(container_rarity: CarRarity) -> CarRarity:
    if container_rarity not in DROP_TABLES:
        raise ValueError("Container is not purchasable")
    roll = secrets.randbelow(1000)
    cumulative = 0
    for target_rarity, weight in DROP_TABLES[container_rarity]:
        cumulative += weight
        if roll < cumulative:
            return target_rarity
    return DROP_TABLES[container_rarity][0][0]


def pick_random_car(models: list):
    return secrets.choice(models)


def _weighted_pick(items: list[tuple[str, int, float]]) -> tuple[str, float]:
    total = sum(w for _, w, _ in items)
    r = secrets.randbelow(total)
    acc = 0
    for key, w, mult in items:
        acc += w
        if r < acc:
            return key, mult
    return items[0][0], items[0][2]


def roll_car_instance(model) -> dict:
    ymin = getattr(model, "year_min", 2015) or 2015
    ymax = getattr(model, "year_max", 2026) or 2026
    if ymax < ymin:
        ymax = ymin

    if ymax == ymin:
        year = ymin
        k_year = 1.0
    else:
        year = ymin + secrets.randbelow(ymax - ymin + 1)
        k_year = 0.90 + 0.20 * ((year - ymin) / (ymax - ymin))

    mileage_tier, k_mileage = _weighted_pick(MILEAGE_TIERS)
    if model.rarity in (CarRarity.Common, CarRarity.Uncommon):
        bracket = "LOW_RARITY"
    elif model.rarity in (CarRarity.Rare, CarRarity.Epic):
        bracket = "MID_RARITY"
    else:
        bracket = "HIGH_RARITY"

    km_lo, km_hi = MILEAGE_RANGES_KM[bracket][mileage_tier]
    mileage_km = km_lo + secrets.randbelow(max(1, km_hi - km_lo + 1))

    docs_tier, k_docs = _weighted_pick(DOCS_TIERS)
    final_cv = max(1, int(round(model.cv * k_year * k_mileage * k_docs)))

    return {
        "year": year,
        "mileage_km": mileage_km,
        "mileage_tier": mileage_tier,
        "docs_tier": docs_tier,
        "final_cv": final_cv,
    }


def car_effective_cv(car) -> int:
    if getattr(car, "final_cv", None) is not None:
        return int(car.final_cv)
    return int(car.model.cv)


def npc_sell_price(cv: int) -> int:
    return int(round(cv * float(NPC_TAX_MULTIPLIER)))


def compute_energy(energy: int, updated_at: datetime, now: datetime | None = None) -> tuple[int, datetime]:
    now = now or datetime.now(timezone.utc)
    elapsed = max(0, int((now - updated_at).total_seconds()))
    max_gained = (ENERGY_REGEN_MAX_HOURS * 3600) // ENERGY_REGEN_SECONDS  # 60 energy per 6h
    max_window_seconds = max_gained * ENERGY_REGEN_SECONDS

    if elapsed >= max_window_seconds:
        return energy + max_gained, now

    gained = elapsed // ENERGY_REGEN_SECONDS
    if gained == 0:
        return energy, updated_at

    rem_seconds = elapsed % ENERGY_REGEN_SECONDS
    new_ts = datetime.fromtimestamp(now.timestamp() - rem_seconds, tz=timezone.utc)
    return energy + gained, new_ts


def compute_passive_income(
    total_cv: int,
    accrued: Decimal,
    updated_at: datetime,
    now: datetime | None = None,
) -> Decimal:
    now = now or datetime.now(timezone.utc)
    if total_cv <= 0:
        return accrued
    elapsed_hours = Decimal(max(0.0, (now - updated_at).total_seconds())) / Decimal("3600")
    capped_hours = min(PASSIVE_MAX_HOURS, elapsed_hours)
    cap_amount = Decimal(total_cv) * PASSIVE_HOURLY_RATE * PASSIVE_MAX_HOURS
    earned = Decimal(total_cv) * PASSIVE_HOURLY_RATE * capped_hours
    return min(cap_amount, accrued + earned).quantize(Decimal("0.01"))


def validate_market_price(total_cv: int, price: int) -> bool:
    return int(total_cv * 0.7) <= price <= int(total_cv * 3.0)


def validate_trade_balance(side_a_value: int, side_b_value: int) -> bool:
    max_val = max(side_a_value, side_b_value)
    if max_val == 0:
        return False
    return abs(side_a_value - side_b_value) / max_val <= 0.30


def _find_price_bracket_index(cv: int) -> int:
    for idx, (low, high, _) in enumerate(PRICE_BRACKETS):
        if high is None or low <= cv < high:
            return idx
    return len(PRICE_BRACKETS) - 1


def build_minigame_question(mode: str, all_models: list, now: datetime) -> dict:
    target = secrets.choice(all_models)
    distractors: list[str] = []
    if mode == "GUESS_CAR":
        seen = {target.id}
        while len(distractors) < 3:
            cand = secrets.choice(all_models)
            if cand.id not in seen:
                seen.add(cand.id)
                distractors.append(f"{cand.brand} {cand.model}")
        correct_label = f"{target.brand} {target.model}"
    else:
        target_idx = _find_price_bracket_index(target.cv)
        correct_label = PRICE_BRACKETS[target_idx][2]
        candidate_indices = [
            i for i in range(len(PRICE_BRACKETS))
            if i != target_idx and abs(i - target_idx) <= 3
        ]
        while len(distractors) < 3 and candidate_indices:
            pick = secrets.choice(candidate_indices)
            candidate_indices.remove(pick)
            distractors.append(PRICE_BRACKETS[pick][2])

    options = distractors + [correct_label]
    for i in range(len(options) - 1, 0, -1):
        j = secrets.randbelow(i + 1)
        options[i], options[j] = options[j], options[i]

    correct_idx = options.index(correct_label)
    expires_at = now + timedelta(seconds=MINIGAME_QUESTION_SECONDS)
    return {
        "car_id": target.id,
        "image_slug": target.image_slug,
        "car_label": f"{target.brand} {target.model}" if mode == "GUESS_PRICE" else None,
        "options": options,
        "correct_idx": correct_idx,
        "expires_at": expires_at.isoformat(),
    }


def sanitize_chat_text(raw: str) -> str:
    text = unicodedata.normalize("NFC", raw)
    cleaned = "".join(
        ch for ch in text
        if ch != "\x00" and unicodedata.category(ch) not in ("Cc", "Cf", "Cs", "Co", "Cn")
    ).strip()
    if not cleaned:
        raise ValueError("EMPTY_MESSAGE")
    if len(cleaned) > 500:
        raise ValueError("MESSAGE_TOO_LONG")
    if URL_PATTERN.search(cleaned):
        raise ValueError("LINKS_NOT_ALLOWED")
    return html.escape(cleaned, quote=False)


def current_daily_key(now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    return now.strftime("%Y-%m-%d")


def current_weekly_key(now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    iso = now.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"
