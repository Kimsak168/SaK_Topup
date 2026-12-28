export function splitMagicChessOdds<T extends MagicChessOddsReward>(rewards: readonly T[]): T[] {
  const count = rewards.filter(reward => reward.isActive).length;
  if (!count) return [...rewards];
  const share = Math.floor(10_000 / count);
  const extra = 10_000 % count;
  let index = 0;
  return rewards.map(reward => reward.isActive
    ? { ...reward, probability: (share + (index++ < extra ? 1 : 0)) / 100 }
    : reward);
}

export interface MagicChessOddsReward {
  rewardId: string;
  probability: number;
  isActive: boolean;
}

// Draw order follows the prize chart, from left to right within each tier.
const defaultOdds = {
  "mcgg-55-diamonds": 40,
  "mcgg-86-diamonds": 26,
  "mcgg-165-diamonds": 10,
  "mcgg-172-diamonds": 6,
  "mcgg-257-diamonds": 4,
  "mcgg-275-diamonds": 3,
  "mcgg-344-diamonds": 2,
  "mcgg-weekly-card": 3.5,
  "mcgg-516-diamonds": 1.5,
  "mcgg-565-diamonds": 1,
  "mcgg-706-diamonds": 0.8,
  "mcgg-weekly-card-2": 0.7,
  "mcgg-1060-diamonds": 0.5,
  "mcgg-1346-diamonds": 0.4,
  "mcgg-1825-diamonds": 0.3,
  "mcgg-weekly-card-3": 0.2,
  "mcgg-weekly-card-5": 0.1,
} as const;

export type MagicChessRewardKey = keyof typeof defaultOdds;
export const MAGIC_CHESS_REWARD_KEYS = Object.keys(defaultOdds) as MagicChessRewardKey[];
export const MAGIC_CHESS_DEFAULT_ODDS: Readonly<Record<string, number>> = defaultOdds;
export const MAGIC_CHESS_ODDS_CONFIGURATION_VERSION = 6;

// Persisted reward keys determine the units owed, including after a change of odds.
export function magicChessUnits(rewardId: string) {
  switch (rewardId) {
    case "mcgg-weekly-card-2": return 2;
    case "mcgg-weekly-card-3": return 3;
    case "mcgg-weekly-card-5": return 5;
    default: return 1;
  }
}

export function magicChessBasisPoints(probability: number): number | null {
  if (!Number.isFinite(probability) || probability < 0 || probability > 100) return null;
  const points = Math.round(probability * 100);
  return Math.abs(probability * 100 - points) < 0.000001 ? points : null;
}

export function hasValidMagicChessOdds(rewards: readonly MagicChessOddsReward[]): boolean {
  const ids = new Set<string>();
  let total = 0;
  for (const reward of rewards) {
    const points = magicChessBasisPoints(reward.probability);
    if (points === null || typeof reward.isActive !== "boolean" || ids.has(reward.rewardId)) return false;
    ids.add(reward.rewardId);
    if (reward.isActive) total += points;
  }
  return total === 10_000;
}

// The caller supplies a cryptographically secure integer from 0 through 9,999.
export function selectMagicChessReward<T extends MagicChessOddsReward>(rewards: readonly T[], roll: number): T | null {
  if (!Number.isInteger(roll) || roll < 0 || roll >= 10_000 || !hasValidMagicChessOdds(rewards)) return null;
  let boundary = 0;
  for (const reward of rewards) {
    if (!reward.isActive) continue;
    boundary += Math.round(reward.probability * 100);
    if (roll < boundary) return reward;
  }
  return null;
}
