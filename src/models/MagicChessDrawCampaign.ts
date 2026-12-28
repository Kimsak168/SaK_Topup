import mongoose, { Document, Model, Schema } from "mongoose";

import { MAGIC_CHESS_REWARD_KEYS } from "@/lib/magicChessOdds";

export const MAGIC_CHESS_DRAW_REWARD_IDS = MAGIC_CHESS_REWARD_KEYS;

export type MagicChessDrawRewardId = (typeof MAGIC_CHESS_DRAW_REWARD_IDS)[number];

export interface IMagicChessDrawReward {
  rewardId: MagicChessDrawRewardId;
  gameCategory: "magic-chess";
  productSku: string;
  rewardName: string;
  productImage: string;
  probability: number;
  inventoryLimit: number;
  awardedCount: number;
  isActive: boolean;
}

export interface IMagicChessDrawCampaign extends Document {
  key: "magic-chess";
  campaignId: string;
  isEnabled: boolean;
  paidBoxEnabled: boolean;
  maxEntries: number;
  entriesIssued: number;
  configurationVersion: number;
  rewards: IMagicChessDrawReward[];
  updatedAt: Date;
}

const MagicChessDrawRewardSchema = new Schema<IMagicChessDrawReward>({
  rewardId: { type: String, enum: MAGIC_CHESS_DRAW_REWARD_IDS, required: true },
  gameCategory: { type: String, enum: ["magic-chess"], required: true, default: "magic-chess" },
  productSku: { type: String, required: true, trim: true, maxlength: 160 },
  rewardName: { type: String, required: true, trim: true, maxlength: 100 },
  productImage: { type: String, required: true, trim: true, maxlength: 500 },
  probability: { type: Number, required: true, min: 0, max: 100, default: 0 },
  inventoryLimit: { type: Number, required: true, min: 0, default: 0 },
  awardedCount: { type: Number, required: true, min: 0, default: 0 },
  isActive: { type: Boolean, default: true },
}, { _id: false });

const MagicChessDrawCampaignSchema = new Schema<IMagicChessDrawCampaign>({
  key: { type: String, required: true, unique: true, default: "magic-chess" },
  campaignId: { type: String, required: true, trim: true, default: "magic-chess-launch" },
  isEnabled: { type: Boolean, default: false },
  paidBoxEnabled: { type: Boolean, default: true },
  maxEntries: { type: Number, required: true, min: 1, default: 1000 },
  entriesIssued: { type: Number, required: true, min: 0, default: 0 },
  configurationVersion: { type: Number, required: true, min: 0, default: 1 },
  rewards: { type: [MagicChessDrawRewardSchema], default: [] },
}, { timestamps: true });

export const MagicChessDrawCampaign: Model<IMagicChessDrawCampaign> =
  mongoose.models.MagicChessDrawCampaign ||
  mongoose.model<IMagicChessDrawCampaign>("MagicChessDrawCampaign", MagicChessDrawCampaignSchema);
