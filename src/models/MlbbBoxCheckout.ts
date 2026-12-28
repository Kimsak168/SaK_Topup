import mongoose, { Document, Model, Schema } from "mongoose";
import type { GenerateQrResult } from "@/lib/services/vngzzPayWayService";

export interface IMlbbBoxCheckout extends Document {
  accountId?: string;
  tokenHash: string;
  orderNumber: string;
  campaignId: string;
  userId: string;
  zoneId: string;
  playerName: string;
  amount: number;
  currency: string;
  reward: { key: string; label: string; supplierProductCode: string; probability: number };
  boxRewards: { key: string; label: string; supplierProductCode: string; probability: number; entryId?: string; requestId?: string }[];
  totalBoxes: number;
  openedBoxes: number;
  remainingBoxes: number;
  rewards: { key: string; label: string; image: string | null; probability: number; available: boolean; inventoryRemaining: number | null }[];
  reserved: boolean;
  expiresAt: Date;
  paymentStatus: "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "REVIEW";
  transactionId?: string;
  qrCreationStatus: "new" | "creating" | "unknown" | "ready";
  qr?: GenerateQrResult;
  paidAt?: Date;
  lastBackgroundPaymentCheckAt?: Date;
  khqrPollAfter?: Date;
  khqrWebhookDeliveries?: string[];
  paymentErrorReason?: string;
  entryId?: string;
  createdAt: Date;
}

const schema = new Schema<IMlbbBoxCheckout>({
  accountId: { type: String, immutable: true, index: true, sparse: true },
  tokenHash: { type: String, required: true, unique: true },
  orderNumber: { type: String, required: true, unique: true },
  campaignId: { type: String, required: true, index: true },
  userId: { type: String, required: true, index: true },
  zoneId: { type: String, required: true },
  playerName: { type: String, required: true },
  amount: { type: Number, required: true, immutable: true },
  currency: { type: String, required: true, immutable: true },
  reward: {
    key: { type: String, required: true },
    label: { type: String, required: true },
    supplierProductCode: { type: String, required: true },
    probability: { type: Number, required: true },
  },
  boxRewards: { type: [new Schema({
    key: { type: String, required: true },
    label: { type: String, required: true },
    supplierProductCode: { type: String, required: true },
    probability: { type: Number, required: true },
    entryId: { type: String },
    requestId: { type: String },
  }, { _id: false })], default: [] },
  totalBoxes: { type: Number, default: 1 },
  openedBoxes: { type: Number, default: 0 },
  remainingBoxes: { type: Number, default: 1 },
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
  khqrPollAfter: Date,
  khqrWebhookDeliveries: { type: [String], default: undefined },
  paymentErrorReason: String,
  entryId: { type: String },
}, { timestamps: true });

schema.index({ paymentStatus: 1, reserved: 1, expiresAt: 1 });

export const MlbbBoxCheckout: Model<IMlbbBoxCheckout> =
  mongoose.models.MlbbBoxCheckout || mongoose.model<IMlbbBoxCheckout>("MlbbBoxCheckout", schema);
