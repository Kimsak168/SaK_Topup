import "server-only";

import { FreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";
import { MlbbBoxCheckout } from "@/models/MlbbBoxCheckout";
import { RobuxBoxCheckout } from "@/models/RobuxBoxCheckout";
import { FreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { MlbbDrawEntry } from "@/models/MlbbDrawEntry";
import { RobuxDrawEntry } from "@/models/RobuxDrawEntry";
import { GamePackage } from "@/models/GamePackage";
import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import { ROBUX_BOX_CONFIG } from "@/lib/robuxBoxConfig";

export type LuckyBoxCategory = "free-fire" | "mlbb" | "robux";

export interface LuckyBoxAnalyticsRow {
  id: string;
  orderNumber: string;
  gameSlug: string;
  gameName: string;
  packageName: string;
  supplier: "webbuilder" | "vngzz2";
  supplierProductCode: string;
  playerId: string;
  serverId: string | null;
  playerName: string | null;
  amount: number;
  buyingPrice: number;
  profit: number;
  hasKnownCost: boolean;
  currency: string;
  paymentMethod: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  transactionId: string | null;
  paidAt: Date | null;
  fulfilledAt: Date | null;
  supplierOrderId: string | null;
  customerContact: string | null;
  adminNotes: string;
  errorLog: string;
  createdAt: Date;
  updatedAt: Date;
  boxCategory: LuckyBoxCategory;
}

interface LinkedEntry {
  _id: unknown;
  deliveryStatus?: string;
  providerOrderId?: string;
  deliveredAt?: Date;
  deliveryError?: string;
}

export function mapLuckyBoxFulfillmentStatus(paymentStatus: string, deliveryStatus?: string): string {
  if (deliveryStatus === "delivered") return "completed";
  if (deliveryStatus === "failed") return "failed";
  if (deliveryStatus === "processing" || deliveryStatus === "selected") return "processing";
  if (paymentStatus === "PAID") return "pending";
  if (paymentStatus === "FAILED" || paymentStatus === "EXPIRED") return "failed";
  return "NOT_STARTED";
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

function buildCostLookup(
  packages: Array<{ supplier?: string; supplierProductCode?: string; buyingPrice?: number | null }>,
): (supplier: string, productCode: string) => number | null {
  const bySupplierAndCode = new Map<string, number>();
  const byCode = new Map<string, number>();

  for (const pkg of packages) {
    const code = pkg.supplierProductCode?.trim();
    const cost = pkg.buyingPrice;
    if (!code || typeof cost !== "number" || !Number.isFinite(cost) || cost <= 0) continue;
    if (pkg.supplier) bySupplierAndCode.set(`${pkg.supplier}:${code}`, cost);
    if (!byCode.has(code)) byCode.set(code, cost);
  }

  return (supplier: string, rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return null;
    const altCode = code.includes("_") ? code.replace(/_/g, "-") : code.replace(/-/g, "_");
    return (
      bySupplierAndCode.get(`${supplier}:${code}`) ??
      bySupplierAndCode.get(`${supplier}:${altCode}`) ??
      byCode.get(code) ??
      byCode.get(altCode) ??
      null
    );
  };
}

/**
 * Loads all Free Fire, MLBB, and Robux Lucky Box checkouts normalized with
 * delivery status and cost-based profit from `GamePackage.buyingPrice`.
 */
export async function loadLuckyBoxOrders(options: { supplier?: string } = {}): Promise<LuckyBoxAnalyticsRow[]> {
  const supplierFilter = options.supplier?.trim().toLowerCase() || "all";
  const includeFf = supplierFilter === "all" || supplierFilter === "webbuilder";
  const includeVngzz = supplierFilter === "all" || supplierFilter === "vngzz2";

  const [rawFfBoxes, rawMlbbBoxes, rawRobuxBoxes] = await Promise.all([
    includeFf ? FreeFireBoxCheckout.find({}).sort({ createdAt: -1 }).lean().catch(() => []) : Promise.resolve([]),
    includeVngzz ? MlbbBoxCheckout.find({}).sort({ createdAt: -1 }).lean().catch(() => []) : Promise.resolve([]),
    includeVngzz ? RobuxBoxCheckout.find({}).sort({ createdAt: -1 }).lean().catch(() => []) : Promise.resolve([]),
  ]);

  const ffEntryIds = [...new Set(rawFfBoxes.map((b) => b.entryId).filter((id): id is string => Boolean(id)))];
  const mlbbEntryIds = [...new Set(rawMlbbBoxes.map((b) => b.entryId).filter((id): id is string => Boolean(id)))];
  const robuxEntryIds = [...new Set(rawRobuxBoxes.map((b) => b.entryId).filter((id): id is string => Boolean(id)))];

  const rawCodes = [
    ...rawFfBoxes.map((b) => b.reward?.supplierProductCode),
    ...rawMlbbBoxes.map((b) => b.reward?.supplierProductCode),
    ...rawRobuxBoxes.map((b) => b.reward?.supplierProductCode),
  ].filter((code): code is string => Boolean(code && code.trim()));

  const searchCodes = [...new Set(rawCodes.flatMap((code) => {
    const clean = code.trim();
    const alt = clean.includes("_") ? clean.replace(/_/g, "-") : clean.replace(/-/g, "_");
    return clean === alt ? [clean] : [clean, alt];
  }))];

  const [ffEntries, mlbbEntries, robuxEntries, matchedPackages] = await Promise.all([
    ffEntryIds.length
      ? FreeFireDrawEntry.find({ _id: { $in: ffEntryIds } })
          .select("deliveryStatus providerOrderId deliveredAt deliveryError")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    mlbbEntryIds.length
      ? MlbbDrawEntry.find({ _id: { $in: mlbbEntryIds } })
          .select("deliveryStatus providerOrderId deliveredAt deliveryError")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    robuxEntryIds.length
      ? RobuxDrawEntry.find({ _id: { $in: robuxEntryIds } })
          .select("deliveryStatus providerOrderId deliveredAt deliveryError")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    searchCodes.length
      ? GamePackage.find({ supplierProductCode: { $in: searchCodes } })
          .select("supplier supplierProductCode buyingPrice")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const ffEntryMap = new Map((ffEntries as LinkedEntry[]).map((e) => [String(e._id), e]));
  const mlbbEntryMap = new Map((mlbbEntries as LinkedEntry[]).map((e) => [String(e._id), e]));
  const robuxEntryMap = new Map((robuxEntries as LinkedEntry[]).map((e) => [String(e._id), e]));
  const lookupCost = buildCostLookup(matchedPackages);

  const computeFinancials = (supplier: string, amount: number, productCode: string, fulfillmentStatus: string, paymentStatus: string) => {
    if (String(paymentStatus).toUpperCase() !== "PAID" || fulfillmentStatus === "failed" || fulfillmentStatus === "NOT_STARTED") {
      return { buyingPrice: 0, profit: 0, hasKnownCost: false };
    }
    const cost = lookupCost(supplier, productCode);
    if (cost === null) {
      return { buyingPrice: 0, profit: 0, hasKnownCost: false };
    }
    return {
      buyingPrice: roundCents(cost),
      profit: roundCents(amount - cost),
      hasKnownCost: true,
    };
  };

  return [
    ...rawFfBoxes.map((b): LuckyBoxAnalyticsRow => {
      const linked = b.entryId ? ffEntryMap.get(String(b.entryId)) : undefined;
      const boxCfg = FREE_FIRE_BOX_CONFIG[b.boxType || "standard"];
      const code = b.reward?.supplierProductCode || "";
      const amount = Number(b.amount || 0);
      const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(b.paymentStatus, linked?.deliveryStatus);
      const { buyingPrice, profit, hasKnownCost } = computeFinancials("webbuilder", amount, code, fulfillmentStatus, b.paymentStatus);
      return {
        id: String(b._id),
        orderNumber: b.orderNumber,
        gameSlug: b.boxType === "vip" ? "free-fire-vip-lucky-box" : "free-fire-lucky-box",
        gameName: boxCfg.name,
        packageName: b.reward?.label || "Lucky Box",
        supplier: "webbuilder",
        supplierProductCode: code,
        playerId: b.playerId,
        serverId: null,
        playerName: b.playerName || null,
        amount,
        buyingPrice,
        profit,
        hasKnownCost,
        currency: b.currency || "USD",
        paymentMethod: "aba_payway_v2",
        paymentStatus: b.paymentStatus,
        fulfillmentStatus,
        transactionId: b.transactionId || null,
        paidAt: b.paidAt || null,
        fulfilledAt: linked?.deliveredAt || null,
        supplierOrderId: linked?.providerOrderId || null,
        customerContact: null,
        adminNotes: "",
        errorLog: linked?.deliveryError || "",
        createdAt: b.createdAt,
        updatedAt: b.paidAt || b.createdAt,
        boxCategory: "free-fire",
      };
    }),
    ...rawMlbbBoxes.map((b): LuckyBoxAnalyticsRow => {
      const linked = b.entryId ? mlbbEntryMap.get(String(b.entryId)) : undefined;
      const code = b.reward?.supplierProductCode || "";
      const amount = Number(b.amount || 0);
      const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(b.paymentStatus, linked?.deliveryStatus);
      const { buyingPrice, profit, hasKnownCost } = computeFinancials("vngzz2", amount, code, fulfillmentStatus, b.paymentStatus);
      return {
        id: String(b._id),
        orderNumber: b.orderNumber,
        gameSlug: "mlbb-lucky-box",
        gameName: "Mobile Legends Lucky Box",
        packageName: b.reward?.label || "Lucky Box",
        supplier: "vngzz2",
        supplierProductCode: code,
        playerId: b.userId,
        serverId: b.zoneId || null,
        playerName: b.playerName || null,
        amount,
        buyingPrice,
        profit,
        hasKnownCost,
        currency: b.currency || "USD",
        paymentMethod: "aba_payway_v2",
        paymentStatus: b.paymentStatus,
        fulfillmentStatus,
        transactionId: b.transactionId || null,
        paidAt: b.paidAt || null,
        fulfilledAt: linked?.deliveredAt || null,
        supplierOrderId: linked?.providerOrderId || null,
        customerContact: null,
        adminNotes: "",
        errorLog: linked?.deliveryError || "",
        createdAt: b.createdAt,
        updatedAt: b.paidAt || b.createdAt,
        boxCategory: "mlbb",
      };
    }),
    ...rawRobuxBoxes.map((b): LuckyBoxAnalyticsRow => {
      const linked = b.entryId ? robuxEntryMap.get(String(b.entryId)) : undefined;
      const boxCfg = ROBUX_BOX_CONFIG[b.boxType || "standard"];
      const code = b.reward?.supplierProductCode || "";
      const amount = Number(b.amount || 0);
      const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(b.paymentStatus, linked?.deliveryStatus);
      const { buyingPrice, profit, hasKnownCost } = computeFinancials("vngzz2", amount, code, fulfillmentStatus, b.paymentStatus);
      return {
        id: String(b._id),
        orderNumber: b.orderNumber,
        gameSlug: b.boxType === "vip" ? "robux-vip-lucky-box" : "robux-lucky-box",
        gameName: boxCfg.name,
        packageName: b.reward?.label || "Robux Lucky Box",
        supplier: "vngzz2",
        supplierProductCode: code,
        playerId: b.playerId,
        serverId: null,
        playerName: b.playerName || null,
        amount,
        buyingPrice,
        profit,
        hasKnownCost,
        currency: b.currency || "USD",
        paymentMethod: "aba_payway_v2",
        paymentStatus: b.paymentStatus,
        fulfillmentStatus,
        transactionId: b.transactionId || null,
        paidAt: b.paidAt || null,
        fulfilledAt: linked?.deliveredAt || null,
        supplierOrderId: linked?.providerOrderId || null,
        customerContact: null,
        adminNotes: "",
        errorLog: linked?.deliveryError || "",
        createdAt: b.createdAt,
        updatedAt: b.paidAt || b.createdAt,
        boxCategory: "robux",
      };
    }),
  ];
}
