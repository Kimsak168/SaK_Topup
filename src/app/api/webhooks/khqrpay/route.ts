import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { verifyKhqrPayWebhookSignature } from "@/lib/services/khqrPayService";
import { reconcileOrderPayment } from "@/lib/services/paymentReconciliationService";
import { reconcileAnyBoxByRef } from "@/lib/services/boxPaymentReconciler";
import { dispatchOrderNotifications } from "@/lib/services/telegramNotificationService";

export const dynamic = "force-dynamic";

/**
 * KHQR PAY Webhook Handler (https://khqrpay.site/webhooks)
 * Receives: payment.update event
 * Statuses: Paid, Expired, Failed
 */
export async function POST(req: NextRequest) {
  try {
    const signature = req.headers.get("x-webhook-signature");
    const rawBody = await req.text();

    if (!rawBody) {
      return NextResponse.json({ ok: false, error: "Empty webhook payload" }, { status: 400 });
    }

    // Verify the exact body before parsing the event.
    const isValid = verifyKhqrPayWebhookSignature({
      rawBody,
      signature,
    });

    if (!isValid) {
      console.warn("[KHQR Pay Webhook] Signature verification failed.");
      return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 401 });
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ ok: false, error: "Malformed JSON payload" }, { status: 400 });
    }

    const paymentId = String(payload.id || "").trim();
    const status = String(payload.status || "").trim().toLowerCase();

    if (payload.event !== "payment.update" || !/^\d{12}$/.test(paymentId) || !["paid", "failed", "expired"].includes(status)) {
      return NextResponse.json({ ok: false, error: "Invalid payment event" }, { status: 400 });
    }

    console.log(`[KHQR Pay Webhook] Received update for payment ${paymentId}: ${status}`);

    await connectDB();
    const transactionId = `khqrpay-${paymentId}`;
    const order = await Order.findOne({ transactionId });

    if (!order) {
      // A callback can arrive before QR creation has saved the transaction ID.
      // Only the game's provider inquiry may confirm payment and reserve stock.
      const box = await reconcileAnyBoxByRef({ transactionId });
      if (status === "paid" && !box?.isPaid && box?.paymentStatus !== "REVIEW") {
        return NextResponse.json({ ok: false, error: "Verification incomplete" }, { status: 503 });
      }
      return NextResponse.json({ ok: true, orderNumber: box?.orderNumber, status: box?.paymentStatus });
    }

    if (status === "paid") {
      const settledOrder = await reconcileOrderPayment(order, true);
      if (settledOrder.paymentStatus !== "PAID") {
        return NextResponse.json({ ok: false, error: "Verification incomplete" }, { status: 503 });
      }

      // Dispatch order notifications to Telegram
      void dispatchOrderNotifications(settledOrder.orderNumber).catch((err) => {
        console.error(`[KHQR Pay Webhook] Notification dispatch error for ${settledOrder.orderNumber}:`, err);
      });

      return NextResponse.json({ ok: true, orderNumber: settledOrder.orderNumber, status: "PAID" });
    } else if (status === "expired" || status === "failed") {
      await Order.updateOne(
        { _id: order._id, transactionId: order.transactionId, paymentStatus: "PENDING" },
        { $set: { paymentStatus: status === "expired" ? "EXPIRED" : "FAILED", updatedAt: new Date() } }
      );
      return NextResponse.json({ ok: true, orderNumber: order.orderNumber, status });
    }

    return NextResponse.json({ ok: true, status });
  } catch (err: unknown) {
    console.error("[KHQR Pay Webhook] Exception:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Internal webhook error" },
      { status: 500 }
    );
  }
}
