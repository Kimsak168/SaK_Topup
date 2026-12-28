import { MagicChessDrawEntry } from "@/models/MagicChessDrawEntry";
import { recordMagicChessDelivery } from "@/lib/services/magicChessDrawService";
import { magicChessUnits } from "@/lib/magicChessOdds";
import { MagicChessBoxCheckout } from "@/models/MagicChessBoxCheckout";
import { boxUnitPrice } from "@/lib/services/boxNotificationAmounts";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { FREE_FIRE_BOX_CONFIG } from "@/lib/freeFireBoxConfig";
import { FreeFireBoxCheckout } from "@/models/FreeFireBoxCheckout";
import { FreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { GamePackage } from "@/models/GamePackage";
import { verifyWebBuilderWebhookSignature } from "@/lib/suppliers/webbuilder";
import { sendTelegramManualFulfillmentAlert, sendTelegramNotification } from "@/lib/services/telegramNotificationService";
import { cleanFulfillmentErrorReason } from "@/lib/notifications/telegramFormat";

export const dynamic = "force-dynamic";

/**
 * WebBuilder Signed Final-Status Webhook Handler
 * Accepts: order.succeeded, order.failed, order.manual_review
 * Signature: HMAC-SHA256(signing_secret, timestamp + "." + raw_request_body)
 * Durable recording & replay protection via X-WebBuilder-Event.
 */
export async function POST(req: NextRequest) {
  try {
    const signature =
      req.headers.get("x-webbuilder-signature") ||
      req.headers.get("x-signature") ||
      "";

    const timestamp =
      req.headers.get("x-webbuilder-timestamp") ||
      req.headers.get("x-timestamp") ||
      "";

    const eventId =
      req.headers.get("x-webbuilder-event") ||
      req.headers.get("x-event-id") ||
      "";

    // 1. Read raw body as text for byte-exact cryptographic signature verification
    const rawBody = await req.text();

    if (!rawBody) {
      return NextResponse.json({ success: false, error: "Empty webhook payload" }, { status: 400 });
    }

    // 2. Cryptographic signature and freshness verification
    const isValid = verifyWebBuilderWebhookSignature({
      rawBody,
      signature,
      timestamp,
    });

    if (!isValid) {
      console.warn("[WebBuilder Webhook] Signature verification failed or expired timestamp.");
      return NextResponse.json(
        { success: false, error: "Invalid signature or expired timestamp" },
        { status: 401 }
      );
    }

    // 3. Parse JSON after signature verification
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ success: false, error: "Malformed JSON payload" }, { status: 400 });
    }

    const eventType = String(payload.event || payload.type || "");
    const data = (payload.data || payload) as Record<string, unknown>;
    const wbOrderId = String(data.order_id || data.id || "").trim();
    const reference = String(data.reference || "").trim();
    const failureReason = String(data.failure_reason || data.error || "");

    const effectiveEventId = eventId || String(payload.event_id || `${wbOrderId}-${eventType}`);

    if (!wbOrderId && !reference) {
      return NextResponse.json(
        { success: false, error: "Missing order_id or reference in event payload" },
        { status: 400 }
      );
    }

    await connectDB();

    const drawEntry = await FreeFireDrawEntry.findOne({
      $or: [
        ...(wbOrderId ? [{ providerOrderId: wbOrderId }] : []),
        ...(reference ? [{ providerReference: reference }] : []),
      ],
    });
    if (drawEntry) {
      if ((data.product_id && String(data.product_id) !== drawEntry.supplierProductCode) ||
          (data.player_id && String(data.player_id) !== drawEntry.playerId)) {
        return NextResponse.json({ success: false, error: "Provider order does not match the draw entry." }, { status: 409 });
      }
      if ((drawEntry.webhookEvents || []).includes(effectiveEventId)) {
        return NextResponse.json({ success: true, message: "Duplicate draw delivery event acknowledged." });
      }
      const providerStatus = String(data.status || eventType.replace(/^order\./, "")).toLowerCase();
      const deliveryStatus = eventType === "order.succeeded"
        ? "delivered"
        : eventType === "order.failed"
          ? "failed"
          : eventType === "order.manual_review"
            ? "manual_review"
            : null;
      if (!deliveryStatus) return NextResponse.json({ success: true, message: "Draw delivery event acknowledged." });
      const updatedDraw = await FreeFireDrawEntry.findOneAndUpdate(
        { _id: drawEntry._id, webhookEvents: { $ne: effectiveEventId }, deliveryStatus: { $ne: "delivered" } },
        { $addToSet: { webhookEvents: effectiveEventId }, $set: {
          providerOrderId: wbOrderId || drawEntry.providerOrderId,
          providerStatus,
          deliveryStatus,
          deliveryError: deliveryStatus === "failed" || deliveryStatus === "manual_review" ? failureReason.slice(0, 500) || providerStatus : undefined,
          ...(deliveryStatus === "delivered" ? { deliveredAt: new Date() } : {}),
        } },
        { returnDocument: "after" },
      );
      if (updatedDraw) {
        const paidOrder = drawEntry.campaignId?.startsWith("paid:") ? drawEntry.campaignId.split(":")[1] : null;
        const checkout = paidOrder ? await FreeFireBoxCheckout.findOne({ orderNumber: paidOrder }).select("amount totalBoxes boxType").lean() : null;
        const boxType = checkout?.boxType ?? (drawEntry.providerReference.startsWith("RIEL-LITE-") ? "lite"
          : /^(VIPBOX-|RIEL-VIP-)/.test(drawEntry.providerReference) ? "vip" : "standard");
        const config = FREE_FIRE_BOX_CONFIG[boxType];
        const boxAmount = checkout ? boxUnitPrice(checkout) : boxType === "standard" ? 0.68 : config.price;
        const pkg = await GamePackage.findOne({ supplierProductCode: drawEntry.supplierProductCode }).select("buyingPrice").lean().catch(() => null);
        const profit = typeof pkg?.buyingPrice === "number" && Number.isFinite(pkg.buyingPrice)
          ? Math.round((boxAmount - pkg.buyingPrice) * 100) / 100
          : undefined;
        await sendTelegramNotification({
          kind: "ORDER",
          status: deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
          payload: {
            orderNumber: drawEntry.providerReference,
            customerName: drawEntry.playerName,
            gameName: config.name,
            packageName: drawEntry.rewardLabel,
            playerId: drawEntry.playerId,
            amount: boxAmount,
            currency: "USD",
            profit,
            paymentMethod: "aba_payway_v2",
            paymentGateway: "aba_payway_v2",
            supplier: "webbuilder",
            supplierOrderId: wbOrderId || drawEntry.providerOrderId,
            errorReason: updatedDraw.deliveryError,
            occurredAt: new Date(),
          },
        }).catch(() => {});
      }
      return NextResponse.json({ success: true, message: "Draw delivery status recorded." });
    }

    // 4. Locate order in database
    const providerStatus = ({ "order.succeeded": "succeeded", "order.failed": "failed", "order.manual_review": "manual_review" } as Record<string, string>)[eventType];
    if (wbOrderId && providerStatus && (!data.status || data.status === providerStatus)) {
      const mcggDrawEntry = await MagicChessDrawEntry.findOne({
        $or: [
          { providerOrderId: wbOrderId },
          { "deliveryAttempts.providerOrderId": wbOrderId },
          ...(reference ? [{ providerReference: reference }] : []),
        ],
      });
      if (mcggDrawEntry) {
        const previous = mcggDrawEntry.deliveryAttempts?.find(attempt =>
          attempt.providerOrderId === wbOrderId && attempt.reference !== mcggDrawEntry.providerReference
        );
        if (previous && (!reference || reference === previous.reference)) {
          return NextResponse.json({ success: true, message: "Previous delivery attempt acknowledged." });
        }
        if ((mcggDrawEntry.providerOrderId && mcggDrawEntry.providerOrderId !== wbOrderId) ||
            (reference && reference !== mcggDrawEntry.providerReference) ||
            (data.product_id && String(data.product_id) !== mcggDrawEntry.productSku) ||
            (data.zone_id && String(data.zone_id) !== mcggDrawEntry.zoneId) ||
            (data.player_id && String(data.player_id) !== mcggDrawEntry.userId)) {
          return NextResponse.json({ success: false, error: "Provider order does not match the draw entry." }, { status: 409 });
        }
        if ((mcggDrawEntry.webhookEvents || []).includes(effectiveEventId)) {
          return NextResponse.json({ success: true, message: "Duplicate draw delivery event acknowledged." });
        }
        const updatedMcgg = await recordMagicChessDelivery(mcggDrawEntry, {
          id: wbOrderId, status: providerStatus, failure_reason: failureReason,
        }, effectiveEventId);
        if (updatedMcgg && ["delivered", "failed", "manual_review"].includes(updatedMcgg.deliveryStatus)) {
          const deliveryStatus = updatedMcgg.deliveryStatus;
          const orderNumber = mcggDrawEntry.campaignId?.split(":")[1];
          const checkout = orderNumber && mcggDrawEntry.campaignId.startsWith("paid:")
            ? await MagicChessBoxCheckout.findOne({ orderNumber }).select("amount totalBoxes transactionId").lean().catch(() => null)
            : null;
          const boxAmount = checkout ? boxUnitPrice(checkout) : 1.29;
          const pkg = await GamePackage.findOne({ supplierProductCode: mcggDrawEntry.productSku }).select("buyingPrice").lean().catch(() => null);
          const profit = typeof pkg?.buyingPrice === "number" && Number.isFinite(pkg.buyingPrice)
            ? Math.round((boxAmount - pkg.buyingPrice * magicChessUnits(mcggDrawEntry.rewardId)) * 100) / 100
            : undefined;
          await sendTelegramNotification({
            kind: "ORDER",
            status: deliveryStatus === "delivered" ? "SUCCESS" : "FAILED",
            payload: {
              orderNumber: orderNumber || mcggDrawEntry.providerReference,
              customerName: mcggDrawEntry.playerName,
              gameName: "Magic Chess Lucky Box",
              packageName: mcggDrawEntry.rewardName,
              playerId: mcggDrawEntry.userId,
              serverId: mcggDrawEntry.zoneId,
              amount: boxAmount,
              currency: "USD",
              profit,
              paymentMethod: "aba_payway_v2",
              paymentGateway: "aba_payway_v2",
              supplier: "webbuilder",
              supplierOrderId: updatedMcgg.providerOrderId || wbOrderId,
              transactionId: checkout?.transactionId,
              errorReason: updatedMcgg.deliveryError,
              occurredAt: new Date(),
            },
          }).catch(() => {});
        }
        return NextResponse.json({ success: true, message: "Magic Chess draw delivery status recorded." });
      }
    }
    const order = await Order.findOne({
      supplier: "webbuilder",
      $or: [
        ...(wbOrderId ? [{ supplierOrderId: wbOrderId }] : []),
        ...(reference ? [{ orderNumber: reference }] : []),
      ],
    });

    if (!order) {
      console.warn(`[WebBuilder Webhook] Order not found for wbOrderId: ${wbOrderId}, ref: ${reference}`);
      return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    }

    // 5. Idempotent check (replay protection)
    const existingEvents = order.webhookEvents || [];
    if (existingEvents.includes(effectiveEventId)) {
      return NextResponse.json({
        success: true,
        message: `Duplicate webhook event acknowledged: ${effectiveEventId}`,
      });
    }

    // 6. Durable recording & state transition
    const updateQuery: Record<string, unknown> = {
      $addToSet: { webhookEvents: effectiveEventId },
      $set: {
        updatedAt: new Date(),
        lastSupplierStatus: eventType.replace(/^order\./, ""),
      },
    };

    const updateSet = updateQuery.$set as Record<string, unknown>;

    if (eventType === "order.succeeded") {
      updateSet.fulfillmentStatus = "completed";
      updateSet.fulfilledAt = new Date();
      updateSet.adminNotes = "Delivered confirmed via WebBuilder signed webhook";
    } else if (eventType === "order.failed") {
      updateSet.fulfillmentStatus = "failed";
      updateSet.errorLog = failureReason || "WebBuilder webhook marked order failed";
      updateSet.adminNotes = "WebBuilder order failed. Reserved funds released.";
    } else if (eventType === "order.manual_review") {
      // Keep customer order pending/processing, stop automatic retries, contact support
      updateSet.fulfillmentStatus = "processing";
      updateSet.adminNotes = "Flagged by WebBuilder for manual review. Awaiting support reconciliation.";
    } else {
      console.log(`[WebBuilder Webhook] Received unhandled event type: ${eventType}`);
    }

    // Durable database update
    await Order.findOneAndUpdate({
      _id: order._id,
      paymentStatus: { $in: ["PAID", "paid"] },
      fulfillmentStatus: { $in: ["processing", "PROCESSING", "pending", "NOT_STARTED"] },
      webhookEvents: { $ne: effectiveEventId },
    }, updateQuery);

    if (eventType === "order.failed" || eventType === "order.manual_review") {
      const reason = failureReason || (eventType === "order.manual_review" ? "Order flagged for manual review" : "WebBuilder order failed");
      await sendTelegramManualFulfillmentAlert({
        orderNumber: order.orderNumber,
        playerId: order.playerId,
        serverId: order.serverId,
        playerName: order.playerName,
        gameName: order.gameName,
        packageName: order.packageName,
        amount: order.amount,
        currency: order.currency,
        transactionId: order.transactionId,
        reason: cleanFulfillmentErrorReason(reason),
      }).catch(() => {});
    }

    console.log(
      `[WebBuilder Webhook] Durably recorded event ${effectiveEventId} (${eventType}) for order ${order.orderNumber}`
    );

    // Return 200 only after durable database commit
    return NextResponse.json({
      success: true,
      message: `Webhook event ${effectiveEventId} processed successfully`,
      orderNumber: order.orderNumber,
    });
  } catch (error) {
    console.error("[WebBuilder Webhook Error]:", error);
    return NextResponse.json({ success: false, error: "Internal webhook processing error" }, { status: 500 });
  }
}
