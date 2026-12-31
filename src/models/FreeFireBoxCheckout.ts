import mongoose, { Document, Model, Schema } from "mongoose";
import type { GenerateQrResult } from "@/lib/services/vngzzPayWayService";

export interface IFreeFireBoxCheckout extends Document {
  tokenHash: string;
  recoveryHash?: string;
  recoveryExpiresAt?: Date;
  boxType: "standard" | "vip" | "lite";
  orderNumber: string;
  campaignId: string;
  playerId: string;
  playerName: string;
  amount: number;
  extraRewards?: IFreeFireBoxCheckout["reward"][];
  totalBoxes: number;
  openedBoxes: number;
  remainingBoxes: number;
  accountId?: string;
  boxRewards: { boxId: string; key: string; label: string; supplierProductCode: string; probability: number; entryId?: string }[];
  openingRequests: { requestId: string; boxId: string; entryId: string }[];
  currency: string;
  reward: { key: string; label: string; supplierProductCode: string; probability: number };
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

const schema = new Schema<IFreeFireBoxCheckout>({
  tokenHash: { type: String, required: true, unique: true },
  recoveryHash: { type: String, select: false, index: true, sparse: true },
  recoveryExpiresAt: Date,
  boxType: { type: String, enum: ["standard", "vip", "lite"], default: "standard", immutable: true },
  orderNumber: { type: String, required: true, unique: true },
  campaignId: { type: String, required: true, index: true },
  playerId: { type: String, required: true, index: true },
  playerName: { type: String, required: true },
  amount: { type: Number, required: true, immutable: true },
  extraRewards: { type: [Schema.Types.Mixed], default: undefined },
  totalBoxes: { type: Number, min: 1, max: 20, default: 1, immutable: true },
  openedBoxes: { type: Number, min: 0, default: 0 },
  remainingBoxes: { type: Number, min: 0, default: 1 },
  accountId: { type: String, index: true, sparse: true, immutable: true },
  boxRewards: { type: [new Schema({ boxId: { type: String, required: true }, key: String, label: String, supplierProductCode: String, probability: Number, entryId: String }, { _id: false })], default: [] },
  openingRequests: { type: [new Schema({ requestId: String, boxId: String, entryId: String }, { _id: false })], default: [] },
  currency: { type: String, required: true, immutable: true },
  reward: {
    key: { type: String, required: true },
    label: { type: String, required: true },
    supplierProductCode: { type: String, required: true },
    probability: { type: Number, required: true },
  },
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

export const FreeFireBoxCheckout: Model<IFreeFireBoxCheckout> =
  mongoose.models.FreeFireBoxCheckout || mongoose.model<IFreeFireBoxCheckout>("FreeFireBoxCheckout", schema);
