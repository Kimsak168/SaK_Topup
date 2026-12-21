import mongoose, { Document, Model, Schema } from "mongoose";
import type { GenerateQrResult } from "@/lib/services/vngzzPayWayService";

export interface IFreeFireBoxCheckout extends Document {
  tokenHash: string;
  boxType: "standard" | "vip";
  orderNumber: string;
  campaignId: string;
  playerId: string;
  playerName: string;
  amount: number;
  currency: string;
  reward: { key: string; label: string; supplierProductCode: string; probability: number };
  extraRewards: IFreeFireBoxCheckout["reward"][];
  rewards: { key: string; label: string; image: string | null; probability: number; available: boolean; inventoryRemaining: number | null }[];
  reserved: boolean;
  expiresAt: Date;
  paymentStatus: "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "REVIEW";
  transactionId?: string;
  qrCreationStatus: "new" | "creating" | "unknown" | "ready";
  qr?: GenerateQrResult;
  paidAt?: Date;
  lastBackgroundPaymentCheckAt?: Date;
  entryId?: string;
  createdAt: Date;
}

const schema = new Schema<IFreeFireBoxCheckout>({
  tokenHash: { type: String, required: true, unique: true },
  boxType: { type: String, enum: ["standard", "vip"], default: "standard", immutable: true },
  orderNumber: { type: String, required: true, unique: true },
  campaignId: { type: String, required: true, index: true },
  playerId: { type: String, required: true, index: true },
  playerName: { type: String, required: true },
  amount: { type: Number, required: true, immutable: true },
  currency: { type: String, required: true, immutable: true },
  reward: {
    key: { type: String, required: true },
    label: { type: String, required: true },
    supplierProductCode: { type: String, required: true },
    probability: { type: Number, required: true },
  },
  extraRewards: [new Schema({
    key: { type: String, required: true },
    label: { type: String, required: true },
    supplierProductCode: { type: String, required: true },
    probability: { type: Number, required: true },
  }, { _id: false })],
  reserved: { type: Boolean, required: true },
  rewards: { type: [new Schema({
    key: { type: String, required: true },
    label: { type: String, required: true },
    image: { type: String, default: null },
    probability: { type: Number, required: true },
    available: { type: Boolean, required: true },
    inventoryRemaining: { type: Number, default: null },
  }, { _id: false })], default: [] },
  expiresAt: { type: Date, required: true },
  paymentStatus: { type: String, enum: ["PENDING", "PAID", "FAILED", "EXPIRED", "REVIEW"], default: "PENDING" },
  transactionId: { type: String, unique: true, sparse: true },
  qrCreationStatus: { type: String, enum: ["new", "creating", "unknown", "ready"], default: "new" },
  qr: { type: Schema.Types.Mixed },
  paidAt: { type: Date },
  lastBackgroundPaymentCheckAt: { type: Date },
  entryId: { type: String },
}, { timestamps: true });

schema.index({ paymentStatus: 1, reserved: 1, expiresAt: 1 });

export const FreeFireBoxCheckout: Model<IFreeFireBoxCheckout> =
  mongoose.models.FreeFireBoxCheckout || mongoose.model<IFreeFireBoxCheckout>("FreeFireBoxCheckout", schema);
