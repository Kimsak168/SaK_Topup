import mongoose, { Document, Model, Schema } from "mongoose";
import type { MlbbDrawRewardId } from "@/models/MlbbDrawCampaign";

export type MlbbDrawDeliveryStatus = "selected" | "processing" | "delivered" | "failed" | "manual_review";

export interface IMlbbDrawDeliveryAttempt {
  reference: string;
  providerOrderId?: string;
  providerStatus: string;
  status: MlbbDrawDeliveryStatus;
  error?: string;
  attemptedAt: Date;
}

export interface IMlbbDrawEntry extends Document {
  campaignId: string;
  userId: string;
  zoneId: string;
  playerName: string;
  rewardId: MlbbDrawRewardId;
  rewardName: string;
  productSku: string;
  probability: number;
  deliveryStatus: MlbbDrawDeliveryStatus;
  providerOrderId?: string;
  providerStatus?: string;
  providerReference: string;
  deliveryAttempts: IMlbbDrawDeliveryAttempt[];
  webhookEvents: string[];
  deliveryError?: string;
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MlbbDrawDeliveryAttemptSchema = new Schema<IMlbbDrawDeliveryAttempt>({
  reference: { type: String, required: true, trim: true },
  providerOrderId: { type: String, trim: true },
  providerStatus: { type: String, required: true, trim: true },
  status: { type: String, enum: ["selected", "processing", "delivered", "failed", "manual_review"], required: true },
  error: { type: String, maxlength: 500 },
  attemptedAt: { type: Date, required: true },
}, { _id: false });

const MlbbDrawEntrySchema = new Schema<IMlbbDrawEntry>({
  campaignId: { type: String, required: true, trim: true, index: true },
  userId: { type: String, required: true, trim: true },
  zoneId: { type: String, required: true, trim: true },
  playerName: { type: String, required: true, trim: true, maxlength: 100 },
  rewardId: { type: String, required: true, trim: true },
  rewardName: { type: String, required: true, trim: true, maxlength: 100 },
  productSku: { type: String, required: true, trim: true },
  probability: { type: Number, required: true, min: 0, max: 100 },
  deliveryStatus: { type: String, enum: ["selected", "processing", "delivered", "failed", "manual_review"], default: "selected", index: true },
  providerOrderId: { type: String, trim: true, index: true },
  providerStatus: { type: String, trim: true },
  providerReference: { type: String, required: true, unique: true, trim: true },
  deliveryAttempts: { type: [MlbbDrawDeliveryAttemptSchema], default: [] },
  webhookEvents: { type: [String], default: [] },
  deliveryError: { type: String, maxlength: 500 },
  deliveredAt: { type: Date },
}, { timestamps: true });

MlbbDrawEntrySchema.index({ campaignId: 1, userId: 1, zoneId: 1 }, { unique: true });
MlbbDrawEntrySchema.index({ deliveryStatus: 1, createdAt: -1 });

export const MlbbDrawEntry: Model<IMlbbDrawEntry> =
  mongoose.models.MlbbDrawEntry || mongoose.model<IMlbbDrawEntry>("MlbbDrawEntry", MlbbDrawEntrySchema);
