import enum
import uuid
from datetime import datetime
from decimal import Decimal
from sqlalchemy import (
    BigInteger, Boolean, DateTime, Enum, ForeignKey, Integer, Numeric,
    String, Text, UniqueConstraint, func
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from database import Base


class CarRarity(str, enum.Enum):
    Common = "Common"
    Uncommon = "Uncommon"
    Rare = "Rare"
    Epic = "Epic"
    Legendary = "Legendary"
    Mythic = "Mythic"
    Secret = "Secret"


class BodyType(str, enum.Enum):
    Coupe = "Coupe"
    Sedan = "Sedan"
    Hatchback = "Hatchback"
    SUV = "SUV"
    Roadster = "Roadster"
    WagonLiftback = "Wagon / Liftback"
    TrackRace = "Track / Race"
    Pickup = "Pickup"


class CarLockType(str, enum.Enum):
    NONE = "NONE"
    MARKET_LISTING = "MARKET_LISTING"
    MARKET_OFFER = "MARKET_OFFER"
    DIRECT_TRADE = "DIRECT_TRADE"


class TradeStatus(str, enum.Enum):
    PENDING = "PENDING"
    ACCEPTED_WAIT_CONFIRM = "ACCEPTED_WAIT_CONFIRM"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    REJECTED = "REJECTED"
    EXPIRED = "EXPIRED"


class CosmeticSlot(str, enum.Enum):
    BADGE = "BADGE"
    AVATAR_FRAME = "AVATAR_FRAME"
    PROFILE_BG = "PROFILE_BG"
    GARAGE_THEME = "GARAGE_THEME"
    CHAT_TITLE = "CHAT_TITLE"


class PassRewardType(str, enum.Enum):
    CASH = "CASH"
    ENERGY = "ENERGY"
    CONTAINER = "CONTAINER"
    COSMETIC = "COSMETIC"
    SECRET_CAR = "SECRET_CAR"


class CarModel(Base):
    __tablename__ = "car_models"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False)
    brand: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    body_type: Mapped[BodyType] = mapped_column(
        Enum(BodyType, name="body_type", values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    rarity: Mapped[CarRarity] = mapped_column(Enum(CarRarity, name="car_rarity"), nullable=False)
    cv: Mapped[int] = mapped_column(BigInteger, nullable=False)
    image_slug: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    year_min: Mapped[int] = mapped_column(Integer, default=2015, nullable=False)
    year_max: Mapped[int] = mapped_column(Integer, default=2026, nullable=False)


class Season(Base):
    __tablename__ = "seasons"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    number: Mapped[int] = mapped_column(Integer, unique=True, nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    secret_car_model_id: Mapped[int] = mapped_column(ForeignKey("car_models.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class CosmeticItem(Base):
    __tablename__ = "cosmetic_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    slot: Mapped[CosmeticSlot] = mapped_column(Enum(CosmeticSlot, name="cosmetic_slot"), nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    season_id: Mapped[int | None] = mapped_column(ForeignKey("seasons.id"), nullable=True)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    telegram_id: Mapped[int] = mapped_column(BigInteger, unique=True, nullable=False)
    username: Mapped[str | None] = mapped_column(String(64))
    display_name: Mapped[str] = mapped_column(String(64), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(Text)
    energy: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    energy_updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    profile_xp: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    profile_level: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    claimed_profile_level: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    chat_muted_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    chat_banned_perm: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    trade_banned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    account_banned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    total_containers: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_trades: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_earned: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserCosmetic(Base):
    __tablename__ = "user_cosmetics"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    cosmetic_id: Mapped[int] = mapped_column(ForeignKey("cosmetic_items.id"), primary_key=True)
    is_equipped: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    acquired_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserSeasonState(Base):
    __tablename__ = "user_season_state"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), primary_key=True)
    balance: Mapped[int] = mapped_column(BigInteger, default=2000, nullable=False)
    season_xp: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    has_premium_pass: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    total_cv: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    accrued_passive_income: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0.00"), nullable=False)
    passive_updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    season_likes_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    season_earned: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    season_containers: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    season_garages_visited: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    transfer_completed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class UserCar(Base):
    __tablename__ = "user_cars"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    model_id: Mapped[int] = mapped_column(ForeignKey("car_models.id"), nullable=False)
    acquired_via: Mapped[str] = mapped_column(String(32), nullable=False)
    is_showcased: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    lock_type: Mapped[CarLockType] = mapped_column(Enum(CarLockType, name="car_lock_type"), default=CarLockType.NONE)
    lock_ref_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mileage_km: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mileage_tier: Mapped[str | None] = mapped_column(String(16), nullable=True)
    docs_tier: Mapped[str | None] = mapped_column(String(16), nullable=True)
    final_cv: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    acquired_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    model: Mapped[CarModel] = relationship()


class VasyaClaim(Base):
    __tablename__ = "vasya_claims"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    day_key: Mapped[str] = mapped_column(String(16), primary_key=True)
    slot_index: Mapped[int] = mapped_column(Integer, primary_key=True)
    claimed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CarHistory(Base):
    __tablename__ = "car_history"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_car_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("user_cars.id", ondelete="CASCADE"), nullable=False)
    from_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    to_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    price: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CurrencyLedger(Base):
    __tablename__ = "currency_ledger"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    delta: Mapped[int] = mapped_column(BigInteger, nullable=False)
    balance_after: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reason: Mapped[str] = mapped_column(String(40), nullable=False)
    ref_id: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    endpoint: Mapped[str] = mapped_column(String(128), nullable=False)
    response_status: Mapped[int] = mapped_column(Integer, nullable=False)
    response_body: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MarketListing(Base):
    __tablename__ = "market_listings"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    seller_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    price: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_cv: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MarketListingCar(Base):
    __tablename__ = "market_listing_cars"

    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("market_listings.id", ondelete="CASCADE"), primary_key=True)
    user_car_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("user_cars.id"), unique=True, primary_key=True)


class TradeOffer(Base):
    __tablename__ = "trade_offers"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    listing_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("market_listings.id"))
    initiator_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    recipient_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    initiator_cash: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    recipient_cash: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    initiator_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    recipient_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[TradeStatus] = mapped_column(Enum(TradeStatus, name="trade_status"), default=TradeStatus.PENDING)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TradeOfferCar(Base):
    __tablename__ = "trade_offer_cars"

    offer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("trade_offers.id", ondelete="CASCADE"), primary_key=True)
    user_car_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("user_cars.id"), primary_key=True)
    side: Mapped[str] = mapped_column(String(12), nullable=False)


class MinigameSession(Base):
    __tablename__ = "minigame_sessions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    current_step: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    correct_answers: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_question: Mapped[dict] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WheelSpin(Base):
    __tablename__ = "wheel_spins"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    day_key: Mapped[str] = mapped_column(String(16), nullable=False)
    sector_id: Mapped[str] = mapped_column(String(32), nullable=False)
    reward_type: Mapped[str] = mapped_column(String(24), nullable=False)
    reward_amount: Mapped[int | None] = mapped_column(Integer)
    container_rarity: Mapped[str | None] = mapped_column(String(24))
    is_newbie_boost: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Duel(Base):
    __tablename__ = "duels"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False)
    creator_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    target_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    opponent_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    bet_amount: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fee_amount: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    payout_amount: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="OPEN", nullable=False)
    winner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    creator_car_model_id: Mapped[int | None] = mapped_column(ForeignKey("car_models.id"), nullable=True)
    opponent_car_model_id: Mapped[int | None] = mapped_column(ForeignKey("car_models.id"), nullable=True)
    creator_car_cv: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    opponent_car_cv: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class UserQuestProgress(Base):
    __tablename__ = "user_quest_progress"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), primary_key=True)
    quest_code: Mapped[str] = mapped_column(String(48), primary_key=True)
    period_key: Mapped[str] = mapped_column(String(16), primary_key=True)
    progress: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    target: Mapped[int] = mapped_column(BigInteger, nullable=False)
    claimed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class SeasonPassReward(Base):
    __tablename__ = "season_pass_rewards"

    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), primary_key=True)
    level: Mapped[int] = mapped_column(Integer, primary_key=True)
    track: Mapped[str] = mapped_column(String(10), primary_key=True)
    reward_type: Mapped[PassRewardType] = mapped_column(Enum(PassRewardType, name="pass_reward_type"), nullable=False)
    reward_amount: Mapped[int | None] = mapped_column(Integer)
    container_rarity: Mapped[CarRarity | None] = mapped_column(Enum(CarRarity, name="car_rarity"))
    cosmetic_item_id: Mapped[int | None] = mapped_column(ForeignKey("cosmetic_items.id"))


class PassClaim(Base):
    __tablename__ = "pass_claims"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), primary_key=True)
    level: Mapped[int] = mapped_column(Integer, primary_key=True)
    track: Mapped[str] = mapped_column(String(10), primary_key=True)
    claimed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Achievement(Base):
    __tablename__ = "achievements"

    code: Mapped[str] = mapped_column(String(48), primary_key=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    is_seasonal: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    target_value: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reward_payload: Mapped[dict] = mapped_column(JSONB, nullable=False)


class UserAchievement(Base):
    __tablename__ = "user_achievements"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    achievement_code: Mapped[str] = mapped_column(ForeignKey("achievements.code"), primary_key=True)
    season_id: Mapped[int] = mapped_column(Integer, default=0, primary_key=True)
    progress: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    unlocked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class StarPayment(Base):
    __tablename__ = "star_payments"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    telegram_charge_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    product_type: Mapped[str] = mapped_column(String(24), nullable=False)
    product_id: Mapped[str] = mapped_column(String(64), nullable=False)
    stars_amount: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="PAID", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Friendship(Base):
    __tablename__ = "friendships"

    user_a: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    user_b: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    requester_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Follow(Base):
    __tablename__ = "follows"

    follower_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    target_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserBlock(Base):
    __tablename__ = "user_blocks"

    blocker_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    blocked_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class GarageLike(Base):
    __tablename__ = "garage_likes"

    liker_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    target_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Notification(Base):
    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    content: Mapped[str] = mapped_column(String(500), nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ChatReport(Base):
    __tablename__ = "chat_reports"
    __table_args__ = (UniqueConstraint("message_id", "reporter_id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("chat_messages.id"), nullable=False)
    reporter_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    reason: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="OPEN", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
