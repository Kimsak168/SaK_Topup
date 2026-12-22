import { after, NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { isPermanentVerificationConflict, paymentGatewayForOrder, reconcileOrderPayment } from "@/lib/services/paymentReconciliationService";
import {
  dispatchOrderNotifications,
} from "@/lib/services/telegramNotificationService";
import { reconcilePendingPaymentsBatch } from "@/lib/services/cronPaymentWorker";
import { reconcileSupplierOrdersBatch } from "@/lib/services/cronSupplierWorker";
import { triggerAutomaticFulfillment, watchSupplierFulfillmentUntilFinal } from "@/lib/services/fulfillmentService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Other orders still get a periodic sweep, without starting two batch jobs on every browser poll.
let nextSweepAt = 0;
async function sweepOtherOrders() {
  if (Date.now() < nextSweepAt) return;
  nextSweepAt = Date.now() + 30_000;
  await reconcilePendingPaymentsBatch(2, 4000).catch(() => {});
  await reconcileSupplierOrdersBatch(2, 4000).catch(() => {});
}

export async function POST(req: NextRequest) {
  const started = Date.now();
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
      ["orderNumber", "transactionId"].some(key => body[key] !== undefined && (typeof body[key] !== "string" || body[key].length > 256))) {
      return NextResponse.json({ success: false, error: "Invalid payment reference" }, { status: 400 });
    }
    const orderNumber = body.orderNumber?.trim();
    const transactionId = body.transactionId?.trim();
    if (!orderNumber && !transactionId) return NextResponse.json({ success: false, error: "Order number or transaction ID is required" }, { status: 400 });
    await connectDB();
    const order = await Order.findOne(
      { ...(orderNumber ? { orderNumber } : {}), ...(transactionId ? { transactionId } : {}) },
      "-qrImage -qrPngUrl -qrString -telegramNotifications"
    );
    if (!order) return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    if (paymentGatewayForOrder(order) !== "aba_payway_v2") return NextResponse.json({ success: false, error: "Payment gateway mismatch" }, { status: 400 });
    // Persist verified settlement before replying. Supplier polling can take tens of seconds.
    const latest = await reconcileOrderPayment(order, false);
    const currentOrderNumber = order.orderNumber;
    const paymentStatus = String(latest.paymentStatus).toUpperCase();
    const isPaid = paymentStatus === "PAID";
    const followUp = async () => {
      let status = String(latest.fulfillmentStatus).toLowerCase();
      if (isPaid && ["not_started", "pending"].includes(status)) {
        // The atomic claim also protects concurrent webhook and watcher attempts.
        const result = await triggerAutomaticFulfillment(currentOrderNumber).catch(() => null);
        if (result) status = String(result.fulfillmentStatus).toLowerCase();
      }
      await dispatchOrderNotifications(currentOrderNumber).catch(() => {});
      if (isPaid && !["completed", "delivered", "failed"].includes(status)) {
        const remaining = 55_000 - (Date.now() - started);
        if (remaining > 0) await watchSupplierFulfillmentUntilFinal(currentOrderNumber, remaining).catch(() => {});
      }
      if (Date.now() - started < 48_000) await sweepOtherOrders();
    };
    try {
      after(followUp);
    } catch {
      void followUp().catch(() => {});
    }
    return NextResponse.json({ success: true, orderNumber: latest.orderNumber, paymentStatus, fulfillmentStatus: latest.fulfillmentStatus, isPaid });
  } catch (error) {
    if (isPermanentVerificationConflict(error)) return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Payment verification conflict" }, { status: 400 });
    return NextResponse.json({ success: false, error: "Payment verification temporarily unavailable" }, { status: 503 });
  }
}
