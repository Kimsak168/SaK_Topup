import mongoose, { Schema, Model } from "mongoose";

export interface ILarastockCatalogSnapshot {
  _id: string;
  products: unknown[];
  fetchedAt: Date;
}

const LarastockCatalogSnapshotSchema = new Schema<ILarastockCatalogSnapshot>(
  {
    _id: { type: String, default: "current" },
    products: { type: [Schema.Types.Mixed], required: true, default: [] },
    fetchedAt: { type: Date, required: true },
  },
  { timestamps: false, collection: "larastock_catalog_snapshots" }
);

export const LarastockCatalogSnapshot: Model<ILarastockCatalogSnapshot> =
  mongoose.models.LarastockCatalogSnapshot ||
  mongoose.model<ILarastockCatalogSnapshot>("LarastockCatalogSnapshot", LarastockCatalogSnapshotSchema);
