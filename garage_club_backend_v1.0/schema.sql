CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TYPE car_rarity AS ENUM ('Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic', 'Secret');
CREATE TYPE body_type AS ENUM ('Coupe', 'Sedan', 'Hatchback', 'SUV', 'Roadster', 'Wagon / Liftback', 'Track / Race', 'Pickup');
CREATE TYPE car_lock_type AS ENUM ('NONE', 'MARKET_LISTING', 'MARKET_OFFER', 'DIRECT_TRADE');
CREATE TYPE trade_status AS ENUM ('PENDING', 'ACCEPTED_WAIT_CONFIRM', 'COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED');
CREATE TYPE cosmetic_slot AS ENUM ('BADGE', 'AVATAR_FRAME', 'PROFILE_BG', 'GARAGE_THEME', 'CHAT_TITLE');
CREATE TYPE pass_reward_type AS ENUM ('CASH', 'ENERGY', 'CONTAINER', 'COSMETIC', 'SECRET_CAR');

CREATE TABLE car_models (
    id              SERIAL PRIMARY KEY,
    code            VARCHAR(16) UNIQUE NOT NULL,
    brand           VARCHAR(64) NOT NULL,
    model           VARCHAR(128) NOT NULL,
    body_type       body_type NOT NULL,
    rarity          car_rarity NOT NULL,
    cv              BIGINT NOT NULL CHECK (cv > 0),
    image_slug      VARCHAR(160) UNIQUE NOT NULL
);

CREATE TABLE seasons (
    id                  SERIAL PRIMARY KEY,
    number              INT UNIQUE NOT NULL,
    starts_at           TIMESTAMPTZ NOT NULL,
    ends_at             TIMESTAMPTZ NOT NULL,
    secret_car_model_id INT NOT NULL REFERENCES car_models(id),
    is_active           BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE cosmetic_items (
    id              SERIAL PRIMARY KEY,
    code            VARCHAR(64) UNIQUE NOT NULL,
    slot            cosmetic_slot NOT NULL,
    name            VARCHAR(128) NOT NULL,
    season_id       INT REFERENCES seasons(id)
);

CREATE TABLE users (
    id                  BIGSERIAL PRIMARY KEY,
    telegram_id         BIGINT UNIQUE NOT NULL,
    username            VARCHAR(64),
    display_name        VARCHAR(64) NOT NULL,
    avatar_url          TEXT,
    energy              INT NOT NULL DEFAULT 100 CHECK (energy >= 0),
    energy_updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    chat_muted_until    TIMESTAMPTZ,
    chat_banned_perm    BOOLEAN NOT NULL DEFAULT FALSE,
    trade_banned        BOOLEAN NOT NULL DEFAULT FALSE,
    account_banned      BOOLEAN NOT NULL DEFAULT FALSE,
    total_containers    INT NOT NULL DEFAULT 0,
    total_trades        INT NOT NULL DEFAULT 0,
    total_earned        BIGINT NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_cosmetics (
    user_id         BIGINT REFERENCES users(id) ON DELETE CASCADE,
    cosmetic_id     INT REFERENCES cosmetic_items(id),
    is_equipped     BOOLEAN NOT NULL DEFAULT FALSE,
    acquired_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, cosmetic_id)
);

CREATE TABLE user_season_state (
    user_id                 BIGINT REFERENCES users(id) ON DELETE CASCADE,
    season_id               INT REFERENCES seasons(id),
    balance                 BIGINT NOT NULL DEFAULT 2000 CHECK (balance >= 0),
    season_xp               INT NOT NULL DEFAULT 0 CHECK (season_xp >= 0),
    has_premium_pass        BOOLEAN NOT NULL DEFAULT FALSE,
    total_cv                BIGINT NOT NULL DEFAULT 0,
    accrued_passive_income  NUMERIC(14, 2) NOT NULL DEFAULT 0,
    passive_updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    season_likes_count      INT NOT NULL DEFAULT 0,
    season_earned           BIGINT NOT NULL DEFAULT 0,
    season_containers       INT NOT NULL DEFAULT 0,
    season_garages_visited  INT NOT NULL DEFAULT 0,
    transfer_completed      BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (user_id, season_id)
);

CREATE INDEX idx_uss_season_cv ON user_season_state (season_id, total_cv DESC);
CREATE INDEX idx_uss_season_likes ON user_season_state (season_id, season_likes_count DESC);

CREATE TABLE user_cars (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id        BIGINT NOT NULL REFERENCES users(id),
    season_id       INT NOT NULL REFERENCES seasons(id),
    model_id        INT NOT NULL REFERENCES car_models(id),
    acquired_via    VARCHAR(32) NOT NULL,
    is_showcased    BOOLEAN NOT NULL DEFAULT FALSE,
    lock_type       car_lock_type NOT NULL DEFAULT 'NONE',
    lock_ref_id     UUID,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    acquired_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_cars_active ON user_cars (owner_id, season_id) WHERE is_archived = FALSE;

CREATE TABLE car_history (
    id              BIGSERIAL PRIMARY KEY,
    user_car_id     UUID NOT NULL REFERENCES user_cars(id) ON DELETE CASCADE,
    from_user_id    BIGINT REFERENCES users(id),
    to_user_id      BIGINT REFERENCES users(id),
    event_type      VARCHAR(32) NOT NULL,
    price           BIGINT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE currency_ledger (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    season_id       INT NOT NULL REFERENCES seasons(id),
    delta           BIGINT NOT NULL,
    balance_after   BIGINT NOT NULL,
    reason          VARCHAR(40) NOT NULL,
    ref_id          TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE idempotency_keys (
    key             VARCHAR(128) PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    endpoint        VARCHAR(128) NOT NULL,
    response_status INT NOT NULL,
    response_body   JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE market_listings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    season_id       INT NOT NULL REFERENCES seasons(id),
    seller_id       BIGINT NOT NULL REFERENCES users(id),
    price           BIGINT NOT NULL CHECK (price > 0),
    total_cv        BIGINT NOT NULL,
    status          VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_market_active ON market_listings (season_id, status, created_at DESC);

CREATE TABLE market_listing_cars (
    listing_id      UUID REFERENCES market_listings(id) ON DELETE CASCADE,
    user_car_id     UUID UNIQUE REFERENCES user_cars(id),
    PRIMARY KEY (listing_id, user_car_id)
);

CREATE TABLE trade_offers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    season_id           INT NOT NULL REFERENCES seasons(id),
    listing_id          UUID REFERENCES market_listings(id),
    initiator_id        BIGINT NOT NULL REFERENCES users(id),
    recipient_id        BIGINT NOT NULL REFERENCES users(id),
    initiator_cash      BIGINT NOT NULL DEFAULT 0 CHECK (initiator_cash >= 0),
    recipient_cash      BIGINT NOT NULL DEFAULT 0 CHECK (recipient_cash >= 0),
    initiator_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    recipient_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    status              trade_status NOT NULL DEFAULT 'PENDING',
    expires_at          TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE trade_offer_cars (
    offer_id        UUID REFERENCES trade_offers(id) ON DELETE CASCADE,
    user_car_id     UUID REFERENCES user_cars(id),
    side            VARCHAR(12) NOT NULL CHECK (side IN ('INITIATOR', 'RECIPIENT')),
    PRIMARY KEY (offer_id, user_car_id)
);

CREATE TABLE minigame_sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             BIGINT NOT NULL REFERENCES users(id),
    season_id           INT NOT NULL REFERENCES seasons(id),
    mode                VARCHAR(16) NOT NULL CHECK (mode IN ('GUESS_CAR', 'GUESS_PRICE')),
    current_step        INT NOT NULL DEFAULT 1,
    correct_answers     INT NOT NULL DEFAULT 0,
    current_question    JSONB NOT NULL,
    status              VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_quest_progress (
    user_id         BIGINT REFERENCES users(id),
    season_id       INT REFERENCES seasons(id),
    quest_code      VARCHAR(48) NOT NULL,
    period_key      VARCHAR(16) NOT NULL,
    progress        BIGINT NOT NULL DEFAULT 0,
    target          BIGINT NOT NULL,
    claimed         BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (user_id, season_id, quest_code, period_key)
);

CREATE TABLE season_pass_rewards (
    season_id           INT REFERENCES seasons(id),
    level               INT NOT NULL CHECK (level BETWEEN 1 AND 30),
    track               VARCHAR(10) NOT NULL CHECK (track IN ('FREE', 'PREMIUM')),
    reward_type         pass_reward_type NOT NULL,
    reward_amount       INT,
    container_rarity    car_rarity,
    cosmetic_item_id    INT REFERENCES cosmetic_items(id),
    PRIMARY KEY (season_id, level, track)
);

CREATE TABLE pass_claims (
    user_id         BIGINT REFERENCES users(id),
    season_id       INT REFERENCES seasons(id),
    level           INT NOT NULL,
    track           VARCHAR(10) NOT NULL CHECK (track IN ('FREE', 'PREMIUM')),
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, season_id, level, track)
);

CREATE TABLE achievements (
    code            VARCHAR(48) PRIMARY KEY,
    category        VARCHAR(32) NOT NULL,
    title           VARCHAR(128) NOT NULL,
    description     TEXT NOT NULL,
    is_seasonal     BOOLEAN NOT NULL DEFAULT FALSE,
    target_value    BIGINT NOT NULL,
    reward_payload  JSONB NOT NULL
);

CREATE TABLE user_achievements (
    user_id             BIGINT REFERENCES users(id) ON DELETE CASCADE,
    achievement_code    VARCHAR(48) REFERENCES achievements(code),
    season_id           INT NOT NULL DEFAULT 0,
    progress            BIGINT NOT NULL DEFAULT 0,
    unlocked_at         TIMESTAMPTZ,
    claimed_at          TIMESTAMPTZ,
    PRIMARY KEY (user_id, achievement_code, season_id)
);

CREATE TABLE star_payments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             BIGINT NOT NULL REFERENCES users(id),
    telegram_charge_id  VARCHAR(128) UNIQUE NOT NULL,
    product_type        VARCHAR(24) NOT NULL,
    product_id          VARCHAR(64) NOT NULL,
    stars_amount        INT NOT NULL,
    status              VARCHAR(16) NOT NULL DEFAULT 'PAID',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE friendships (
    user_a          BIGINT REFERENCES users(id),
    user_b          BIGINT REFERENCES users(id),
    requester_id    BIGINT NOT NULL REFERENCES users(id),
    status          VARCHAR(16) NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_a, user_b),
    CHECK (user_a < user_b)
);

CREATE TABLE follows (
    follower_id     BIGINT REFERENCES users(id),
    target_id       BIGINT REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (follower_id, target_id),
    CHECK (follower_id <> target_id)
);

CREATE TABLE user_blocks (
    blocker_id      BIGINT REFERENCES users(id),
    blocked_id      BIGINT REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);

CREATE TABLE garage_likes (
    liker_id        BIGINT REFERENCES users(id),
    target_id       BIGINT REFERENCES users(id),
    season_id       INT REFERENCES seasons(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (liker_id, target_id, season_id)
);

CREATE TABLE notifications (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    type            VARCHAR(32) NOT NULL,
    payload         JSONB NOT NULL,
    is_read         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE chat_messages (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT REFERENCES users(id),
    is_system       BOOLEAN NOT NULL DEFAULT FALSE,
    content         VARCHAR(500) NOT NULL,
    is_deleted      BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE chat_reports (
    id              BIGSERIAL PRIMARY KEY,
    message_id      BIGINT NOT NULL REFERENCES chat_messages(id),
    reporter_id     BIGINT NOT NULL REFERENCES users(id),
    reason          VARCHAR(32) NOT NULL,
    status          VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (message_id, reporter_id)
);
