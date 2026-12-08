export type RobuxBoxType = "standard" | "vip";
export type RobuxRewardKey =
  | "robux-25"
  | "robux-100"
  | "robux-500"
  | "robux-1000"
  | "robux-2000"
  | "robux-10000";

export const ROBUX_BOX_CONFIG = {
  standard: {
    price: 0.49,
    campaignKey: "robux",
    campaignId: "robux-launch",
    name: "Robux Lucky Box",
    rewardKeys: ["robux-25", "robux-100", "robux-500", "robux-1000"] as const,
  },
  vip: {
    price: 1.99,
    campaignKey: "robux-vip",
    campaignId: "robux-vip-launch",
    name: "Robux VIP Lucky Box",
    rewardKeys: ["robux-100", "robux-500", "robux-2000", "robux-10000"] as const,
  },
} as const;

export const ROBUX_REWARD_SKUS: Record<RobuxRewardKey, string> = {
  "robux-25": "roblox_send_25",
  "robux-100": "roblox_send_100",
  "robux-500": "roblox_send_500",
  "robux-1000": "roblox_send_1000",
  "robux-2000": "roblox_send_2000",
  "robux-10000": "roblox_send_10000",
};

export const ROBUX_BOX_REWARD_LABELS: Record<RobuxRewardKey, string> = {
  "robux-25": "25 Robux",
  "robux-100": "100 Robux",
  "robux-500": "500 Robux",
  "robux-1000": "1,000 Robux",
  "robux-2000": "2,000 Robux",
  "robux-10000": "10,000 Robux",
};

export function isRobuxBoxType(value: unknown): value is RobuxBoxType {
  return value === "standard" || value === "vip";
}

export function normalizeRobloxUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return /^[A-Za-z0-9_]{3,20}$/.test(clean) ? clean : null;
}
