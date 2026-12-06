import mongoose, { Document, Model, Schema } from "mongoose";

export type FreeFireDrawDeliveryStatus = "selected" | "processing" | "delivered" | "failed" | "manual_review";

export interface IFreeFireDrawEntry extends Document {
  campaignId: string;
  playerId: string;
  playerName?: string;
  rewardKey: string;
  rewardLabel: string;
  supplierProductCode: string;
  probability: number;
  deliveryStatus: FreeFireDrawDeliveryStatus;
  providerOrderId?: string;
  providerStatus?: string;
  providerReference: string;
  webhookEvents: string[];
  deliveryError?: string;
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const FreeFireDrawEntrySchema = new Schema<IFreeFireDrawEntry>({
  campaignId: { type: String, required: true, trim: true, index: true },
  playerId: { type: String, required: true, trim: true, index: true },
  playerName: { type: String, trim: true, maxlength: 100 },
  rewardKey: { type: String, required: true, trim: true },
  rewardLabel: { type: String, required: true, trim: true },
  supplierProductCode: { type: String, required: true, trim: true },
  probability: { type: Number, required: true, min: 0, max: 100 },
  deliveryStatus: { type: String, enum: ["selected", "processing", "delivered", "failed", "manual_review"], default: "selected", index: true },
  providerOrderId: { type: String, trim: true, index: true },
  providerStatus: { type: String, trim: true },
  providerReference: { type: String, required: true, unique: true, trim: true },
  webhookEvents: { type: [String], default: [] },
  deliveryError: { type: String, maxlength: 500 },
  deliveredAt: { type: Date },
}, { timestamps: true });

FreeFireDrawEntrySchema.index({ campaignId: 1, playerId: 1 }, { unique: true });
FreeFireDrawEntrySchema.index({ deliveryStatus: 1, createdAt: -1 });

export const FreeFireDrawEntry: Model<IFreeFireDrawEntry> =
  mongoose.models.FreeFireDrawEntry || mongoose.model<IFreeFireDrawEntry>("FreeFireDrawEntry", FreeFireDrawEntrySchema);
