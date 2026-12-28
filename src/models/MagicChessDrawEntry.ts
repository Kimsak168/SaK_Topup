import mongoose, { Document, Model, Schema } from "mongoose";
import type { MagicChessDrawRewardId } from "@/models/MagicChessDrawCampaign";

export type MagicChessDrawDeliveryStatus = "selected" | "processing" | "delivered" | "failed" | "manual_review";

export interface IMagicChessDrawDeliveryAttempt {
  reference: string;
  providerOrderId?: string;
  providerStatus: string;
  status: MagicChessDrawDeliveryStatus;
  error?: string;
  attemptedAt: Date;
}

export interface IMagicChessDrawEntry extends Document {
  campaignId: string;
  userId: string;
  zoneId: string;
  playerName: string;
  rewardId: MagicChessDrawRewardId;
  rewardName: string;
  productSku: string;
  probability: number;
  deliveryStatus: MagicChessDrawDeliveryStatus;
  providerOrderId?: string;
  providerStatus?: string;
  providerReference: string;
  deliveredUnits: number;
  deliveryAttempts: IMagicChessDrawDeliveryAttempt[];
  webhookEvents: string[];
  deliveryError?: string;
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MagicChessDrawDeliveryAttemptSchema = new Schema<IMagicChessDrawDeliveryAttempt>({
  reference: { type: String, required: true, trim: true },
  providerOrderId: { type: String, trim: true },
  providerStatus: { type: String, required: true, trim: true },
  status: { type: String, enum: ["selected", "processing", "delivered", "failed", "manual_review"], required: true },
  error: { type: String, maxlength: 500 },
  attemptedAt: { type: Date, required: true },
}, { _id: false });

const MagicChessDrawEntrySchema = new Schema<IMagicChessDrawEntry>({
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
  deliveredUnits: { type: Number, default: 0, min: 0, max: 5 },
  deliveryAttempts: { type: [MagicChessDrawDeliveryAttemptSchema], default: [] },
  webhookEvents: { type: [String], default: [] },
  deliveryError: { type: String, maxlength: 500 },
  deliveredAt: { type: Date },
}, { timestamps: true });

MagicChessDrawEntrySchema.index({ campaignId: 1, userId: 1, zoneId: 1 }, { unique: true });
MagicChessDrawEntrySchema.index({ "deliveryAttempts.providerOrderId": 1 }, { sparse: true });
MagicChessDrawEntrySchema.index({ deliveryStatus: 1, createdAt: -1 });

export const MagicChessDrawEntry: Model<IMagicChessDrawEntry> =
  mongoose.models.MagicChessDrawEntry ||
  mongoose.model<IMagicChessDrawEntry>("MagicChessDrawEntry", MagicChessDrawEntrySchema);
