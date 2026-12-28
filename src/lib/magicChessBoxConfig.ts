import { MAGIC_CHESS_REWARD_KEYS, magicChessUnits } from "./magicChessOdds";

export const MAGIC_CHESS_DIAMOND_PACKAGES = [
  55, 86, 165, 172, 257, 275, 344, 516, 565, 706, 1060, 1346, 1825,
].map((amount) => {
  const art =
    amount <= 55 ? 55
    : amount <= 172 ? 165
    : amount <= 344 ? 344
    : amount <= 706 ? 565
    : amount <= 1346 ? 1060
    : 1825;
  return {
    key: `mcgg-${amount}-diamonds`,
    label: `${amount} Diamonds`,
    image: `/images/packages/mcgg-${art}.webp`,
  };
});

const posterDiamond = (amount: number, rarity: "blue" | "red" | "gold") => ({
  key: `mcgg-${amount}-diamonds`,
  label: `${amount} Diamond`,
  icon: "diamonds" as const,
  rarity,
});

const posterWeekly = (units: 1 | 2 | 3 | 5) => ({
  key: units === 1 ? "mcgg-weekly-card" : "mcgg-weekly-card-" + units,
  label: units === 1 ? "Weekly Card" : "Weekly x" + units,
  icon: "mcgg-weekly" as const,
  rarity: units < 3 ? "red" as const : "gold" as const,
});

export const MAGIC_CHESS_POSTER_ROWS = [
  [55, 86, 165, 172, 257, 275].map((amount) => posterDiamond(amount, "blue")),
  [
    posterDiamond(344, "blue"),
    ...[516, 565, 706].map((amount) => posterDiamond(amount, "red")),
    ...[1060, 1346].map((amount) => posterDiamond(amount, "gold")),
  ],
  [
    posterDiamond(1825, "gold"),
    posterWeekly(1), posterWeekly(2), posterWeekly(3), posterWeekly(5),
  ],
] as const;

export const MAGIC_CHESS_BOX = {
  price: 1.29,
  chest: "/images/lucky-draw/magic-chess-gift-box-transparent.webp",
  poster: "/images/lucky-draw/magic-chess-packages-poster.webp",
  name: "Magic Chess: Go Go Lucky Box",
  rewardKeys: MAGIC_CHESS_REWARD_KEYS,
} as const;

const weeklyCards = MAGIC_CHESS_REWARD_KEYS.filter(key => key.startsWith("mcgg-weekly-card"));
export const MAGIC_CHESS_LABELS: Record<string, string> = Object.fromEntries([
  ...MAGIC_CHESS_DIAMOND_PACKAGES.map(item => [item.key, item.label]),
  ...weeklyCards.map(key => [key, magicChessUnits(key) === 1 ? "Weekly Card" : "Weekly Card \u00d7" + magicChessUnits(key)]),
]);

export const MAGIC_CHESS_ARTWORK: Record<string, string> = Object.fromEntries([
  ...MAGIC_CHESS_DIAMOND_PACKAGES.map(item => [item.key, item.image]),
  ...weeklyCards.map(key => [key, "/images/packages/mcgg-weekly-pass.webp"]),
]);

export const MAGIC_CHESS_PACKAGE_ROWS = MAGIC_CHESS_POSTER_ROWS.map(row =>
  row.map(({ key, rarity }) => ({
    key,
    label: MAGIC_CHESS_LABELS[key],
    image: MAGIC_CHESS_ARTWORK[key],
    rarity,
  })),
);

export const MAGIC_CHESS_REWARD_RARITY: Record<string, "blue" | "red" | "gold"> = Object.fromEntries(
  MAGIC_CHESS_PACKAGE_ROWS.flat().map(item => [item.key, item.rarity]),
);
