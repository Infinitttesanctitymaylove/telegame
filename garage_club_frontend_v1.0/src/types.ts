export type CarRarity =
  | "Common"
  | "Uncommon"
  | "Rare"
  | "Epic"
  | "Legendary"
  | "Mythic"
  | "Secret";

export type BodyType =
  | "Coupe"
  | "Sedan"
  | "Hatchback"
  | "SUV"
  | "Roadster"
  | "Wagon / Liftback"
  | "Track / Race"
  | "Pickup";

export type MileageTier = "ZERO" | "LOW" | "MEDIUM" | "HIGH" | "HUGE";
export type DocsTier = "IDEAL" | "CLEAN" | "DUPLICATE" | "TAXI";

export type TabKey = "home" | "garage" | "rating" | "activities" | "friends";

export interface CarModelOut {
  id: number;
  code: string;
  brand: string;
  model: string;
  body_type: BodyType;
  rarity: CarRarity;
  cv: number;
  npc_sell_price: number;
  image_slug: string;
  year_min?: number;
  year_max?: number;
}

export interface UserCarOut {
  id: string;
  model: CarModelOut;
  acquired_via: string;
  is_showcased: boolean;
  lock_type: "NONE" | "MARKET_LISTING" | "MARKET_OFFER" | "DIRECT_TRADE";
  acquired_at: string;
  year?: number | null;
  mileage_km?: number | null;
  mileage_tier?: MileageTier | null;
  docs_tier?: DocsTier | null;
  final_cv?: number;
  npc_sell_price?: number;
  cv_multiplier?: number;
  vasya_payout?: number;
}

export interface CarHistoryOut {
  event_type: string;
  from_user_id: number | null;
  to_user_id: number | null;
  price: number | null;
  created_at: string;
}

export interface UserCarDetailOut extends UserCarOut {
  history: CarHistoryOut[];
}

export interface DashboardResponse {
  user_id: number;
  display_name: string;
  avatar_url?: string | null;
  balance: number;
  energy: number;
  energy_max: number;
  total_cv: number;
  passive_per_hour: number;
  passive_accrued: number;
  passive_cap: number;
  season_level: number;
  season_xp: number;
  has_premium_pass: boolean;
  unread_notifications: number;
  profile_level: number;
  profile_xp: number;
  profile_xp_current: number;
  profile_xp_next: number;
}

export interface VasyaOrderOut {
  slot_index: number;
  tier: "MASS" | "MEDIUM" | "SPECIAL";
  multiplier: number;
  payout_pct: number;
  xp_bonus: number;
  allowed_rarities: CarRarity[] | null;
  brand: string | null;
  body_type: BodyType | null;
  model_id: number | null;
  model_name: string | null;
  quality_kind: "DOCS" | "MILEAGE";
  quality_value: string;
  claimed: boolean;
  matching_cars: UserCarOut[];
}

export interface VasyaOrdersResponse {
  day_key: string;
  next_reset_at: string;
  orders: VasyaOrderOut[];
}

export interface OpenContainerResponse {
  user_car: UserCarOut;
  is_secret_from_mythic: boolean;
  new_balance: number;
}

export interface MarketListingOut {
  id: string;
  seller_id: number;
  seller_name: string;
  price: number;
  total_cv: number;
  status: string;
  cars: UserCarOut[];
  created_at: string;
}

export type TradeStatus =
  | "PENDING"
  | "ACCEPTED_WAIT_CONFIRM"
  | "COMPLETED"
  | "CANCELLED"
  | "REJECTED"
  | "EXPIRED";

export interface TradeOfferOut {
  id: string;
  listing_id: string | null;
  initiator_id: number;
  initiator_name: string;
  recipient_id: number;
  recipient_name: string;
  initiator_cash: number;
  recipient_cash: number;
  initiator_confirmed: boolean;
  recipient_confirmed: boolean;
  status: TradeStatus;
  expires_at: string;
  initiator_cars: UserCarOut[];
  recipient_cars: UserCarOut[];
}

export interface PublicProfileOut {
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  season_level: number;
  profile_level?: number;
  has_premium_pass: boolean;
  total_cv: number;
  season_likes_count: number;
  friends_count: number;
  followers_count: number;
  is_self: boolean;
  is_liked: boolean;
  is_following: boolean;
  friendship_status: "NONE" | "PENDING_SENT" | "PENDING_RECEIVED" | "ACCEPTED";
  showcase: UserCarOut[];
  created_at: string;
}

export interface UserSearchItem {
  user_id: number;
  display_name: string;
  total_cv: number;
  season_level: number;
}

export interface MinigameQuestionOut {
  step: number;
  image_slug: string;
  car_label: string | null;
  options: string[];
  expires_at: string;
}

export interface MinigameStartResponse {
  session_id: string;
  energy_left: number;
  question: MinigameQuestionOut;
}

export interface MinigameAnswerResponse {
  correct: boolean;
  correct_answers: number;
  can_claim: boolean;
  reward_preview: number | null;
  finished: boolean;
  won_container: string | null;
  xp_gained: number;
  next_question: MinigameQuestionOut | null;
}

export interface WheelSector {
  id: string;
  type: "CASH" | "ENERGY" | "XP" | "CONTAINER";
  label: string;
  amount: number | null;
  container_rarity: CarRarity | null;
  color: string;
}

export interface WheelStatusResponse {
  spins_used: number;
  daily_limit: number;
  spins_left: number;
  is_newbie_week: boolean;
  newbie_days_left: number;
  newbie_until: string;
  reward_multiplier: number;
  next_reset_at: string;
  wheel_tier?: CarRarity;
  next_wheel_tier?: CarRarity | null;
  sectors: WheelSector[];
}

export interface WheelSpinResponse {
  sector_index: number;
  sector: WheelSector;
  dropped_car: CarModelOut | null;
  spins_left: number;
  daily_limit: number;
  is_newbie_week: boolean;
  newbie_days_left: number;
  new_balance: number;
}

export interface DuelOut {
  id: string;
  creator_id: number;
  creator_name: string;
  creator_avatar: string | null;
  target_id: number | null;
  target_name: string | null;
  opponent_id: number | null;
  opponent_name: string | null;
  bet_amount: number;
  fee_amount: number;
  payout_amount: number;
  status: "OPEN" | "COMPLETED" | "CANCELLED" | "EXPIRED";
  winner_id: number | null;
  winner_name: string | null;
  creator_car: CarModelOut | null;
  opponent_car: CarModelOut | null;
  expires_at: string;
  created_at: string;
}

export interface QuestItem {
  code: string;
  title: string;
  description?: string;
  progress: number;
  target: number;
  xp: number;
  energy?: number;
  claimed: boolean;
}

export interface QuestsResponse {
  daily: QuestItem[];
  weekly: QuestItem[];
  daily_bonus_claimed: boolean;
  weekly_bonus_claimed: boolean;
  daily_bonus_xp?: number;
  weekly_bonus_xp?: number;
}

export interface PassRewardItem {
  level: number;
  track: "FREE" | "PREMIUM";
  reward_type: "CASH" | "ENERGY" | "CONTAINER" | "COSMETIC" | "SECRET_CAR";
  reward_amount: number | null;
  container_rarity: CarRarity | null;
  cosmetic_item_id: number | null;
  claimed: boolean;
}

export interface PassResponse {
  season_number: number;
  season_xp: number;
  level: number;
  has_premium_pass: boolean;
  rewards: PassRewardItem[];
}

export interface AchievementItem {
  code: string;
  category: string;
  title: string;
  description: string;
  is_seasonal: boolean;
  target: number;
  progress: number;
  unlocked: boolean;
  claimed: boolean;
  reward: Record<string, unknown>;
}

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  value: number;
  cars_count?: number;
}

export interface ChatMessageItem {
  id: number;
  is_system: boolean;
  user_id: number | null;
  display_name: string;
  avatar_url: string | null;
  content: string;
  created_at: string;
  expires_at?: string;
}

export interface NotificationItem {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
}
