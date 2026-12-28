import mongoose, { Document, Model, Schema } from "mongoose";

export const MLBB_DRAW_REWARD_IDS = [
  "weekly-diamond-pass",
  "55-diamonds",
  "343-diamonds",
  "2987-diamonds",
  "12-diamonds",
  "19-diamonds",
  "28-diamonds",
  "44-diamonds",
  "59-diamonds",
  "85-diamonds",
  "165-diamonds",
  "170-diamonds",
  "240-diamonds",
  "275-diamonds",
  "296-diamonds",
  "408-diamonds",
  "565-diamonds",
  "568-diamonds",
  "weekly-elite-pack",
  "mlbb-weekly",
  "monthly-elite-pack",
  "twilight",
] as const;

export type MlbbDrawRewardId = (typeof MLBB_DRAW_REWARD_IDS)[number];

export interface IMlbbDrawReward {
  rewardId: MlbbDrawRewardId;
  gameCategory: "mobile-legends";
  productSku: string;
  rewardName: string;
  productImage: string;
  probability: number;
  inventoryLimit: number;
  awardedCount: number;
  isActive: boolean;
}

export interface IMlbbDrawCampaign extends Document {
  key: "mobile-legends";
  campaignId: string;
  isEnabled: boolean;
  paidBoxEnabled: boolean;
  maxEntries: number;
  entriesIssued: number;
  configurationVersion: number;
  rewards: IMlbbDrawReward[];
  updatedAt: Date;
}

const MlbbDrawRewardSchema = new Schema<IMlbbDrawReward>({
  rewardId: { type: String, enum: MLBB_DRAW_REWARD_IDS, required: true },
  gameCategory: { type: String, enum: ["mobile-legends"], required: true, default: "mobile-legends" },
  productSku: { type: String, required: true, trim: true, maxlength: 160 },
  rewardName: { type: String, required: true, trim: true, maxlength: 100 },
  productImage: { type: String, required: true, trim: true, maxlength: 500 },
  probability: { type: Number, required: true, min: 0, max: 100, default: 0 },
  inventoryLimit: { type: Number, required: true, min: 0, default: 0 },
  awardedCount: { type: Number, required: true, min: 0, default: 0 },
  isActive: { type: Boolean, default: true },
}, { _id: false });

const MlbbDrawCampaignSchema = new Schema<IMlbbDrawCampaign>({
  key: { type: String, required: true, unique: true, default: "mobile-legends" },
  campaignId: { type: String, required: true, trim: true, default: "mlbb-launch" },
  isEnabled: { type: Boolean, default: false },
  paidBoxEnabled: { type: Boolean, default: false },
  maxEntries: { type: Number, required: true, min: 1, default: 1000 },
  entriesIssued: { type: Number, required: true, min: 0, default: 0 },
  configurationVersion: { type: Number, required: true, min: 0, default: 0 },
  rewards: { type: [MlbbDrawRewardSchema], default: [] },
}, { timestamps: true });

export const MlbbDrawCampaign: Model<IMlbbDrawCampaign> =
  mongoose.models.MlbbDrawCampaign || mongoose.model<IMlbbDrawCampaign>("MlbbDrawCampaign", MlbbDrawCampaignSchema);
