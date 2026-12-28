// Preserve artwork for historical orders.
export const MLBB_DIAMOND_PACKAGES = [
  55, 86, 165, 172, 257, 275, 343, 344, 429, 430, 514, 516, 565,
].map(amount => {
  const art = amount <= 55 ? 56 : amount <= 86 ? 112 : amount <= 275 ? 223 : amount <= 430 ? 336 : 570;
  return {
    key: `${amount}-diamonds`,
    label: `${amount} Diamonds`,
    image: `/images/packages/mlbb-${art}.webp`,
  };
});

// Display-only poster. Historical reward artwork above remains keyed by the original package IDs.
const posterDiamond = (amount: number, rarity: "blue" | "red" | "gold") => ({ label: `${amount} Diamond`, icon: "diamonds" as const, rarity });
export const MLBB_POSTER_ROWS = [
  [55, 86, 165, 172, 257, 514].map(amount => posterDiamond(amount, "blue")),
  [
    posterDiamond(275, "blue"),
    ...[343, 344, 429, 430, 516].map(amount => posterDiamond(amount, "red")),
  ],
  [
    posterDiamond(556, "gold"),
    { label: "Weekly", icon: "weekly" as const, rarity: "red" as const },
    { label: "Weekly x2", icon: "weekly" as const, rarity: "red" as const },
    { label: "Weekly x3", icon: "weekly" as const, rarity: "gold" as const },
    { label: "Weekly x5", icon: "weekly" as const, rarity: "gold" as const },
    { label: "Monthly Elite Pack", icon: "monthly" as const, rarity: "gold" as const },
    { label: "Weekly Elite Pack", icon: "elite" as const, rarity: "gold" as const },
  ],
] as const;

export const MLBB_BOX = {
  price: 1.29,
  chest: "/images/lucky-draw/mobile-legends-gift-box-transparent.webp",
  poster: "/images/lucky-draw/mlbb-packages-poster.webp",
  name: "Mobile Legends Lucky Box",
  rewardKeys: ["55-diamonds"],
} as const;

export const MLBB_LABELS: Record<string, string> = { "55-diamonds": "55 Diamonds" };
export const MLBB_ARTWORK: Record<string, string> = Object.fromEntries(
  MLBB_DIAMOND_PACKAGES.map(item => [item.key, item.image]),
);
