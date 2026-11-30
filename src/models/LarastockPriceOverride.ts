import mongoose, { Schema, Model } from "mongoose";

export interface ILarastockPriceOverride {
  _id: string;
  sellingPrice: number;
  updatedAt: Date;
}

const LarastockPriceOverrideSchema = new Schema<ILarastockPriceOverride>(
  {
    _id: { type: String, required: true },
    sellingPrice: { type: Number, required: true, min: 0.01 },
  },
  { timestamps: true, collection: "larastock_price_overrides" }
);

export const LarastockPriceOverride: Model<ILarastockPriceOverride> =
  mongoose.models.LarastockPriceOverride ||
  mongoose.model<ILarastockPriceOverride>("LarastockPriceOverride", LarastockPriceOverrideSchema);
