from datetime import datetime
from typing import Literal
from uuid import UUID
from pydantic import BaseModel, Field
from models import BodyType, CarLockType, CarRarity, TradeStatus


class TelegramAuthRequest(BaseModel):
    init_data: str


class TelegramAuthResponse(BaseModel):
    access_token: str
    user_id: int
    telegram_id: int
    display_name: str
    season_number: int


class CarModelOut(BaseModel):
    id: int
    code: str
    brand: str
    model: str
    body_type: BodyType
    rarity: CarRarity
    cv: int
    npc_sell_price: int
    image_slug: str
    year_min: int = 2015
    year_max: int = 2026


class CarHistoryOut(BaseModel):
    event_type: str
    from_user_id: int | None
    to_user_id: int | None
    price: int | None
    created_at: datetime


class UserCarOut(BaseModel):
    id: UUID
    model: CarModelOut
    acquired_via: str
    is_showcased: bool
    lock_type: CarLockType
    acquired_at: datetime
    year: int | None = None
    mileage_km: int | None = None
    mileage_tier: str | None = None
    docs_tier: str | None = None
    final_cv: int = 0
    npc_sell_price: int = 0
    cv_multiplier: float = 1.0


class UserCarDetailOut(UserCarOut):
    history: list[CarHistoryOut]


class OpenContainerRequest(BaseModel):
    rarity: CarRarity


class OpenContainerResponse(BaseModel):
    user_car: UserCarOut
    is_secret_from_mythic: bool
    new_balance: int


class SellNpcResponse(BaseModel):
    sold_for: int
    new_balance: int


class ShowcaseUpdateRequest(BaseModel):
    is_showcased: bool


class SeasonTransferRequest(BaseModel):
    car_ids: list[UUID] = Field(max_length=2)


class DashboardResponse(BaseModel):
    user_id: int
    display_name: str
    avatar_url: str | None = None
    balance: int
    energy: int
    energy_max: int
    total_cv: int
    passive_per_hour: float
    passive_accrued: float
    passive_cap: float
    season_level: int
    season_xp: int
    has_premium_pass: bool
    unread_notifications: int
    profile_level: int = 1
    profile_xp: int = 0
    profile_xp_current: int = 0
    profile_xp_next: int = 60


class PassiveClaimResponse(BaseModel):
    claimed_amount: int
    new_balance: int


# --- Market & Trades ---
class CreateListingRequest(BaseModel):
    car_ids: list[UUID] = Field(min_length=1, max_length=3)
    price: int = Field(gt=0)


class UpdateListingRequest(BaseModel):
    car_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=3)
    price: int | None = Field(default=None, gt=0)


class MarketListingOut(BaseModel):
    id: UUID
    seller_id: int
    seller_name: str
    price: int
    total_cv: int
    status: str
    cars: list[UserCarOut]
    created_at: datetime


class CreateMarketOfferRequest(BaseModel):
    car_ids: list[UUID] = Field(default_factory=list, max_length=3)
    cash: int = Field(default=0, ge=0)


class CreateDirectTradeRequest(BaseModel):
    recipient_id: int
    offer_car_ids: list[UUID] = Field(default_factory=list, max_length=3)
    request_car_ids: list[UUID] = Field(default_factory=list, max_length=3)
    offer_cash: int = Field(default=0, ge=0)
    request_cash: int = Field(default=0, ge=0)


class TradeRespondRequest(BaseModel):
    action: Literal["ACCEPT", "REJECT", "COUNTER"]
    offer_car_ids: list[UUID] | None = Field(default=None, max_length=3)
    request_car_ids: list[UUID] | None = Field(default=None, max_length=3)
    offer_cash: int | None = Field(default=None, ge=0)
    request_cash: int | None = Field(default=None, ge=0)


class TradeOfferOut(BaseModel):
    id: UUID
    listing_id: UUID | None
    initiator_id: int
    initiator_name: str
    recipient_id: int
    recipient_name: str
    initiator_cash: int
    recipient_cash: int
    initiator_confirmed: bool
    recipient_confirmed: bool
    status: TradeStatus
    expires_at: datetime
    initiator_cars: list[UserCarOut]
    recipient_cars: list[UserCarOut]


# --- Activities ---
class MinigameStartRequest(BaseModel):
    mode: Literal["GUESS_CAR", "GUESS_PRICE"]


class MinigameQuestionOut(BaseModel):
    step: int
    image_slug: str
    car_label: str | None
    options: list[str]
    expires_at: str


class MinigameStartResponse(BaseModel):
    session_id: UUID
    energy_left: int
    question: MinigameQuestionOut


class MinigameAnswerRequest(BaseModel):
    option_index: int = Field(ge=0, le=3)


class MinigameAnswerResponse(BaseModel):
    correct: bool
    correct_answers: int
    can_claim: bool
    reward_preview: int | None = None
    finished: bool = False
    won_container: str | None = None
    xp_gained: int = 0
    next_question: MinigameQuestionOut | None = None


class MinigameClaimResponse(BaseModel):
    cash_reward: int
    xp_gained: int
    new_balance: int


class PassClaimRequest(BaseModel):
    level: int = Field(ge=1)
    track: Literal["FREE", "PREMIUM"]


# --- Social & Chat ---
class PublicProfileOut(BaseModel):
    user_id: int
    display_name: str
    avatar_url: str | None
    season_level: int
    profile_level: int = 1
    has_premium_pass: bool
    total_cv: int
    season_likes_count: int
    friends_count: int
    followers_count: int
    is_self: bool = False
    is_liked: bool = False
    is_following: bool = False
    friendship_status: str = "NONE"
    showcase: list[UserCarOut]
    created_at: datetime


class ChatReportRequest(BaseModel):
    reason: Literal[
        "HARASSMENT", "SPAM", "SCAM", "THREATS_DOXXING", "INAPPROPRIATE", "OTHER"
    ]


class StarInvoiceRequest(BaseModel):
    product_type: Literal["PREMIUM_PASS", "ENERGY_PACK", "CONTAINER", "COSMETIC"]
    product_id: str


class StarWebhookRequest(BaseModel):
    event: Literal["successful_payment", "refunded_payment"]
    telegram_id: int
    telegram_charge_id: str
    product_type: Literal["PREMIUM_PASS", "ENERGY_PACK", "CONTAINER", "COSMETIC"]
    product_id: str
    stars_amount: int
