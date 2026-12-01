import mongoose, { Schema, Model } from "mongoose";

export interface ILarastockPriceOverride {
  _id: string;
  sellingPrice?: number;
  imageUrl?: string;
  updatedAt: Date;
}

const LarastockPriceOverrideSchema = new Schema<ILarastockPriceOverride>(
  {
    _id: { type: String, required: true },
    sellingPrice: { type: Number, required: false, min: 0.01 },
    imageUrl: { type: String, trim: true, maxlength: 2048 },
  },
  { timestamps: true, collection: "larastock_price_overrides" }
);

export const LarastockPriceOverride: Model<ILarastockPriceOverride> =
  mongoose.models.LarastockPriceOverride ||
  mongoose.model<ILarastockPriceOverride>("LarastockPriceOverride", LarastockPriceOverrideSchema);
