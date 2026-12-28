import { MAGIC_CHESS_REWARD_RARITY } from "./magicChessBoxConfig";

export type FreeFireBoxType = "standard" | "vip";

export const FREE_FIRE_STANDARD_REWARD_KEYS = [
  "diamonds-25",
  "weekly-lite",
  "weekly-lite-2",
  "weekly-lite-3",
  "diamonds-100",
  "weekly-lite-5",
  "weekly",
  "diamonds-310",
  "weekly-2",
  "diamonds-520",
  "weekly-3",
  "monthly",
  "weekly-5",
  "3-in-1",
  "diamonds-5600",
] as const;

export const FREE_FIRE_VIP_REWARD_KEYS = [
  "weekly",
  "diamonds-11500",
  "monthly",
  "3-in-1",
] as const;

export const ALL_FREE_FIRE_REWARD_KEYS = [
  ...FREE_FIRE_STANDARD_REWARD_KEYS,
  "diamonds-11500",
] as const;

export type FreeFireRewardKey = (typeof ALL_FREE_FIRE_REWARD_KEYS)[number];

export type CaseRarityTier = "blue" | "purple" | "pink" | "red" | "gold";

export const FREE_FIRE_BOX_CONFIG = {
  standard: {
    price: 0.68,
    campaignKey: "free-fire",
    name: "Free Fire Lucky Box",
    poster: "/images/lucky-draw/free-fire-packages-poster.webp",
    rewardKeys: FREE_FIRE_STANDARD_REWARD_KEYS,
  },
  vip: {
    price: 1.99,
    campaignKey: "free-fire-vip",
    name: "Free Fire VIP Lucky Box",
    rewardKeys: FREE_FIRE_VIP_REWARD_KEYS,
  },
} as const;

export const FREE_FIRE_BOX_REWARD_LABELS: Record<FreeFireRewardKey, string> = {
  "diamonds-25": "25 Diamonds",
  "weekly-lite": "Weekly Lite",
  "weekly-lite-2": "Weekly Lite ×2",
  "weekly-lite-3": "Weekly Lite ×3",
  "diamonds-100": "100 Diamonds",
  "weekly-lite-5": "Weekly Lite ×5",
  weekly: "Weekly",
  "diamonds-310": "310 Diamonds",
  "weekly-2": "Weekly ×2",
  "diamonds-520": "520 Diamonds",
  "weekly-3": "Weekly ×3",
  monthly: "Monthly",
  "weekly-5": "Weekly ×5",
  "3-in-1": "3 in 1",
  "diamonds-5600": "5,600 Diamonds",
  "diamonds-11500": "11,500 Diamonds",
};

export const FREE_FIRE_DEFAULT_PROBABILITIES: Record<FreeFireRewardKey, number> = {
  "diamonds-25": 40,
  "weekly-lite": 50,
  "weekly-lite-2": 10,
  "weekly-lite-3": 0,
  "diamonds-100": 0,
  "weekly-lite-5": 0,
  weekly: 0,
  "diamonds-310": 0,
  "weekly-2": 0,
  "diamonds-520": 0,
  "weekly-3": 0,
  monthly: 0,
  "weekly-5": 0,
  "3-in-1": 0,
  "diamonds-5600": 0,
  "diamonds-11500": 25,
};

export const REWARD_RARITY_TIER: Record<string, CaseRarityTier> = {
  ...MAGIC_CHESS_REWARD_RARITY,
  // Free Fire Standard & VIP (matches poster rarity colors)
  "diamonds-25": "blue",
  "weekly-lite": "blue",
  "weekly-lite-2": "blue",
  "weekly-lite-3": "blue",
  "diamonds-100": "blue",
  weekly: "blue",
  "weekly-2": "blue",
  "weekly-lite-5": "red",
  "diamonds-310": "red",
  "diamonds-520": "red",
  "weekly-3": "red",
  monthly: "gold",
  "weekly-5": "gold",
  "3-in-1": "gold",
  "diamonds-5600": "gold",
  "diamonds-11500": "gold",
  // Mobile Legends
  "55-diamonds": "blue",
  "weekly-diamond-pass": "purple",
  "343-diamonds": "pink",
  "2987-diamonds": "gold",
};

export function getRewardRarity(rewardKey: string): CaseRarityTier {
  return REWARD_RARITY_TIER[rewardKey] ?? "blue";
}

export function isFreeFireBoxType(value: unknown): value is FreeFireBoxType {
  return value === "standard" || value === "vip";
}
