import { OVERVIEW_RANGES, type OverviewRange } from "@/lib/adminOverview";
import { loadAdminOverview } from "@/lib/services/adminOverviewService";
import { isVngzzGameConfigured } from "@/lib/suppliers/vngzz2";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Game } from "@/models/Game";
import { GamePackage } from "@/models/GamePackage";
import { Order } from "@/models/Order";
import { requireAdminAuth } from "@/lib/auth";
import { loadLuckyBoxOrders } from "@/lib/services/luckyBoxAnalyticsService";

export const dynamic = "force-dynamic";
const PAID = ["paid", "PAID"];
const PENDING_FULFILLMENT = ["pending", "NOT_STARTED", "processing", "PROCESSING"];
const PENDING_PAYMENT = ["pending", "PENDING"];
const COMPLETED_FULFILLMENT = ["completed", "COMPLETED", "delivered", "DELIVERED"];
const FAILED_FULFILLMENT = ["failed", "FAILED"];
const FAILED_PAYMENT = ["failed", "FAILED"];

// Only the four supported ranges are retained per server instance. Authenticate
// on every request and never let a shared HTTP cache store admin responses.
const snapshots = new Map<number, {
  expires: number;
  result: ReturnType<typeof queryOverview>;
}>();

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const range = req.nextUrl.searchParams.get("range");
  if (range !== null) {
    if (!Object.hasOwn(OVERVIEW_RANGES, range)) {
      return NextResponse.json({ success: false, error: "Invalid dashboard date range." }, { status: 400 });
    }
    try {
      const data = await loadAdminOverview(
        range as OverviewRange,
        req.nextUrl.searchParams.get("format") === "csv",
        req.nextUrl.searchParams.get("fresh") === "1",
      );
      if (typeof data === "string") {
        return new NextResponse(data, { headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="riel-overview-${range}.csv"`,
          "Cache-Control": "private, no-store",
        } });
      }
      return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      console.error("Admin dashboard query failed:", error);
      return NextResponse.json({ success: false, error: "Dashboard data is unavailable. Please retry." }, { status: 503 });
    }
  }
  const requestedDays = Number(req.nextUrl.searchParams.get("days") || 14);
  const days = [7, 14, 30, 90].includes(requestedDays) ? requestedDays : 14;
  const now = Date.now();
  let snapshot = snapshots.get(days);
  if (!snapshot || snapshot.expires <= now || req.nextUrl.searchParams.get("refresh") === "1") {
    // Don't reuse yesterday's stats after midnight in Cambodia.
    const nextMidnight = Math.floor((now + 7 * 3600_000) / 86400_000 + 1) * 86400_000 - 7 * 3600_000;
    snapshot = { expires: Math.min(now + 30_000, nextMidnight), result: queryOverview(days) };
    snapshots.set(days, snapshot);
  }
  try {
    return NextResponse.json(await snapshot.result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (snapshots.get(days) === snapshot) snapshots.delete(days);
    console.error("MongoDB overview query failed:", error);
    return NextResponse.json(
      { success: false, error: "Dashboard data is unavailable. Please retry." },
      { status: 503 }
    );
  }
}

async function queryOverview(days: number) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  const activePaymentWindow = new Date(Date.now() - 30 * 60_000);
  const khNow = new Date(Date.now() + 7 * 3600_000);
  khNow.setUTCHours(0, 0, 0, 0);
  const todayStart = new Date(khNow.getTime() - 7 * 3600_000);
  const sevenDaysStart = new Date(todayStart.getTime() - 6 * 86400_000);
  const monthStart = new Date(todayStart.getTime() - 29 * 86400_000);

    await connectDB();

    const [gameStats, packageStats, [orderResults], boxes] = await Promise.all([
      Game.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            active: { $sum: { $cond: ["$isActive", 1, 0] } },
          },
        },
      ]),
      GamePackage.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            active: { $sum: { $cond: ["$isActive", 1, 0] } },
          },
        },
      ]),
      Order.aggregate([
        {
          $facet: {
            stats: [
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  completedOrders: {
                    $sum: {
                      $cond: [{ $in: ["$fulfillmentStatus", COMPLETED_FULFILLMENT] }, 1, 0],
                    },
                  },
                  pendingOrders: {
                    $sum: {
                      $cond: [
                        {
                          $or: [
                            {
                              $and: [
                                { $in: ["$paymentStatus", PAID] },
                                { $in: ["$fulfillmentStatus", PENDING_FULFILLMENT] },
                              ],
                            },
                            {
                              $and: [
                                { $in: ["$paymentStatus", PENDING_PAYMENT] },
                                { $gte: ["$createdAt", activePaymentWindow] },
                              ],
                            },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  failedOrders: {
                    $sum: {
                      $cond: [
                        {
                          $or: [
                            { $in: ["$fulfillmentStatus", FAILED_FULFILLMENT] },
                            { $in: ["$paymentStatus", FAILED_PAYMENT] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  totalRevenue: {
                    $sum: {
                      $cond: [{ $in: ["$paymentStatus", PAID] }, { $ifNull: ["$amount", 0] }, 0],
                    },
                  },
                  totalProfit: {
                    $sum: {
                      $cond: [{ $in: ["$paymentStatus", PAID] }, { $ifNull: ["$profit", 0] }, 0],
                    },
                  },
                  profitToday: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $in: ["$paymentStatus", PAID] },
                            { $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, todayStart] },
                          ],
                        },
                        { $ifNull: ["$profit", 0] },
                        0,
                      ],
                    },
                  },
                  profit7d: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $in: ["$paymentStatus", PAID] },
                            { $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, sevenDaysStart] },
                          ],
                        },
                        { $ifNull: ["$profit", 0] },
                        0,
                      ],
                    },
                  },
                  profit30d: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $in: ["$paymentStatus", PAID] },
                            { $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, monthStart] },
                          ],
                        },
                        { $ifNull: ["$profit", 0] },
                        0,
                      ],
                    },
                  },
                  robuxRevenueToday: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $in: ["$paymentStatus", PAID] },
                            { $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, todayStart] },
                            {
                              $or: [
                                { $regexMatch: { input: { $ifNull: ["$gameSlug", ""] }, regex: "robux|roblox", options: "i" } },
                                { $regexMatch: { input: { $ifNull: ["$gameName", ""] }, regex: "robux|roblox", options: "i" } },
                              ],
                            },
                          ],
                        },
                        { $ifNull: ["$amount", 0] },
                        0,
                      ],
                    },
                  },
                  robuxProfitToday: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $in: ["$paymentStatus", PAID] },
                            { $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, todayStart] },
                            {
                              $or: [
                                { $regexMatch: { input: { $ifNull: ["$gameSlug", ""] }, regex: "robux|roblox", options: "i" } },
                                { $regexMatch: { input: { $ifNull: ["$gameName", ""] }, regex: "robux|roblox", options: "i" } },
                              ],
                            },
                          ],
                        },
                        { $ifNull: ["$profit", 0] },
                        0,
                      ],
                    },
                  },
                  robuxOrdersToday: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $in: ["$paymentStatus", PAID] },
                            { $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, todayStart] },
                            {
                              $or: [
                                { $regexMatch: { input: { $ifNull: ["$gameSlug", ""] }, regex: "robux|roblox", options: "i" } },
                                { $regexMatch: { input: { $ifNull: ["$gameName", ""] }, regex: "robux|roblox", options: "i" } },
                              ],
                            },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                },
              },
            ],
            recentOrders: [
              { $sort: { createdAt: -1 } },
              { $limit: 8 },
              {
                $project: {
                  _id: 1,
                  orderNumber: 1,
                  gameName: 1,
                  packageName: 1,
                  supplier: 1,
                  playerId: 1,
                  amount: 1,
                  profit: 1,
                  paymentStatus: 1,
                  fulfillmentStatus: 1,
                  createdAt: 1,
                },
              },
            ],
            dailyOrders: [
              { $match: { createdAt: { $gte: start } } },
              {
                $group: {
                  _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                  orders: { $sum: 1 },
                },
              },
              { $sort: { _id: 1 } },
            ],
            dailyRevenue: [
              {
                $match: {
                  paymentStatus: { $in: PAID },
                  $or: [
                    { paidAt: { $gte: start } },
                    { paidAt: null, createdAt: { $gte: start } },
                  ],
                },
              },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: "%Y-%m-%d",
                      date: { $ifNull: ["$paidAt", "$createdAt"] },
                    },
                  },
                  revenue: { $sum: "$amount" },
                },
              },
              { $sort: { _id: 1 } },
            ],
          },
        },
      ]),
      loadLuckyBoxOrders({ limit: 8, today: todayStart, chartStart: start, activeSince: activePaymentWindow }),
    ]);

    const roundMoney = (val: number) => Math.round(val * 100) / 100;
    const luckyBoxRows = boxes.buckets;
    const paidBoxes = luckyBoxRows.filter((row) => String(row.paymentStatus || "").toUpperCase() === "PAID");
    const boxCompleted = luckyBoxRows.filter((row) =>
      COMPLETED_FULFILLMENT.map((s) => s.toLowerCase()).includes(String(row.fulfillmentStatus || "").toLowerCase())
    ).reduce((n, row) => n + row.count, 0);
    const boxPending = luckyBoxRows.filter((row) => {
      const p = String(row.paymentStatus || "").toUpperCase();
      const f = String(row.fulfillmentStatus || "").toLowerCase();
      return (p === "PAID" && PENDING_FULFILLMENT.map((s) => s.toLowerCase()).includes(f)) ||
        (p === "PENDING" && new Date(row.createdAt).getTime() >= activePaymentWindow.getTime());
    }).reduce((n, row) => n + row.count, 0);
    const boxFailed = luckyBoxRows.filter((row) =>
      FAILED_FULFILLMENT.map((s) => s.toLowerCase()).includes(String(row.fulfillmentStatus || "").toLowerCase()) ||
      FAILED_PAYMENT.map((s) => s.toUpperCase()).includes(String(row.paymentStatus || "").toUpperCase())
    ).reduce((n, row) => n + row.count, 0);

    let boxRevenue = 0;
    let boxProfit = 0;
    let boxRevenueToday = 0;
    let boxProfitToday = 0;
    let boxProfit7d = 0;
    let boxProfit30d = 0;
    let boxPaidOrdersToday = 0;
    let robuxBoxRevenueToday = 0;
    let robuxBoxProfitToday = 0;
    let robuxBoxOrdersToday = 0;

    for (const box of paidBoxes) {
      const amt = Number(box.amount || 0);
      const prof = Number(box.profit || 0);
      const effectiveTime = new Date(box.paidAt || box.createdAt).getTime();
      boxRevenue += amt;
      boxProfit += prof;
      if (effectiveTime >= todayStart.getTime()) {
        boxRevenueToday += amt;
        boxProfitToday += prof;
        boxPaidOrdersToday += box.count;
        if (box.boxCategory === "robux") {
          robuxBoxRevenueToday += amt;
          robuxBoxProfitToday += prof;
          robuxBoxOrdersToday += box.count;
        }
      }
      if (effectiveTime >= sevenDaysStart.getTime()) boxProfit7d += prof;
      if (effectiveTime >= monthStart.getTime()) boxProfit30d += prof;
    }

    const luckyDrawOrdersToday = luckyBoxRows.filter(
      (row) => new Date(row.createdAt).getTime() >= todayStart.getTime()
    ).reduce((n, row) => n + row.count, 0);

    const orderStats = orderResults?.stats?.[0];
    const totalOrders = (orderStats?.totalOrders ?? 0) + boxes.total;
    const completedOrders = (orderStats?.completedOrders ?? 0) + boxCompleted;
    const pendingOrders = (orderStats?.pendingOrders ?? 0) + boxPending;
    const failedOrders = (orderStats?.failedOrders ?? 0) + boxFailed;
    const totalRevenue = roundMoney((orderStats?.totalRevenue ?? 0) + boxRevenue);
    const totalProfit = roundMoney((orderStats?.totalProfit ?? 0) + boxProfit);
    const profitToday = roundMoney((orderStats?.profitToday ?? 0) + boxProfitToday);
    const profit7d = roundMoney((orderStats?.profit7d ?? 0) + boxProfit7d);
    const profit30d = roundMoney((orderStats?.profit30d ?? 0) + boxProfit30d);

    const robuxRevenueToday = roundMoney((orderStats?.robuxRevenueToday ?? 0) + robuxBoxRevenueToday);
    const robuxProfitToday = roundMoney((orderStats?.robuxProfitToday ?? 0) + robuxBoxProfitToday);
    const robuxOrdersToday = (orderStats?.robuxOrdersToday ?? 0) + robuxBoxOrdersToday;
    const luckyDrawRevenueToday = roundMoney(boxRevenueToday);
    const luckyDrawProfitToday = roundMoney(boxProfitToday);
    const luckyDrawPaidOrdersToday = boxPaidOrdersToday;

    const totalGames = gameStats?.[0]?.total ?? 0;
    const activeGames = gameStats?.[0]?.active ?? 0;
    const totalPackages = packageStats?.[0]?.total ?? 0;
    const activePackages = packageStats?.[0]?.active ?? 0;

    const recentOrders = [
      ...(orderResults?.recentOrders ?? []).map((order: Record<string, unknown>) => ({
        id: String(order._id),
        orderNumber: order.orderNumber,
        gameName: order.gameName,
        packageName: order.packageName,
        supplier: order.supplier,
        playerId: order.playerId,
        amount: order.amount,
        profit: order.profit,
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: order.fulfillmentStatus,
        createdAt: order.createdAt,
      })),
      ...boxes.rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 8).map((box) => ({
        id: box.id,
        orderNumber: box.orderNumber,
        gameName: box.gameName,
        packageName: box.packageName,
        supplier: box.supplier,
        playerId: box.playerId,
        amount: box.amount,
        profit: box.profit,
        paymentStatus: box.paymentStatus,
        fulfillmentStatus: box.fulfillmentStatus,
        createdAt: box.createdAt,
      })),
    ]
      .sort((a, b) => new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime())
      .slice(0, 8);

    const dailyOrders = orderResults?.dailyOrders ?? [];
    const dailyRevenue = orderResults?.dailyRevenue ?? [];

    const daily = new Map<string, { date: string; revenue: number; orders: number }>();
    for (const entry of dailyOrders) {
      daily.set(entry._id, { date: entry._id, revenue: 0, orders: entry.orders });
    }
    for (const entry of dailyRevenue) {
      const existing = daily.get(entry._id);
      daily.set(entry._id, {
        date: entry._id,
        revenue: Number((entry.revenue ?? 0).toFixed(2)),
        orders: existing?.orders ?? 0,
      });
    }
    for (const box of luckyBoxRows) {
      const created = new Date(box.createdAt);
      if (created >= start) {
        const dayKey = created.toISOString().slice(0, 10);
        const existing = daily.get(dayKey) || { date: dayKey, revenue: 0, orders: 0 };
        existing.orders += box.count;
        daily.set(dayKey, existing);
      }
      if (String(box.paymentStatus || "").toUpperCase() === "PAID") {
        const paidDate = new Date(box.paidAt || box.createdAt);
        if (paidDate >= start) {
          const dayKey = paidDate.toISOString().slice(0, 10);
          const existing = daily.get(dayKey) || { date: dayKey, revenue: 0, orders: 0 };
          existing.revenue = roundMoney(existing.revenue + Number(box.amount || 0));
          daily.set(dayKey, existing);
        }
      }
    }

    return {
      success: true,
      dbConnected: true,
      days,
      stats: {
        totalRevenue,
        totalProfit,
        profitToday,
        profit7d,
        profit30d,
        robuxRevenueToday,
        robuxProfitToday,
        robuxOrdersToday,
        luckyDrawRevenueToday,
        luckyDrawProfitToday,
        luckyDrawOrdersToday,
        luckyDrawPaidOrdersToday,
        totalOrders,
        pendingOrders,
        completedOrders,
        failedOrders,
        activeGames,
        totalGames,
        activePackages,
        totalPackages,
      },
      recentOrders,
      salesChart: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
      suppliers: {
        webbuilder: { configured: Boolean(process.env.WEBBUILDER_API_KEY) },
        vngzz2: { configured: isVngzzGameConfigured() },
      },
    };
}
