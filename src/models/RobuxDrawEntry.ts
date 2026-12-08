import mongoose, { Document, Model, Schema } from "mongoose";

export interface IRobuxDrawEntry extends Document {
  campaignId: string;
  playerId: string;
  playerName: string;
  rewardKey: string;
  rewardLabel: string;
  supplierProductCode: string;
  probability: number;
  deliveryStatus: "selected" | "processing" | "delivered" | "failed" | "manual_review";
  providerReference: string;
  providerOrderId?: string;
  providerStatus?: string;
  deliveryError?: string;
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IRobuxDrawEntry>({
  campaignId: { type: String, required: true, index: true },
  playerId: { type: String, required: true, index: true },
  playerName: { type: String, default: "" },
  rewardKey: { type: String, required: true },
  rewardLabel: { type: String, required: true },
  supplierProductCode: { type: String, required: true },
  probability: { type: Number, required: true },
  deliveryStatus: {
    type: String,
    enum: ["selected", "processing", "delivered", "failed", "manual_review"],
    default: "selected",
  },
  providerReference: { type: String, required: true, unique: true },
  providerOrderId: { type: String },
  providerStatus: { type: String },
  deliveryError: { type: String },
  deliveredAt: { type: Date },
}, { timestamps: true });

schema.index({ campaignId: 1, playerId: 1 }, { unique: true });

export const RobuxDrawEntry: Model<IRobuxDrawEntry> =
  mongoose.models.RobuxDrawEntry ||
  mongoose.model<IRobuxDrawEntry>("RobuxDrawEntry", schema);
