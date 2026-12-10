export type FreeFireBoxType = "standard" | "vip";
export type FreeFireRewardKey = "weekly" | "weekly-lite" | "monthly" | "3-in-1" | "diamonds-11500";

export const FREE_FIRE_BOX_CONFIG = {
  standard: { price: 0.69, campaignKey: "free-fire", name: "Free Fire Lucky Box", rewardKeys: ["weekly-lite", "weekly", "monthly", "3-in-1"] },
  vip: { price: 1.99, campaignKey: "free-fire-vip", name: "Free Fire VIP Lucky Box", rewardKeys: ["weekly", "diamonds-11500", "monthly", "3-in-1"] },
} as const;

export const FREE_FIRE_BOX_REWARD_LABELS: Record<FreeFireRewardKey, string> = {
  weekly: "Weekly", "weekly-lite": "Weekly Lite", monthly: "Monthly", "3-in-1": "3 in 1", "diamonds-11500": "11,500 Diamonds",
};

export function isFreeFireBoxType(value: unknown): value is FreeFireBoxType { return value === "standard" || value === "vip"; }
