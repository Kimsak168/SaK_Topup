import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { requireAdminAuth } from "@/lib/auth";
import { getAdminPagination, escapeSearchRegex } from "@/lib/adminQuery";
import { dispatchOrderNotifications } from "@/lib/services/telegramOutboxService";
import { loadLuckyBoxOrders } from "@/lib/services/luckyBoxAnalyticsService";

export const dynamic = "force-dynamic";
const COMPLETED = { fulfillmentStatus: { $in: ["completed", "COMPLETED", "delivered", "DELIVERED"] as const } };
const PENDING = { $or: [
  { fulfillmentStatus: { $in: ["NOT_STARTED", "pending", "processing", "PROCESSING"] as const } },
  { paymentStatus: { $in: ["pending", "PENDING"] as const } },
] };
const FAILED = { $or: [
  { fulfillmentStatus: { $in: ["failed", "FAILED"] as const } },
  { paymentStatus: { $in: ["failed", "FAILED"] as const } },
] };

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    await connectDB();
    const { searchParams } = new URL(req.url);

    const search = searchParams.get("search")?.trim() || "";
    const status = searchParams.get("status")?.trim().toLowerCase() || "all";
    const supplier = searchParams.get("supplier")?.trim().toLowerCase() || "all";
    const { page, limit } = getAdminPagination(searchParams);

    const filter: Record<string, unknown> = {};

    if (supplier !== "all") {
      filter.supplier = supplier;
    }

    const conditions: Record<string, unknown>[] = [];
    if (status === "completed") conditions.push(COMPLETED);
    else if (status === "pending") conditions.push(PENDING);
    else if (status === "failed") conditions.push(FAILED);

    if (search) {
      const literalSearch = escapeSearchRegex(search);
      conditions.push({ $or: [
        { orderNumber: { $regex: literalSearch, $options: "i" } },
        { playerId: { $regex: literalSearch, $options: "i" } },
        { gameName: { $regex: literalSearch, $options: "i" } },
        { packageName: { $regex: literalSearch, $options: "i" } },
        { playerName: { $regex: literalSearch, $options: "i" } },
      ] });
    }
    if (conditions.length) filter.$and = conditions;

    const [rawOrders, allOrdersForKpi, allBoxRows] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).lean().catch(() => []),
      Order.find({}).lean().catch(() => []),
      loadLuckyBoxOrders(),
    ]);

    const normalizeOrder = (o: (typeof rawOrders)[number]) => ({
      id: String(o._id),
      orderNumber: o.orderNumber,
      gameSlug: o.gameSlug,
      gameName: o.gameName,
      packageName: o.packageName,
      supplier: o.supplier,
      supplierProductCode: o.supplierProductCode,
      playerId: o.playerId,
      serverId: o.serverId || null,
      playerName: o.playerName || null,
      amount: o.amount,
      buyingPrice: o.buyingPrice || 0,
      profit: o.profit || 0,
      currency: o.currency || "USD",
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      transactionId: o.transactionId || null,
      paidAt: o.paidAt || null,
      fulfilledAt: o.fulfilledAt || null,
      supplierOrderId: o.supplierOrderId || null,
      customerContact: o.customerContact || null,
      adminNotes: o.adminNotes || "",
      errorLog: o.errorLog || "",
      createdAt: o.createdAt,
      updatedAt: o.updatedAt || o.createdAt,
    });

    const boxRows = allBoxRows.filter((row) => {
      if (supplier !== "all" && row.supplier !== supplier) return false;
      const f = row.fulfillmentStatus.toLowerCase();
      const p = row.paymentStatus.toLowerCase();
      if (status === "completed" && !["completed", "delivered"].includes(f)) return false;
      if (status === "pending" && !(["not_started", "pending", "processing"].includes(f) || p === "pending")) return false;
      if (status === "failed" && !(f === "failed" || p === "failed")) return false;
      if (search) {
        const q = search.toLowerCase();
        const hay = [row.orderNumber, row.playerId, row.gameName, row.packageName, row.playerName || ""]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const combined = [...rawOrders.map(normalizeOrder), ...boxRows].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const total = combined.length;
    const paginatedOrders = combined.slice((page - 1) * limit, page * limit);

    const khNow = new Date(Date.now() + 7 * 3600_000);
    khNow.setUTCHours(0, 0, 0, 0);
    const todayStartMs = khNow.getTime() - 7 * 3600_000;

    const isRobux = (slug?: string, name?: string) => /robux|roblox/i.test(`${slug || ""} ${name || ""}`);
    const kpiItems = [
      ...allOrdersForKpi.map((o) => ({
        paymentStatus: String(o.paymentStatus || "").toUpperCase(),
        fulfillmentStatus: String(o.fulfillmentStatus || "").toLowerCase(),
        amount: Number(o.amount || 0),
        profit: Number(o.profit || 0),
        effectiveTime: new Date(o.paidAt || o.createdAt).getTime(),
        isRobux: isRobux(o.gameSlug, o.gameName),
        isLuckyDraw: false,
      })),
      ...allBoxRows.map((b) => ({
        paymentStatus: String(b.paymentStatus || "").toUpperCase(),
        fulfillmentStatus: String(b.fulfillmentStatus || "").toLowerCase(),
        amount: Number(b.amount || 0),
        profit: Number(b.profit || 0),
        effectiveTime: new Date(b.paidAt || b.createdAt).getTime(),
        isRobux: b.boxCategory === "robux",
        isLuckyDraw: true,
      })),
    ];

    const roundMoney = (val: number) => Math.round(val * 100) / 100;
    const totalOrders = kpiItems.length;
    const completedCount = kpiItems.filter((i) => ["completed", "delivered"].includes(i.fulfillmentStatus)).length;
    const pendingCount = kpiItems.filter((i) => ["not_started", "pending", "processing"].includes(i.fulfillmentStatus) || i.paymentStatus === "PENDING").length;
    const failedCount = kpiItems.filter((i) => i.fulfillmentStatus === "failed" || i.paymentStatus === "FAILED").length;
    const totalRevenue = roundMoney(kpiItems
      .filter((i) => ["completed", "delivered"].includes(i.fulfillmentStatus))
      .reduce((sum, i) => sum + i.amount, 0));
    const paidTodayItems = kpiItems.filter((i) => i.paymentStatus === "PAID" && i.effectiveTime >= todayStartMs);
    const profitToday = roundMoney(paidTodayItems.reduce((sum, i) => sum + i.profit, 0));
    const robuxProfitToday = roundMoney(paidTodayItems.filter((i) => i.isRobux).reduce((sum, i) => sum + i.profit, 0));
    const luckyDrawPaidToday = paidTodayItems.filter((i) => i.isLuckyDraw);
    const luckyDrawTotalToday = roundMoney(luckyDrawPaidToday.reduce((sum, i) => sum + i.amount, 0));
    const luckyDrawProfitToday = roundMoney(luckyDrawPaidToday.reduce((sum, i) => sum + i.profit, 0));
    const luckyDrawCountToday = luckyDrawPaidToday.length;

    return NextResponse.json({
      success: true,
      orders: paginatedOrders,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
      kpi: {
        totalOrders,
        completedCount,
        pendingCount,
        failedCount,
        totalRevenue,
        profitToday,
        robuxProfitToday,
        luckyDrawTotalToday,
        luckyDrawProfitToday,
        luckyDrawCountToday,
      },
    });
  } catch (error: unknown) {
    console.error("Admin GET orders error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to load orders",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    await connectDB();
    const body = await req.json();
    const { orderId, fulfillmentStatus, paymentStatus, adminNotes, supplierOrderId, deliveryVerified } = body;

    if (!orderId) {
      return NextResponse.json(
        { success: false, error: "Missing orderId" },
        { status: 400 }
      );
    }

    if (typeof orderId !== "string" || !/^[a-f\d]{24}$/i.test(orderId) ||
      (fulfillmentStatus !== undefined && (typeof fulfillmentStatus !== "string" || !["NOT_STARTED", "PENDING", "PROCESSING", "COMPLETED", "DELIVERED", "FAILED"].includes(fulfillmentStatus.toUpperCase()))) ||
      (adminNotes !== undefined && (typeof adminNotes !== "string" || adminNotes.length > 2000)) ||
      (supplierOrderId !== undefined && (typeof supplierOrderId !== "string" || supplierOrderId.length > 256))) {
      return NextResponse.json({ success: false, error: "Invalid order update" }, { status: 400 });
    }
    const current = await Order.findById(orderId);
    if (!current) return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    const nextDelivery = String(fulfillmentStatus || current.fulfillmentStatus).toLowerCase();
    const changedDelivery = nextDelivery !== String(current.fulfillmentStatus).toLowerCase();
    if (changedDelivery && ["completed", "delivered", "failed"].includes(nextDelivery) &&
      (deliveryVerified !== true || typeof adminNotes !== "string" || adminNotes.trim().length < 5)) {
      return NextResponse.json({ success: false, error: "Confirm the supplier outcome and add a verification reason (at least 5 characters)." }, { status: 400 });
    }
    if (changedDelivery && ["completed", "delivered"].includes(nextDelivery) && String(current.paymentStatus).toUpperCase() !== "PAID") {
      return NextResponse.json({ success: false, error: "Payment must be verified before confirming delivery." }, { status: 400 });
    }
    if (changedDelivery && ["completed", "delivered"].includes(String(current.fulfillmentStatus).toLowerCase())) {
      return NextResponse.json({ success: false, error: "A confirmed delivery cannot be downgraded." }, { status: 409 });
    }

    const updateFields: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (fulfillmentStatus) updateFields.fulfillmentStatus = nextDelivery === "not_started" ? "NOT_STARTED" : nextDelivery;
    if (changedDelivery && ["completed", "delivered"].includes(nextDelivery)) updateFields.fulfilledAt = new Date();
    if (changedDelivery && nextDelivery === "failed") updateFields.errorLog = String(adminNotes).trim();
    
    // Protect payment integrity: Do not allow arbitrary manual bypass to PAID without verification.
    // If setting to cancelled or failed, allow it; but changing to PAID must go through payment reconciliation.
    if (paymentStatus) {
      const pUpper = String(paymentStatus).toUpperCase();
      if (pUpper !== String(current.paymentStatus).toUpperCase() && pUpper !== "CANCELLED") {
        return NextResponse.json(
          {
            success: false,
            error: "Payment statuses require provider verification. Use Reconcile; refunds use the refund workflow.",
          },
          { status: 400 }
        );
      }
      if (pUpper === "CANCELLED" && String(current.paymentStatus).toUpperCase() === "PENDING") updateFields.paymentStatus = "CANCELLED";
    }

    if (adminNotes !== undefined) updateFields.adminNotes = String(adminNotes).trim();
    if (supplierOrderId !== undefined) updateFields.supplierOrderId = String(supplierOrderId).trim();

    const updated = await Order.findOneAndUpdate({ _id: orderId, paymentStatus: current.paymentStatus, fulfillmentStatus: current.fulfillmentStatus }, { $set: updateFields }, {
      returnDocument: 'after', runValidators: true,
    }).lean();

    if (!updated) {
      return NextResponse.json(
        { success: false, error: "Order not found" },
        { status: 404 }
      );
    }

    if (changedDelivery && ["completed", "delivered", "failed"].includes(nextDelivery)) {
      await dispatchOrderNotifications(updated.orderNumber).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      message: "Order updated successfully",
      order: {
        id: String(updated._id),
        orderNumber: updated.orderNumber,
        fulfillmentStatus: updated.fulfillmentStatus,
        paymentStatus: updated.paymentStatus,
        adminNotes: updated.adminNotes,
      },
    });
  } catch (error: unknown) {
    console.error("Admin PATCH orders error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to update order",
      },
      { status: 500 }
    );
  }
}
