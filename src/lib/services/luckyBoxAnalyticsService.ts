import type { PipelineStage } from "mongoose";
import "server-only";

import { FreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";
import { MlbbBoxCheckout } from "@/models/MlbbBoxCheckout";
import { MagicChessBoxCheckout } from "@/models/MagicChessBoxCheckout";
import { RobuxBoxCheckout } from "@/models/RobuxBoxCheckout";
import { FreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { MlbbDrawEntry } from "@/models/MlbbDrawEntry";
import { MagicChessDrawEntry } from "@/models/MagicChessDrawEntry";
import { RobuxDrawEntry } from "@/models/RobuxDrawEntry";
import { GamePackage } from "@/models/GamePackage";
import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import { ROBUX_BOX_CONFIG } from "@/lib/robuxBoxConfig";

export type LuckyBoxCategory = "free-fire" | "mlbb" | "magic-chess" | "robux";

export interface LuckyBoxAnalyticsRow {
  remainingBoxes?: number;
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

type Options = {
  limit: number;
  status?: string;
  supplier?: string;
  search?: string;
  today: Date;
  chartStart?: Date;
  chartZone?: string;
  activeSince?: Date;
};

interface Box {
  remainingBoxes?: number;
  _id: string;
  entry?: LinkedEntry;
  boxType?: "standard" | "vip" | "lite";
  paymentStatus: string;
  paidAt?: Date;
  createdAt: Date;
  amount: number;
  reward?: { label?: string; supplierProductCode?: string };
  orderNumber: string;
  playerId: string;
  userId: string;
  zoneId?: string;
  playerName?: string;
  transactionId?: string;
  currency?: string;
}

interface Bucket {
  currency: string;
  createdAt: Date;
  paidAt: Date;
  amount: number;
  code: string;
  paymentStatus: string;
  deliveryStatus?: string;
  count: number;
}

type Result = { rows: Box[]; totals: { n: number }[]; buckets: Bucket[] };

function pipeline(category: LuckyBoxCategory, from: string, options: Options): PipelineStage[] {
  const { status, search, supplier, today, chartStart, activeSince } = options;
  const config = category === "free-fire" ? FREE_FIRE_BOX_CONFIG : ROBUX_BOX_CONFIG;
  const filters: PipelineStage.FacetPipelineStage[] = [];
  if (supplier && supplier !== "all" && supplier !== (category === "robux" ? "vngzz2" : "webbuilder")) {
    filters.push({ $match: { _id: { $exists: false } } });
  }
  if (status === "completed") filters.push({ $match: { "entry.deliveryStatus": "delivered" } });
  if (status === "pending" || status === "failed") {
    const failed = { $or: [
      { $eq: ["$entry.deliveryStatus", "failed"] },
      { $and: [
        { $not: [{ $in: ["$entry.deliveryStatus", ["delivered", "processing", "selected"]] }] },
        { $in: ["$paymentStatus", ["FAILED", "EXPIRED"]] },
      ] },
    ] };
    filters.push({ $match: { $expr: status === "failed"
      ? { $or: [failed, { $eq: ["$paymentStatus", "FAILED"] }] }
      : { $or: [{ $eq: ["$paymentStatus", "PENDING"] }, { $and: [
        { $not: [failed] }, { $ne: [{ $ifNull: ["$entry.deliveryStatus", ""] }, "delivered"] },
      ] }] }
    } });
  }
  if (search) {
    const name = category === "magic-chess" ? "Magic Chess Lucky Box" : category === "mlbb" ? "Mobile Legends Lucky Box"
      : { $switch: {
        branches: Object.entries(config).map(([type, box]) => ({ case: { $eq: ["$boxType", type] }, then: box.name })),
        default: config.standard.name,
      } };
    filters.push({ $match: { $expr: { $gte: [{ $indexOfCP: [{ $toLower: { $concat: [
      "$orderNumber", " ", category === "mlbb" || category === "magic-chess" ? "$userId" : "$playerId", " ", name, " ",
      { $ifNull: ["$reward.label", category === "robux" ? "Robux Lucky Box" : "Lucky Box"] },
      " ", { $ifNull: ["$playerName", ""] },
    ] } }, { $literal: search.toLowerCase() }] }, 0] } } });
  }
  const paid = { $ifNull: ["$paidAt", "$createdAt"] };
  // Only group rows that contribute to exactly the same time windows and chart days.
  const day = (date: string | typeof paid) => chartStart && {
    $cond: [{ $gte: [date, chartStart] }, { $dateToString: { date, format: "%Y-%m-%d", timezone: options.chartZone ?? "UTC" } }, null],
  };
  return [
    { $project: {
      orderNumber: 1,
      remainingBoxes: category === "free-fire" ? { $ifNull: ["$remainingBoxes", {
        $subtract: [
          { $add: [1, { $size: { $ifNull: ["$extraRewards", []] } }] },
          { $ifNull: ["$openedBoxes", { $cond: ["$entryId", 1, 0] }] },
        ],
      }] } : 1,
      amount: 1, currency: 1, boxType: 1, playerId: 1, userId: 1, zoneId: 1,
      playerName: 1, paymentStatus: 1, transactionId: 1, paidAt: 1, createdAt: 1,
      "reward.label": 1, "reward.supplierProductCode": 1,
      link: { $convert: { input: "$entryId", to: "objectId", onError: null, onNull: null } },
    } },
    { $lookup: { from, localField: "link", foreignField: "_id", as: "linked" } },
    { $set: { entry: { $first: "$linked" } } },
    { $project: { linked: 0, link: 0 } },
    { $facet: {
      totals: [...filters, { $count: "n" }],
      rows: [...filters, { $sort: { createdAt: -1, _id: -1 } }, { $limit: options.limit },
        { $project: { orderNumber: 1, remainingBoxes: 1, amount: 1, currency: 1, boxType: 1, playerId: 1, userId: 1,
          zoneId: 1, playerName: 1, paymentStatus: 1, transactionId: 1, paidAt: 1, createdAt: 1, reward: 1,
          "entry.deliveryStatus": 1, "entry.providerOrderId": 1, "entry.deliveredAt": 1, "entry.deliveryError": 1 } }],
      buckets: [
        { $group: {
          _id: {
            paymentStatus: "$paymentStatus", deliveryStatus: "$entry.deliveryStatus",
            amount: "$amount", code: "$reward.supplierProductCode", currency: { $ifNull: ["$currency", "USD"] },
            today: { $gte: [paid, today] },
            ...(chartStart && {
              createdDay: day("$createdAt"), paidDay: day(paid),
              createdToday: { $gte: ["$createdAt", today] },
              active: { $gte: ["$createdAt", activeSince] },
              week: { $gte: [paid, new Date(today.getTime() - 6 * 86400000)] },
              month: { $gte: [paid, new Date(today.getTime() - 29 * 86400000)] },
            }),
          },
          count: { $sum: 1 }, createdAt: { $first: "$createdAt" }, paidAt: { $first: paid },
        } },
        { $project: { _id: 0, count: 1, createdAt: 1, paidAt: 1, amount: "$_id.amount",
          currency: "$_id.currency", code: "$_id.code", paymentStatus: "$_id.paymentStatus", deliveryStatus: "$_id.deliveryStatus" } },
      ],
    } },
  ];
}

export async function loadLuckyBoxOrders(options: Options) {
  const [[ff], [mlbb], [mc], [robux]] = await Promise.all([
    FreeFireBoxCheckout.aggregate<Result>(pipeline("free-fire", FreeFireDrawEntry.collection.name, options)),
    MlbbBoxCheckout.aggregate<Result>(pipeline("mlbb", MlbbDrawEntry.collection.name, options)),
    MagicChessBoxCheckout.aggregate<Result>(pipeline("magic-chess", MagicChessDrawEntry.collection.name, options)),
    RobuxBoxCheckout.aggregate<Result>(pipeline("robux", RobuxDrawEntry.collection.name, options)),
  ]);
  const rawFfBoxes = ff.rows;
  const zoneBoxes = [...mlbb.rows.map(row => ({ ...row, category: "mlbb" as const })), ...mc.rows.map(row => ({ ...row, category: "magic-chess" as const }))];
  const rawRobuxBoxes = robux.rows;
  const results = [ff, mlbb, mc, robux];
  const rawCodes = results.flatMap(result => result.buckets.map(bucket => bucket.code)).filter(Boolean);
  const searchCodes = [...new Set(rawCodes.flatMap((code) => {
    const clean = code.trim();
    const alt = clean.includes("_") ? clean.replace(/_/g, "-") : clean.replace(/-/g, "_");
    return clean === alt ? [clean] : [clean, alt];
  }))];

  const matchedPackages = searchCodes.length
    ? await GamePackage.find({ supplierProductCode: { $in: searchCodes } })
        .select("supplier supplierProductCode buyingPrice").lean()
    : [];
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

  const categories = ["free-fire", "mlbb", "magic-chess", "robux"] as const;
  const buckets = results.flatMap((result, i) => result.buckets.map(bucket => {
    const boxCategory = categories[i];
    const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(bucket.paymentStatus, bucket.deliveryStatus);
    const { profit } = computeFinancials(boxCategory === "robux" || (boxCategory === "mlbb" && !bucket.code?.startsWith("web_product_")) ? "vngzz2" : "webbuilder",
      bucket.amount, bucket.code || "", fulfillmentStatus, bucket.paymentStatus);
    return { ...bucket, boxCategory, fulfillmentStatus,
      amount: bucket.amount * bucket.count, profit: profit * bucket.count };
  }));
  const rows = [
    ...rawFfBoxes.map((b): LuckyBoxAnalyticsRow => {
      const linked = b.entry;
      const boxCfg = FREE_FIRE_BOX_CONFIG[b.boxType || "standard"];
      const code = b.reward?.supplierProductCode || "";
      const amount = Number(b.amount || 0);
      const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(b.paymentStatus, linked?.deliveryStatus);
      const { buyingPrice, profit, hasKnownCost } = computeFinancials("webbuilder", amount, code, fulfillmentStatus, b.paymentStatus);
      return {
        id: String(b._id),
        orderNumber: b.orderNumber,
        remainingBoxes: b.remainingBoxes,
        gameSlug: boxCfg.campaignKey + "-lucky-box",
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
    ...zoneBoxes.map((b): LuckyBoxAnalyticsRow => {
      const linked = b.entry;
      const code = b.reward?.supplierProductCode || "";
      const supplier = b.category === "magic-chess" || code.startsWith("web_product_") ? "webbuilder" : "vngzz2";
      const amount = Number(b.amount || 0);
      const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(b.paymentStatus, linked?.deliveryStatus);
      const { buyingPrice, profit, hasKnownCost } = computeFinancials(supplier, amount, code, fulfillmentStatus, b.paymentStatus);
      return {
        id: String(b._id),
        orderNumber: b.orderNumber,
        remainingBoxes: b.remainingBoxes,
        gameSlug: b.category + "-lucky-box",
        gameName: b.category === "magic-chess" ? "Magic Chess Lucky Box" : "Mobile Legends Lucky Box",
        packageName: b.reward?.label || "Lucky Box",
        supplier,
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
        boxCategory: b.category,
      };
    }),
    ...rawRobuxBoxes.map((b): LuckyBoxAnalyticsRow => {
      const linked = b.entry;
      const boxCfg = ROBUX_BOX_CONFIG[b.boxType === "vip" ? "vip" : "standard"];
      const code = b.reward?.supplierProductCode || "";
      const amount = Number(b.amount || 0);
      const fulfillmentStatus = mapLuckyBoxFulfillmentStatus(b.paymentStatus, linked?.deliveryStatus);
      const { buyingPrice, profit, hasKnownCost } = computeFinancials("vngzz2", amount, code, fulfillmentStatus, b.paymentStatus);
      return {
        id: String(b._id),
        orderNumber: b.orderNumber,
        remainingBoxes: b.remainingBoxes,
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
  return { rows, buckets, total: results.reduce((sum, result) => sum + (result.totals[0]?.n ?? 0), 0) };
}
