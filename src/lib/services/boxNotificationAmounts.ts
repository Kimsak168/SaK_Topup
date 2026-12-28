import "server-only";
import { GamePackage } from "@/models/GamePackage";

export function boxUnitPrice(checkout: { amount: number; totalBoxes?: number }) {
  return Math.round(checkout.amount * 100 / Math.max(1, checkout.totalBoxes || 1)) / 100;
}

// Payment alerts cover all reserved boxes. Delivery alerts cover one reward.
export async function boxProfit(amount: number, supplier: "webbuilder", ...codes: string[]) {
  if (!codes.length) return undefined;
  const packages = await GamePackage.find({ supplier, supplierProductCode: { $in: codes } })
    .select("supplierProductCode buyingPrice").lean().catch(() => []);
  const prices = new Map(packages.map(pkg => [pkg.supplierProductCode, pkg.buyingPrice]));
  let cost = 0;
  for (const code of codes) {
    const price = prices.get(code);
    if (typeof price !== "number" || !Number.isFinite(price)) return undefined;
    cost += price;
  }
  return Math.round((amount - cost) * 100) / 100;
}
