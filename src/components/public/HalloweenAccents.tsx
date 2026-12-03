// Winter & New Year Decorative Accents
export function WinterFrostCornerSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 44 44" className={className} fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" aria-hidden="true">
      {/* Radiating frost crystal rays from corner (0,0) */}
      <path d="M0 0 L42 0" strokeOpacity="0.4" />
      <path d="M0 0 L38 15" strokeOpacity="0.35" />
      <path d="M0 0 L29 29" strokeOpacity="0.45" />
      <path d="M0 0 L15 38" strokeOpacity="0.35" />
      <path d="M0 0 L0 42" strokeOpacity="0.4" />

      {/* Delicate snowflake facet arcs */}
      <path d="M14 0 L11 6 L6 11 L0 14" strokeOpacity="0.5" />
      <path d="M26 0 L20 9 L14 14 L9 20 L0 26" strokeOpacity="0.45" />
      <circle cx="15" cy="15" r="1.5" fill="currentColor" fillOpacity="0.65" />
      <circle cx="26" cy="10" r="1" fill="currentColor" fillOpacity="0.5" />
      <circle cx="10" cy="26" r="1" fill="currentColor" fillOpacity="0.5" />
    </svg>
  );
}

export const WaterFestivalCornerSvg = WinterFrostCornerSvg;
export const SpiderWebSvg = WinterFrostCornerSvg;

export const WINTER_FESTIVAL_STICKERS = [
  { icon: "❄️", label: "Winter" },
  { icon: "✨", label: "New Year" },
  { icon: "🎁", label: "Holiday" },
  { icon: "⭐", label: "2027" },
  { icon: "💎", label: "Special" },
];

export const WATER_FESTIVAL_STICKERS = WINTER_FESTIVAL_STICKERS;
export const HALLOWEEN_STICKERS = WINTER_FESTIVAL_STICKERS;

export function getWaterFestivalSticker(key: string) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash << 5) - hash + key.charCodeAt(i);
    hash |= 0;
  }
  return WINTER_FESTIVAL_STICKERS[Math.abs(hash) % WINTER_FESTIVAL_STICKERS.length];
}

export const getHalloweenSticker = getWaterFestivalSticker;
