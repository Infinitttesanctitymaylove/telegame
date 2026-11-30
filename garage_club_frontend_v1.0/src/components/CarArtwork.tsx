import { useEffect, useState } from "react";
import { carImageUrl, RARITY_STYLE } from "../constants";
import { BodyType, CarRarity } from "../types";

interface Props {
  slug: string;
  rarity: CarRarity;
  alt: string;
  bodyType?: BodyType;
  className?: string;
}

const SILHOUETTE_PATHS: Record<BodyType, string> = {
  Coupe: "M22 64 L28 50 L54 44 L86 30 L132 30 L164 46 L184 52 L188 64 Z",
  Sedan: "M18 64 L22 50 L48 45 L72 30 L134 30 L158 45 L186 50 L188 64 Z",
  Hatchback: "M24 64 L28 48 L52 43 L74 28 L142 28 L168 46 L182 52 L184 64 Z",
  SUV: "M18 64 L22 44 L46 40 L60 22 L156 22 L172 42 L186 46 L188 64 Z",
  Roadster: "M20 64 L26 52 L56 46 L82 38 L126 42 L154 46 L184 52 L188 64 Z",
  "Wagon / Liftback": "M18 64 L22 48 L50 43 L72 28 L158 28 L178 46 L188 52 L188 64 Z",
  "Track / Race": "M16 64 L24 52 L54 46 L86 32 L134 32 L162 46 L182 40 L190 40 L188 64 Z",
  Pickup: "M16 64 L20 46 L50 44 L66 24 L124 24 L128 44 L186 44 L188 64 Z",
};

const CARD_ACCENT: Record<CarRarity, { bottomGlow: string; bar: string; ring: string }> = {
  Common: {
    bottomGlow: "from-slate-950/85 via-slate-900/20 to-transparent",
    bar: "bg-slate-400/70",
    ring: "ring-white/10",
  },
  Uncommon: {
    bottomGlow: "from-emerald-950/90 via-emerald-900/20 to-transparent",
    bar: "bg-emerald-400",
    ring: "ring-emerald-400/25",
  },
  Rare: {
    bottomGlow: "from-blue-950/90 via-blue-900/25 to-transparent",
    bar: "bg-blue-400",
    ring: "ring-blue-400/30",
  },
  Epic: {
    bottomGlow: "from-purple-950/90 via-purple-900/25 to-transparent",
    bar: "bg-purple-400",
    ring: "ring-purple-400/35",
  },
  Legendary: {
    bottomGlow: "from-amber-950/90 via-amber-800/25 to-transparent",
    bar: "bg-amber-400",
    ring: "ring-amber-400/45",
  },
  Mythic: {
    bottomGlow: "from-rose-950/90 via-rose-800/30 to-transparent",
    bar: "bg-rose-400",
    ring: "ring-rose-400/50",
  },
  Secret: {
    bottomGlow: "from-indigo-950/95 via-yellow-500/20 to-transparent",
    bar: "bg-gradient-to-r from-yellow-300 via-amber-400 to-indigo-400",
    ring: "ring-yellow-300/60",
  },
};

export function CarArtwork({ slug, rarity, alt, bodyType = "Coupe", className = "h-24" }: Props) {
  const url = carImageUrl(slug);
  const style = RARITY_STYLE[rarity];
  const accent = CARD_ACCENT[rarity];
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [slug]);

  return (
    <div
      className={`group relative flex items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br ${style.glow} ring-1 ring-inset ${accent.ring} ${className}`}
    >
      {!imgError && url ? (
        <>
          <img
            src={url}
            alt={alt}
            onError={() => setImgError(true)}
            className="h-full w-full object-cover object-center contrast-[1.08] saturate-[1.16] brightness-[0.95] transition-transform duration-300 group-hover:scale-105"
            loading="lazy"
          />
          <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_24px_rgba(2,6,23,0.7)]" />
          <div className={`pointer-events-none absolute inset-0 bg-gradient-to-t ${accent.bottomGlow}`} />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-white/[0.06] to-transparent" />
          <div className={`pointer-events-none absolute bottom-0 left-0 right-0 h-[3px] ${accent.bar}`} />
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center px-3">
          <svg
            viewBox="0 0 206 86"
            className={`h-full max-h-20 w-full opacity-85 drop-shadow ${style.text}`}
            fill="none"
          >
            <line x1="12" y1="74" x2="194" y2="74" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2" />
            <path
              d={SILHOUETTE_PATHS[bodyType] || SILHOUETTE_PATHS.Coupe}
              fill="currentColor"
              fillOpacity="0.22"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <circle cx="56" cy="64" r="11" fill="#0f172a" stroke="currentColor" strokeWidth="3" />
            <circle cx="56" cy="64" r="4" fill="currentColor" fillOpacity="0.7" />
            <circle cx="152" cy="64" r="11" fill="#0f172a" stroke="currentColor" strokeWidth="3" />
            <circle cx="152" cy="64" r="4" fill="currentColor" fillOpacity="0.7" />
          </svg>
        </div>
      )}
    </div>
  );
}