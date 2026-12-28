import "server-only";

import type { PipelineStage } from "mongoose";
import {
  OVERVIEW_RANGES, OVERVIEW_TIME_ZONE,
  type AdminOverview, type DailyActivity, type FulfillmentCounts, type FulfillmentStatus,
  type OverviewOrder, type OverviewRange, type WebBuilderWalletOverview,
} from "@/lib/adminOverview";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { SupplierConfiguration } from "@/models/SupplierConfiguration";
import { getWebBuilderBalance } from "@/lib/suppliers/webbuilder";
import { loadLuckyBoxOrders } from "@/lib/services/luckyBoxAnalyticsService";

const DAY_MS = 86_400_000;
const ICT_OFFSET_MS = 7 * 3_600_000;
const DELIVERED = ["completed", "delivered"];
const FAILED_PAYMENT = ["failed", "expired", "cancelled", "canceled"];
const IN_PROGRESS = ["pending", "not_started", "processing"];

interface OrderAmounts {
  remainingBoxes?: number;
  paymentStatus?: string;
  fulfillmentStatus?: string;
  lastSupplierStatus?: string;
  webBuilderBlocked?: boolean;
  currency?: string;
  amount?: number;
  profit?: number;
  buyingPrice?: number;
}

interface DailyGroup {
  _id: { date: string; status: FulfillmentStatus };
  orders: number;
  revenue: number;
  profit: number;
}

interface RecentOrder extends OrderAmounts {
  _id: unknown;
  orderNumber: string;
  gameName: string;
  packageName: string;
  createdAt: Date;
}

const localDay = (date: Date) => new Date(date.getTime() + ICT_OFFSET_MS).toISOString().slice(0, 10);
const emptyCounts = (): FulfillmentCounts => ({ delivered: 0, inProgress: 0, awaitingPayment: 0, needsReview: 0, failed: 0 });
const roundMoney = (value: number) => Number(value.toFixed(2));

function statusFor(order: OrderAmounts): FulfillmentStatus {
  const payment = order.paymentStatus?.toLowerCase();
  const fulfillment = order.fulfillmentStatus?.toLowerCase() ?? "";
  if (DELIVERED.includes(fulfillment)) return "delivered";
  if (fulfillment === "failed" || FAILED_PAYMENT.includes(payment ?? "")) return "failed";
  if (payment === "pending") return "awaitingPayment";
  if (payment === "paid" && !order.webBuilderBlocked && order.lastSupplierStatus !== "manual_review" && IN_PROGRESS.includes(fulfillment)) return "inProgress";
  return "needsReview";
}

const classify: PipelineStage.Set = {
  $set: {
    overviewStatus: {
      $switch: {
        branches: [
          { case: { $in: ["$overviewFulfillment", DELIVERED] }, then: "delivered" },
          { case: { $or: [{ $eq: ["$overviewFulfillment", "failed"] }, { $in: ["$overviewPayment", FAILED_PAYMENT] }] }, then: "failed" },
          { case: { $eq: ["$overviewPayment", "pending"] }, then: "awaitingPayment" },
          { case: { $and: [
            { $eq: ["$overviewPayment", "paid"] },
            { $ne: [{ $ifNull: ["$webBuilderBlocked", false] }, true] },
            { $ne: [{ $ifNull: ["$lastSupplierStatus", ""] }, "manual_review"] },
            { $in: ["$overviewFulfillment", IN_PROGRESS] },
          ] }, then: "inProgress" },
        ],
        default: "needsReview",
      },
    },
  },
};

const paidUsdDelivery = { $and: [
  { $eq: ["$overviewStatus", "delivered"] },
  { $eq: ["$overviewPayment", "paid"] },
  { $eq: [{ $toUpper: { $ifNull: ["$currency", "USD"] } }, "USD"] },
] };
const legacyProfit = { $cond: [{ $gt: ["$buyingPrice", 0] }, { $subtract: ["$amount", "$buyingPrice"] }, 0] };

function dailyPipeline(since: Date | null, now: Date): PipelineStage[] {
  return [
    { $match: { createdAt: { ...(since && { $gte: since }), $lte: now } } },
    { $set: {
      overviewPayment: { $toLower: { $ifNull: ["$paymentStatus", ""] } },
      overviewFulfillment: { $toLower: { $ifNull: ["$fulfillmentStatus", ""] } },
    } },
    classify,
    { $group: {
      _id: {
        date: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: OVERVIEW_TIME_ZONE } },
        status: "$overviewStatus",
      },
      orders: { $sum: 1 },
      revenue: { $sum: { $cond: [paidUsdDelivery, "$amount", 0] } },
      profit: { $sum: { $cond: [paidUsdDelivery, { $ifNull: ["$profit", legacyProfit] }, 0] } },
    } },
  ];
}

function recentOrder(order: OrderAmounts & Omit<OverviewOrder, "status" | "createdAt" | "currency" | "amount"> & { createdAt: Date }): OverviewOrder {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    gameName: order.gameName,
    packageName: order.packageName,
    amount: order.amount ?? 0,
    currency: order.currency || "USD",
    status: statusFor(order),
    paidBoxesRemaining: order.paymentStatus === "PAID" ? order.remainingBoxes : undefined,
    createdAt: order.createdAt.toISOString(),
  };
}

function emptyDay(date: string): DailyActivity {
  return { date, orders: 0, successfulOrders: 0, revenue: 0, profit: 0 };
}

// Only authenticated, store-wide summaries are shared in this server instance.
const snapshots = new Map<OverviewRange, { day: string; until: number; read: Promise<AdminOverview | string> }>();

export async function loadAdminOverview(range: OverviewRange, exportCsv: boolean, fresh = false) {
  const now = new Date();
  if (exportCsv) return queryOverview(range, true, now);
  const day = localDay(now);
  const cached = snapshots.get(range);
  if (!fresh && cached?.day === day && cached.until > now.getTime()) return cached.read;
  const read = queryOverview(range, false, now);
  snapshots.set(range, { day, until: now.getTime() + 15_000, read });
  try {
    return await read;
  } catch (error) {
    if (snapshots.get(range)?.read === read) snapshots.delete(range);
    throw error;
  }
}

async function loadWebBuilderWallet(): Promise<WebBuilderWalletOverview> {
  const configured = Boolean(process.env.WEBBUILDER_API_KEY?.trim());
  const config = await SupplierConfiguration.findOne({ supplierId: "webbuilder" }).select("enabled").lean();
  const enabled = config?.enabled !== false;

  if (!configured) {
    return { configured: false, enabled, available: null, reserved: null, currency: "USD", status: "unconfigured" };
  }

  try {
    const balance = await getWebBuilderBalance();
    return {
      configured: true,
      enabled,
      available: roundMoney(balance.available_cents / 100),
      reserved: roundMoney(balance.reserved_cents / 100),
      currency: "USD",
      status: enabled ? "live" : "disabled",
    };
  } catch (error) {
    return {
      configured: true,
      enabled,
      available: null,
      reserved: null,
      currency: "USD",
      status: "unavailable",
      error: error instanceof Error ? error.message.slice(0, 120) : "Unable to load live balance",
    };
  }
}

async function queryOverview(range: OverviewRange, exportCsv: boolean, now: Date) {
  const today = localDay(now);
  const todayStart = new Date(`${today}T00:00:00+07:00`);
  const days = OVERVIEW_RANGES[range].days;
  const rangeStart = days === null ? null : new Date(todayStart.getTime() - (days - 1) * DAY_MS);
  const activityStart = new Date(todayStart.getTime() - 6 * DAY_MS);
  const since = !exportCsv && rangeStart && rangeStart > activityStart ? activityStart : rangeStart;

  await connectDB();
  const [groups, boxes, orders, webBuilder] = await Promise.all([
    Order.aggregate<DailyGroup>(dailyPipeline(since, now)).allowDiskUse(true),
    loadLuckyBoxOrders({ limit: 8, today: todayStart, chartStart: since ?? new Date(0), activeSince: todayStart, chartZone: OVERVIEW_TIME_ZONE }),
    exportCsv ? [] : Order.find({ createdAt: { $lte: now } })
      .select("orderNumber gameName packageName amount currency paymentStatus fulfillmentStatus webBuilderBlocked lastSupplierStatus createdAt")
      .sort({ createdAt: -1 }).limit(8).lean<RecentOrder[]>(),
    exportCsv
      ? Promise.resolve<WebBuilderWalletOverview>({ configured: false, enabled: true, available: null, reserved: null, currency: "USD", status: "unconfigured" })
      : loadWebBuilderWallet(),
  ]);

  const counts = emptyCounts();
  const byDay = new Map<string, DailyActivity>();
  const add = (date: string, status: FulfillmentStatus, orders: number, revenue: number, profit: number) => {
    const day = byDay.get(date) ?? emptyDay(date);
    day.orders += orders;
    if (status === "delivered") day.successfulOrders += orders;
    day.revenue += revenue;
    day.profit += profit;
    byDay.set(date, day);
    if (date === today) counts[status] += orders;
  };

  for (const { _id, orders, revenue, profit } of groups) add(_id.date, _id.status, orders, revenue, profit);
  for (const box of boxes.buckets) {
    if (box.createdAt > now || (since && box.createdAt < since)) continue;
    const status = statusFor(box);
    const earned = status === "delivered" && box.paymentStatus.toLowerCase() === "paid" && box.currency.toUpperCase() === "USD";
    add(localDay(box.createdAt), status, box.count, earned ? box.amount : 0, earned ? box.profit : 0);
  }

  const rangeDay = rangeStart && localDay(rangeStart);
  const selected = [...byDay.values()].filter(day => !rangeDay || day.date >= rangeDay);
  if (exportCsv) {
    const rows = selected.sort((a, b) => a.date.localeCompare(b.date)).map(day =>
      [day.date, day.orders, day.successfulOrders, day.revenue.toFixed(2), day.profit.toFixed(2)].join(","));
    return ["Date (ICT),Orders,Successful orders,Revenue (USD),Gross profit (USD)", ...rows].join("\r\n") + "\r\n";
  }

  const payload: AdminOverview = {
    updatedAt: now.toISOString(),
    revenue: roundMoney(selected.reduce((total, day) => total + day.revenue, 0)),
    profit: roundMoney(selected.reduce((total, day) => total + day.profit, 0)),
    webBuilder,
    activity: Array.from({ length: 7 }, (_, index) => {
      const date = localDay(new Date(activityStart.getTime() + index * DAY_MS));
      const day = byDay.get(date) ?? emptyDay(date);
      return { ...day, revenue: roundMoney(day.revenue), profit: roundMoney(day.profit) };
    }),
    fulfillment: { date: today, counts },
    recentOrders: [
      ...orders.map(order => recentOrder({ ...order, id: String(order._id) })),
      ...boxes.rows.map(recentOrder),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8),
  };
  return payload;
}
