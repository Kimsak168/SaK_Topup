import mongoose, { Document, Model, Schema } from "mongoose";
import { ALL_FREE_FIRE_REWARD_KEYS, type FreeFireRewardKey } from "@/lib/freeFireBoxConfig";

export interface IFreeFireDrawReward {
  key: FreeFireRewardKey;
  label: string;
  supplierProductCode: string;
  image?: string;
  probability: number;
  inventoryLimit: number;
  awardedCount: number;
  isEnabled: boolean;
}

export interface IFreeFireDrawCampaign extends Document {
  key: string;
  campaignId: string;
  isEnabled: boolean;
  paidBoxEnabled: boolean;
  maxEntries: number;
  entriesIssued: number;
  rewards: IFreeFireDrawReward[];
  updatedAt: Date;
}

const FreeFireDrawRewardSchema = new Schema<IFreeFireDrawReward>({
  key: { type: String, enum: [...ALL_FREE_FIRE_REWARD_KEYS], required: true },
  label: { type: String, required: true, trim: true, maxlength: 80 },
  supplierProductCode: { type: String, required: true, trim: true, maxlength: 160 },
  image: { type: String, trim: true, maxlength: 500 },
  probability: { type: Number, required: true, min: 0, max: 100 },
  inventoryLimit: { type: Number, required: true, min: 0, default: 0 },
  awardedCount: { type: Number, required: true, min: 0, default: 0 },
  isEnabled: { type: Boolean, default: true },
}, { _id: false });

const FreeFireDrawCampaignSchema = new Schema<IFreeFireDrawCampaign>({
  key: { type: String, required: true, unique: true, default: "free-fire" },
  campaignId: { type: String, required: true, trim: true, default: "free-fire-launch" },
  isEnabled: { type: Boolean, default: false },
  paidBoxEnabled: { type: Boolean, default: true },
  maxEntries: { type: Number, required: true, min: 1, default: 1000 },
  entriesIssued: { type: Number, required: true, min: 0, default: 0 },
  rewards: { type: [FreeFireDrawRewardSchema], default: [] },
}, { timestamps: true });

export const FreeFireDrawCampaign: Model<IFreeFireDrawCampaign> =
  mongoose.models.FreeFireDrawCampaign || mongoose.model<IFreeFireDrawCampaign>("FreeFireDrawCampaign", FreeFireDrawCampaignSchema);
