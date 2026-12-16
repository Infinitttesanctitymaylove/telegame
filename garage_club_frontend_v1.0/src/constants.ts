import { getIntlLocale } from "./i18n";
import { BodyType, CarRarity } from "./types";

export const RARITIES: CarRarity[] = [
  "Common",
  "Uncommon",
  "Rare",
  "Epic",
  "Legendary",
  "Mythic",
  "Secret",
];

export const BODY_TYPES: BodyType[] = [
  "Coupe",
  "Sedan",
  "Hatchback",
  "SUV",
  "Roadster",
  "Wagon / Liftback",
  "Track / Race",
  "Pickup",
];

export const CONTAINERS: {
  rarity: CarRarity;
  price: number;
  energyPrice: number;
  subtitle: string;
}[] = [
  { rarity: "Common", price: 1_000, energyPrice: 10, subtitle: "98.9% Common · 1% Unc · 0.1% Rare" },
  { rarity: "Uncommon", price: 2_500, energyPrice: 20, subtitle: "98.9% Unc · 1% Rare · 0.1% Epic" },
  { rarity: "Rare", price: 6_000, energyPrice: 50, subtitle: "98.9% Rare · 1% Epic · 0.1% Leg" },
  { rarity: "Epic", price: 25_000, energyPrice: 100, subtitle: "98.9% Epic · 1% Leg · 0.1% Mythic" },
  { rarity: "Legendary", price: 140_000, energyPrice: 180, subtitle: "98.9% Leg · 1% Mythic · 0.1% Secret" },
  { rarity: "Mythic", price: 900_000, energyPrice: 300, subtitle: "99.5% Mythic · 0.5% Secret" },
];

export const CRAFT_RECIPES: { from: CarRarity; to: CarRarity; required: number }[] = [
  { from: "Common", to: "Uncommon", required: 5 },
  { from: "Uncommon", to: "Rare", required: 5 },
  { from: "Rare", to: "Epic", required: 5 },
  { from: "Epic", to: "Legendary", required: 5 },
  { from: "Legendary", to: "Mythic", required: 5 },
  { from: "Mythic", to: "Secret", required: 10 },
];

export const RARITY_STYLE: Record<
  CarRarity,
  { badge: string; border: string; glow: string; text: string }
> = {
  Common: {
    badge: "bg-slate-700 text-slate-200",
    border: "border-slate-700",
    glow: "from-slate-700/30 to-slate-900",
    text: "text-slate-300",
  },
  Uncommon: {
    badge: "bg-emerald-900/80 text-emerald-300",
    border: "border-emerald-700/60",
    glow: "from-emerald-600/25 to-slate-900",
    text: "text-emerald-400",
  },
  Rare: {
    badge: "bg-blue-900/80 text-blue-300",
    border: "border-blue-600/60",
    glow: "from-blue-600/25 to-slate-900",
    text: "text-blue-400",
  },
  Epic: {
    badge: "bg-purple-900/80 text-purple-300",
    border: "border-purple-600/60",
    glow: "from-purple-600/25 to-slate-900",
    text: "text-purple-400",
  },
  Legendary: {
    badge: "bg-amber-900/80 text-amber-300",
    border: "border-amber-500/70",
    glow: "from-amber-500/30 to-slate-900",
    text: "text-amber-400",
  },
  Mythic: {
    badge: "bg-rose-900/80 text-rose-300",
    border: "border-rose-500/70",
    glow: "from-rose-600/30 to-slate-900",
    text: "text-rose-400",
  },
  Secret: {
    badge: "bg-indigo-950 text-yellow-300 border border-yellow-400/60",
    border: "border-yellow-400/80",
    glow: "from-yellow-500/30 via-indigo-900/50 to-slate-950",
    text: "text-yellow-300",
  },
};

export function fmtMoney(val: number): string {
  return "$" + Math.round(val).toLocaleString(getIntlLocale());
}

const API_URL =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? "/api/v1" : "http://127.0.0.1:8080/api/v1");
const API_ORIGIN = API_URL.replace(/\/api\/v1\/?$/, "");

export function carImageUrl(slug: string): string {
  const cdn = (import.meta.env.VITE_CDN_URL || "").replace(/\/$/, "");
  if (cdn) return `${cdn}/${slug}`;
  return `${API_ORIGIN}/static/cars/${slug}`;
}

export function containerImageUrl(rarity: CarRarity): string {
  return `/containers/${rarity.toLowerCase()}.webp`;
}
