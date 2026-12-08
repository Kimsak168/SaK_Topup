import mongoose, { Document, Model, Schema } from "mongoose";

export interface IRobuxDrawReward {
  key: string;
  label: string;
  supplierProductCode: string;
  probability: number;
  inventoryLimit: number | null;
  awardedCount: number;
  isEnabled: boolean;
  image?: string | null;
}

export interface IRobuxDrawCampaign extends Document {
  key: "robux" | "robux-vip";
  campaignId: string;
  paidBoxEnabled: boolean;
  maxEntries: number;
  entriesIssued: number;
  rewards: IRobuxDrawReward[];
  createdAt: Date;
  updatedAt: Date;
}

const rewardSchema = new Schema<IRobuxDrawReward>({
  key: { type: String, required: true },
  label: { type: String, required: true },
  supplierProductCode: { type: String, required: true },
  probability: { type: Number, required: true, min: 0, max: 100 },
  inventoryLimit: { type: Number, default: null },
  awardedCount: { type: Number, default: 0 },
  isEnabled: { type: Boolean, default: true },
  image: { type: String, default: null },
}, { _id: false });

const schema = new Schema<IRobuxDrawCampaign>({
  key: { type: String, enum: ["robux", "robux-vip"], required: true, unique: true },
  campaignId: { type: String, required: true },
  paidBoxEnabled: { type: Boolean, default: true },
  maxEntries: { type: Number, default: 10000 },
  entriesIssued: { type: Number, default: 0 },
  rewards: { type: [rewardSchema], required: true },
}, { timestamps: true });

export const RobuxDrawCampaign: Model<IRobuxDrawCampaign> =
  mongoose.models.RobuxDrawCampaign ||
  mongoose.model<IRobuxDrawCampaign>("RobuxDrawCampaign", schema);
