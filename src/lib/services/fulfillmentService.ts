import { robuxSendSlugs } from "@/lib/robuxSend";
import "server-only";
import { connectDB } from "@/lib/mongodb";
import { Order, IOrder } from "@/models/Order";
import {
  createWebBuilderOrder,
  pollWebBuilderOrderUntilFinal,
  getWebBuilderOrder,
  generateWebBuilderIdempotencyKey,
  computeOrderRequestHash,
} from "@/lib/suppliers/webbuilder";
import { placeG2BulkOrder, checkG2BulkOrderStatus } from "@/lib/suppliers/g2bulk";
import { createVngzzOrder, checkVngzzOrder, createVngzzSmmOrder, checkVngzzSmmOrder, VngzzGameError } from "@/lib/suppliers/vngzz2";
import { sendTelegramManualFulfillmentAlert } from "@/lib/services/telegramNotificationService";
import { cleanFulfillmentErrorReason } from "@/lib/notifications/telegramFormat";
import { dispatchOrderNotifications } from "@/lib/services/telegramOutboxService";

async function notifyManualFulfillmentNeeded(order: IOrder, rawReason: string): Promise<void> {
  try {
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, manualAlertSentAt: { $exists: false } },
      { $set: { manualAlertSentAt: new Date() } }
    );
    if (!claimed) return;

    const res = await sendTelegramManualFulfillmentAlert({
      orderNumber: order.orderNumber,
      playerId: order.playerId,
      serverId: order.serverId,
      playerName: order.playerName,
      gameName: order.gameName,
      packageName: order.packageName,
      amount: order.amount,
      currency: order.currency,
      transactionId: order.transactionId,
      reason: cleanFulfillmentErrorReason(rawReason),
    }).catch((err) => {
      console.error(`[ManualFulfillmentAlert] Error sending Telegram alert for ${order.orderNumber}:`, err);
      return { ok: false as const };
    });

    if (!res?.ok) {
      await Order.updateOne({ _id: order._id }, { $unset: { manualAlertSentAt: "" } }).catch(() => {});
    }
  } catch (err) {
    console.error(`[ManualFulfillmentAlert] Error claiming manual alert for ${order.orderNumber}:`, err);
  }
}

export interface FulfillmentResult {
  success: boolean;
  orderNumber: string;
  fulfillmentStatus: string;
  message: string;
  supplierOrderId?: string;
}

/**
 * Automatically fulfill an order with the appropriate supplier (WebBuilder, G2Bulk, or VngZz2).
 * Implements atomic fulfillment claiming to guarantee that duplicate purchases cannot be submitted.
 */
export async function triggerAutomaticFulfillment(
  orderNumber: string
): Promise<FulfillmentResult> {
  await connectDB();

  // ATOMIC CLAIM: Ensure order is PAID and fulfillment is NOT_STARTED / pending.
  // Transition directly to 'processing' atomically.
  const order = (await Order.findOneAndUpdate(
    {
      orderNumber,
      paymentStatus: { $in: ["PAID", "paid"] },
      // Never pick up pre-rollout Robux Send orders in a webhook or sweep.
      $nor: [{
        supplier: "vngzz2",
        robuxAutoDelivery: { $ne: true },
        $or: [{ gameSlug: { $in: robuxSendSlugs } }, { supplierProductCode: /^roblox_send_/ }],
      }],
      fulfillmentStatus: { $in: ["NOT_STARTED", "pending"] },
    },
    {
      $set: {
        fulfillmentStatus: "processing",
        updatedAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  )) as IOrder | null;

  if (!order) {
    // Check if the order is already in progress or already completed
    const existing = await Order.findOne({ orderNumber }).lean();
    if (!existing) {
      return {
        success: false,
        orderNumber,
        fulfillmentStatus: "NOT_STARTED",
        message: "Order not found in database",
      };
    }

    const payStatus = String(existing.paymentStatus).toUpperCase();
    if (payStatus !== "PAID") {
      return {
        success: false,
        orderNumber,
        fulfillmentStatus: existing.fulfillmentStatus,
        message: `Order payment status is ${existing.paymentStatus}, top-up cannot be fulfilled before payment verification.`,
      };
    }

    return {
      success: true,
      orderNumber,
      fulfillmentStatus: existing.fulfillmentStatus,
      message: `Order is already being processed or completed (Status: ${existing.fulfillmentStatus}). Duplicate fulfillment prevented.`,
      supplierOrderId: existing.supplierOrderId,
    };
  }

  try {
    if (order.serviceType === "smm") {
      await Order.findByIdAndUpdate(order._id, { $set: { supplierOrderId: order.orderNumber } });

      if (order.packageId === "smm-khmer") {
        await Order.findByIdAndUpdate(order._id, {
          $set: {
            fulfillmentStatus: "failed",
            lastSupplierStatus: "DISCONTINUED",
            errorLog: "TikTok Khmer catalog has been removed.",
            updatedAt: new Date(),
          },
        });
        return {
          success: false,
          orderNumber: order.orderNumber,
          fulfillmentStatus: "failed",
          message: "TikTok Khmer catalog has been removed.",
        };
      }

      const smmRes = await createVngzzSmmOrder({
        serviceId: order.supplierProductCode,
        link: order.targetLink || order.playerId,
        quantity: order.quantity || 100,
        reference: order.orderNumber,
      });

      const isCompleted = smmRes.status === "completed";
      const isFailed = smmRes.status === "failed";
      const newStatus = isCompleted ? "completed" : isFailed ? "failed" : "processing";

      await Order.findByIdAndUpdate(order._id, {
        $set: {
          supplierOrderId: smmRes.orderId || order.orderNumber,
          fulfillmentStatus: newStatus,
          lastSupplierStatus: smmRes.supplierStatus,
          fulfilledAt: isCompleted ? new Date() : undefined,
          errorLog: isFailed ? smmRes.message : undefined,
          updatedAt: new Date(),
        },
      });

      if (isFailed) {
        await notifyManualFulfillmentNeeded(order, smmRes.message || "SMM fulfillment failed");
      }

      return {
        success: !isFailed,
        orderNumber: order.orderNumber,
        fulfillmentStatus: newStatus,
        supplierOrderId: smmRes.orderId || order.orderNumber,
        message: smmRes.message,
      };
    }

    if (order.serviceType === "digital" || order.supplier === "pe_supply") {
      await Order.findByIdAndUpdate(order._id, {
        $set: {
          fulfillmentStatus: "failed",
          lastSupplierStatus: "DISCONTINUED",
          errorLog: "Digital product catalog has been removed.",
          updatedAt: new Date(),
        },
      });
      return {
        success: false,
        orderNumber: order.orderNumber,
        fulfillmentStatus: "failed",
        message: "Digital product catalog has been removed.",
      };
    }

    if (order.supplier === "vngzz2") {
      // Robux Send: manual delivery by admin in Roblox, notify Telegram
      if (order.gameSlug === "roblox" || order.supplierProductCode.startsWith("roblox-send-")) {
        await Order.findByIdAndUpdate(order._id, {
          $set: {
            fulfillmentStatus: "processing",
            lastSupplierStatus: "PENDING_TELEGRAM_SEND",
            adminNotes: `Robux Send order for ${order.playerId}. Send ${order.packageName} via Roblox manually.`,
            updatedAt: new Date(),
          },
        });
        await notifyManualFulfillmentNeeded(order, `Robux Send requested. Username: ${order.playerId} | Package: ${order.packageName}`);
        return {
          success: true,
          orderNumber,
          fulfillmentStatus: "processing",
          message: "Robux Send order placed. Details sent to admin via Telegram for fulfillment.",
        };
      }

      // Free Fire Likes: manual delivery
      if (order.gameSlug === "free-fire-likes" || order.supplierProductCode.startsWith("ff-likes-")) {
        await Order.findByIdAndUpdate(order._id, {
          $set: {
            fulfillmentStatus: "processing",
            lastSupplierStatus: "PENDING_DELIVERY",
            adminNotes: `Free Fire Likes order for UID: ${order.playerId} (${order.packageName}).`,
            updatedAt: new Date(),
          },
        });
        await notifyManualFulfillmentNeeded(order, `Free Fire Likes requested. UID: ${order.playerId} | Package: ${order.packageName}`);
        return {
          success: true,
          orderNumber,
          fulfillmentStatus: "processing",
          message: "Free Fire Likes order recorded for delivery.",
        };
      }

      // Robux Send, Robux Code, and MLBB: call VngZz2 automated API (/create_order)
      // Persist the stable reference before submitting. A timeout is reconciled
      // through check_order; it must never trigger a second purchase.
      await Order.findByIdAndUpdate(order._id, { $set: { supplierOrderId: order.orderNumber } });
      const vngzzGameCode = order.gameSlug === "robux-code" ? "Roblox_GiftsCards" : undefined;
      const result = await createVngzzOrder({ productCode: order.supplierProductCode, playerId: order.playerId || "GUEST", serverId: order.robuxAutoDelivery ? undefined : order.serverId, reference: order.orderNumber, gameCode: vngzzGameCode });
      await Order.findByIdAndUpdate(order._id, { $set: {
        supplierOrderId: result.id,
        // A create_order response confirms acceptance only. Confirm delivery
        // through check_order before emitting an ORDER SUCCESS notification.
        fulfillmentStatus: "processing",
        lastSupplierStatus: result.supplierStatus,
        supplierNextPollAt: new Date(Date.now() + 2_000),
        updatedAt: new Date(),
      } });
      await dispatchOrderNotifications(order.orderNumber).catch(() => {});
      return { success: true, orderNumber, fulfillmentStatus: "processing", supplierOrderId: result.id, message: result.message };
    }

    // G2Bulk Fulfillment (Roblox product purchase & SMM protocol)
    if (order.supplier === "g2bulk") {
      const g2Res = await placeG2BulkOrder({
        catalogueId: order.supplierProductCode,
        userId: order.playerId,
        serverId: order.serverId,
        refOrder: order.orderNumber,
        gameSlug: order.gameSlug,
      });

      const isCompleted = g2Res.status === "completed";
      const isFailed = g2Res.status === "failed";
      const newStatus = isCompleted ? "completed" : isFailed ? "failed" : "processing";

      const deliveryNote = g2Res.deliveryItems && g2Res.deliveryItems.length > 0
        ? ` | Codes: ${g2Res.deliveryItems.join(", ")}`
        : "";

      await Order.findByIdAndUpdate(order._id, {
        $set: {
          supplierOrderId: g2Res.supplierOrderId,
          fulfillmentStatus: newStatus,
          lastSupplierStatus: g2Res.status,
          fulfilledAt: isCompleted ? new Date() : undefined,
          errorLog: isFailed ? g2Res.message : undefined,
          adminNotes: `G2Bulk order ${g2Res.status}: ${g2Res.message || ""}${deliveryNote}`,
          updatedAt: new Date(),
        },
      });

      if (isCompleted) {
        await dispatchOrderNotifications(orderNumber).catch(() => {});
      } else if (isFailed) {
        await notifyManualFulfillmentNeeded(order, g2Res.message || "G2Bulk fulfillment failed");
      }

      return {
        success: isCompleted || g2Res.status === "processing",
        orderNumber: order.orderNumber,
        fulfillmentStatus: newStatus,
        supplierOrderId: g2Res.supplierOrderId,
        message: (g2Res.message || `G2Bulk order status: ${g2Res.status}`) + deliveryNote,
      };
    }

    if (order.supplier !== "webbuilder") throw new Error("Unsupported fulfillment supplier.");
    // 3. WebBuilder Fulfillment (Primary / Official Reseller API)
    const idempotencyKey = order.idempotencyKey || generateWebBuilderIdempotencyKey(order.orderNumber);
    const requestHash = computeOrderRequestHash({
      product_id: order.supplierProductCode,
      player_id: order.playerId,
      zone_id: order.serverId,
      reference: order.orderNumber,
    });

    // Submit order using exactly-once rules
    const wbOrder = await createWebBuilderOrder({
      localOrderId: order.orderNumber,
      productId: order.supplierProductCode,
      playerId: order.playerId,
      zoneId: order.serverId,
      reference: order.orderNumber,
    });

    // Persist tracking IDs immediately
    await Order.findByIdAndUpdate(order._id, {
      $set: {
        supplier: "webbuilder",
        supplierOrderId: wbOrder.id,
        idempotencyKey,
        requestHash,
        lastSupplierStatus: wbOrder.status,
        priceSnapshotCents: wbOrder.price_cents ?? order.priceSnapshotCents,
        updatedAt: new Date(),
      },
    });

    // Poll until final status if intermediate
    let finalOrder = wbOrder;
    if (wbOrder.status !== "succeeded" && wbOrder.status !== "failed" && wbOrder.status !== "manual_review") {
      finalOrder = await pollWebBuilderOrderUntilFinal(wbOrder.id);
    }

    if (finalOrder.status === "succeeded") {
      await Order.findByIdAndUpdate(order._id, {
        $set: {
          fulfillmentStatus: "completed",
          fulfilledAt: new Date(),
          lastSupplierStatus: "succeeded",
          adminNotes: "Delivered instantly via WebBuilder official Reseller API",
        },
      });
      await dispatchOrderNotifications(order.orderNumber).catch(() => {});
      return {
        success: true,
        orderNumber: order.orderNumber,
        fulfillmentStatus: "completed",
        supplierOrderId: finalOrder.id,
        message: `${order.gameName || "Game"} delivered successfully via WebBuilder`,
      };
    } else if (finalOrder.status === "failed") {
      const reason = finalOrder.failure_reason || "WebBuilder order failed";
      await Order.findByIdAndUpdate(order._id, {
        $set: {
          fulfillmentStatus: "failed",
          lastSupplierStatus: "failed",
          errorLog: reason,
          adminNotes: "WebBuilder marked failed. Reserved funds released.",
        },
      });
      await notifyManualFulfillmentNeeded(order, reason);
      return {
        success: false,
        orderNumber: order.orderNumber,
        fulfillmentStatus: "failed",
        supplierOrderId: finalOrder.id,
        message: reason,
      };
    } else if (finalOrder.status === "manual_review") {
      const reason = "Order flagged by WebBuilder for manual review";
      // Uncertain: stop automatic retries, keep customer order pending, contact support
      await Order.findByIdAndUpdate(order._id, {
        $set: {
          fulfillmentStatus: "processing",
          lastSupplierStatus: "manual_review",
          adminNotes: "Flagged by WebBuilder for manual review. Automatic retries stopped. Awaiting administrator reconciliation.",
        },
      });
      await notifyManualFulfillmentNeeded(order, reason);
      return {
        success: true,
        orderNumber: order.orderNumber,
        fulfillmentStatus: "processing",
        supplierOrderId: finalOrder.id,
        message: "Order placed and flagged for manual review with WebBuilder.",
      };
    } else {
      // Intermediate status (queued, submitting, pending)
      await Order.findByIdAndUpdate(order._id, {
        $set: {
          fulfillmentStatus: "processing",
          lastSupplierStatus: finalOrder.status,
          adminNotes: `WebBuilder queued order (Status: ${finalOrder.status}). Polling or webhook fallback active.`,
        },
      });
      return {
        success: true,
        orderNumber: order.orderNumber,
        fulfillmentStatus: "processing",
        supplierOrderId: finalOrder.id,
        message: `Fulfillment queued with WebBuilder (${finalOrder.status})`,
      };
    }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : "Unknown fulfillment error";
    const insufficientVngzzBalance = order.supplier === "vngzz2" && error instanceof VngzzGameError &&
      (error.code === "INSUFFICIENT_BALANCE" || /insufficient balance/i.test(error.message));
    console.error(`Fulfillment error on ${order.orderNumber}:`, error);

    // Keep paid orders pending. Mark a definitive balance rejection so the
    // worker can retry the same reference after the supplier wallet is funded.
    await Order.findByIdAndUpdate(order._id, {
      $set: {
        errorLog: `Fulfillment exception: ${errorMsg}`,
        ...(insufficientVngzzBalance
          ? {
              lastSupplierStatus: "INSUFFICIENT_BALANCE",
              adminNotes: "VNGZZ2 rejected the purchase because the reseller balance is low. The same order reference will be retried after the supplier wallet is funded.",
            }
          : { adminNotes: "Execution failed or timed out. Awaiting manual check before retrying." }),
      },
    });

    await notifyManualFulfillmentNeeded(order, errorMsg);

    return {
      success: false,
      orderNumber: order.orderNumber,
      fulfillmentStatus: "processing",
      message: `Fulfillment encountered an error: ${errorMsg}`,
    };
  }
}

/**
 * Reconcile in-flight supplier orders; only a definitive balance rejection is resubmitted.
 */
export async function reconcileSupplierFulfillment(
  orderNumber: string
): Promise<FulfillmentResult> {
  await connectDB();
  const order = await Order.findOne({ orderNumber });
  if (!order) {
    return {
      success: false,
      orderNumber,
      fulfillmentStatus: "NOT_STARTED",
      message: "Order not found",
    };
  }

  if (String(order.paymentStatus).toUpperCase() !== "PAID" || ["completed", "delivered", "failed"].includes(String(order.fulfillmentStatus).toLowerCase())) {
    return { success: String(order.fulfillmentStatus).toLowerCase() !== "failed", orderNumber, fulfillmentStatus: order.fulfillmentStatus, supplierOrderId: order.supplierOrderId, message: "No in-flight paid delivery to reconcile." };
  }

  if (order.serviceType === "digital" || order.supplier === "pe_supply") {
    return {
      success: false,
      orderNumber,
      fulfillmentStatus: order.fulfillmentStatus,
      supplierOrderId: order.supplierOrderId,
      message: "Digital product catalog has been removed.",
    };
  }

  if (order.serviceType === "smm" && order.packageId === "smm-khmer") {
    return {
      success: false,
      orderNumber,
      fulfillmentStatus: order.fulfillmentStatus,
      supplierOrderId: order.supplierOrderId,
      message: "TikTok Khmer catalog has been removed.",
    };
  }

  if (order.serviceType === "smm") {
    const smmResult = await checkVngzzSmmOrder(order.supplierOrderId || order.orderNumber, order.orderNumber);
    const currentStatus = String(order.fulfillmentStatus).toLowerCase();
    if (!["completed", "delivered"].includes(currentStatus) && smmResult.status !== "unknown") {
      order.fulfillmentStatus = smmResult.status;
      order.lastSupplierStatus = smmResult.supplierStatus;
      if (smmResult.orderId) order.supplierOrderId = smmResult.orderId;
      if (smmResult.status === "completed") order.fulfilledAt = new Date();
      if (smmResult.status === "failed") order.errorLog = smmResult.message;
      await order.save();
      if (smmResult.status === "failed") {
        await notifyManualFulfillmentNeeded(order, smmResult.message || "SMM order failed");
      }
    }
    return {
      success: String(order.fulfillmentStatus).toLowerCase() !== "failed",
      orderNumber,
      fulfillmentStatus: order.fulfillmentStatus,
      supplierOrderId: order.supplierOrderId,
      message: smmResult.message,
    };
  }

  if (order.supplier === "vngzz2") {
    if (String(order.paymentStatus).toUpperCase() !== "PAID") return { success: false, orderNumber, fulfillmentStatus: order.fulfillmentStatus, message: "Payment is not verified." };

    if (!order.robuxAutoDelivery && (robuxSendSlugs.includes(order.gameSlug) || order.supplierProductCode?.startsWith("roblox_send_"))) {
      return { success: false, orderNumber, fulfillmentStatus: order.fulfillmentStatus, message: "Existing Robux Send order requires manual review." };
    }

    // Robux Send and Free Fire Likes are fulfilled manually by admin, never query VngZz2 API
    if (
      order.gameSlug === "roblox" ||
      order.gameSlug === "free-fire-likes" ||
      order.supplierProductCode?.startsWith("roblox-send-") ||
      order.supplierProductCode?.startsWith("ff-likes-")
    ) {
      return {
        success: true,
        orderNumber,
        fulfillmentStatus: order.fulfillmentStatus,
        supplierOrderId: order.supplierOrderId,
        message: "Manual delivery order pending admin fulfillment.",
      };
    }

    // A definitive insufficient-balance rejection means no supplier order was
    // created. Retry creation with the original idempotency reference; polling
    // check_order for a rejected purchase only produces "order not found".
    const retryRejectedPurchase = order.lastSupplierStatus === "INSUFFICIENT_BALANCE" ||
      /insufficient balance/i.test(order.errorLog || "");
    const vngzzGameCode = order.gameSlug === "robux-code" ? "Roblox_GiftsCards" : undefined;
    const result = retryRejectedPurchase
      ? await createVngzzOrder({
          productCode: order.supplierProductCode,
          playerId: order.playerId || "GUEST",
          serverId: order.robuxAutoDelivery ? undefined : order.serverId,
          reference: order.orderNumber,
          gameCode: vngzzGameCode,
        })
      : await checkVngzzOrder(order.orderNumber);
    // Never downgrade a completed delivery after a stale provider response.
    if (!["completed", "COMPLETED", "delivered", "DELIVERED"].includes(order.fulfillmentStatus)) {
      if (retryRejectedPurchase) {
        order.errorLog = "";
        order.adminNotes = `VNGZZ2 retry accepted (${result.supplierStatus}).`;
      }
      order.fulfillmentStatus = result.status;
      order.lastSupplierStatus = result.supplierStatus;
      order.supplierOrderId = result.id;
      if (result.status === "completed") order.fulfilledAt = new Date();
      if (result.status === "failed") order.errorLog = result.message;
      await order.save();
      if (result.status === "completed") {
        await dispatchOrderNotifications(order.orderNumber).catch(() => {});
      } else if (result.status === "failed") {
        await notifyManualFulfillmentNeeded(order, result.message || "VngZz2 order failed");
      }
    }
    return { success: order.fulfillmentStatus !== "failed", orderNumber, fulfillmentStatus: order.fulfillmentStatus, supplierOrderId: order.supplierOrderId, message: result.message };
  }

  if (!order.supplierOrderId) {
    return {
      success: false,
      orderNumber,
      fulfillmentStatus: order.fulfillmentStatus,
      message: "No supplier order ID or reference recorded yet.",
    };
  }

  // G2Bulk Reconciliation
  if (order.supplier === "g2bulk") {
    const g2Status = await checkG2BulkOrderStatus(order.supplierOrderId);
    if (g2Status) {
      if (g2Status.status === "completed") {
        order.fulfillmentStatus = "completed";
        order.fulfilledAt = new Date();
        order.lastSupplierStatus = "completed";
        await order.save();
        await dispatchOrderNotifications(order.orderNumber).catch(() => {});
        return {
          success: true,
          orderNumber,
          fulfillmentStatus: "completed",
          supplierOrderId: order.supplierOrderId,
          message: "G2Bulk order confirmed completed",
        };
      } else if (g2Status.status === "failed") {
        order.fulfillmentStatus = "failed";
        order.lastSupplierStatus = "failed";
        order.errorLog = g2Status.message || "G2Bulk order failed";
        await order.save();
        await notifyManualFulfillmentNeeded(order, g2Status.message || "G2Bulk order failed");
        return {
          success: false,
          orderNumber,
          fulfillmentStatus: "failed",
          supplierOrderId: order.supplierOrderId,
          message: g2Status.message || "G2Bulk order failed",
        };
      }
    }
    return {
      success: true,
      orderNumber,
      fulfillmentStatus: order.fulfillmentStatus,
      message: `G2Bulk order status: ${order.fulfillmentStatus}`,
    };
  }

  // WebBuilder Reconciliation
  if (order.supplier !== "webbuilder") return { success: true, orderNumber, fulfillmentStatus: order.fulfillmentStatus, message: "This supplier requires an admin delivery check." };

  if (!order.supplierOrderId) {
    // If supplierOrderId was not set (e.g. initial attempt failed due to balance or timeout),
    // safely retry order submission using the order's stable idempotency key:
    try {
      const wbOrder = await createWebBuilderOrder({
        localOrderId: order.orderNumber,
        productId: order.supplierProductCode,
        playerId: order.playerId,
        zoneId: order.serverId,
        reference: order.orderNumber,
      });

      order.supplierOrderId = wbOrder.id;
      order.lastSupplierStatus = wbOrder.status;
      if (wbOrder.status === "succeeded") {
        order.fulfillmentStatus = "completed";
        order.fulfilledAt = new Date();
        order.adminNotes = "Delivered via WebBuilder official Reseller API (reconcile retry)";
        await order.save();
        await dispatchOrderNotifications(order.orderNumber).catch(() => {});
        return {
          success: true,
          orderNumber,
          fulfillmentStatus: "completed",
          supplierOrderId: wbOrder.id,
          message: "WebBuilder order confirmed succeeded",
        };
      }
      await order.save();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "WebBuilder submission error";
      order.errorLog = `Fulfillment retry exception: ${msg}`;
      await order.save();
      await notifyManualFulfillmentNeeded(order, msg);
      return {
        success: false,
        orderNumber,
        fulfillmentStatus: "processing",
        message: msg,
      };
    }
  }

  const wbOrder = await getWebBuilderOrder(order.supplierOrderId);
  if (wbOrder) {
    if (wbOrder.status === "succeeded") {
      order.fulfillmentStatus = "completed";
      order.fulfilledAt = new Date();
      order.lastSupplierStatus = "succeeded";
      await order.save();
      await dispatchOrderNotifications(order.orderNumber).catch(() => {});
      return {
        success: true,
        orderNumber,
        fulfillmentStatus: "completed",
        supplierOrderId: order.supplierOrderId,
        message: "WebBuilder order confirmed succeeded",
      };
    } else if (wbOrder.status === "failed") {
      const reason = wbOrder.failure_reason || "WebBuilder order marked failed";
      order.fulfillmentStatus = "failed";
      order.lastSupplierStatus = "failed";
      order.errorLog = reason;
      await order.save();
      await notifyManualFulfillmentNeeded(order, reason);
      return {
        success: false,
        orderNumber,
        fulfillmentStatus: "failed",
        supplierOrderId: order.supplierOrderId,
        message: reason,
      };
    } else if (wbOrder.status === "manual_review") {
      order.lastSupplierStatus = "manual_review";
      order.adminNotes = "WebBuilder order under manual review.";
      await order.save();
      await notifyManualFulfillmentNeeded(order, "WebBuilder order under manual review");
      return {
        success: true,
        orderNumber,
        fulfillmentStatus: order.fulfillmentStatus,
        supplierOrderId: order.supplierOrderId,
        message: "Order is currently under manual review by WebBuilder support.",
      };
    }
  }

  return {
    success: true,
    orderNumber,
    fulfillmentStatus: order.fulfillmentStatus,
    message: `Current status is ${order.fulfillmentStatus}`,
  };
}

/**
 * Actively poll supplier delivery status after payment settles so VngZz2
 * (Robux Send, Roblox Gifts Cards, MLBB) emits ORDER SUCCESS within seconds
 * instead of waiting for the periodic background cron sweep.
 */
export async function watchSupplierFulfillmentUntilFinal(
  orderNumber: string,
  maxWaitMs = 50_000
): Promise<void> {
  const started = Date.now();
  const pollIntervalMs = 3000;
  while (Date.now() - started < maxWaitMs) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    try {
      const res = await reconcileSupplierFulfillment(orderNumber);
      const status = String(res.fulfillmentStatus || "").toLowerCase();
      if (["completed", "delivered", "failed"].includes(status)) {
        await dispatchOrderNotifications(orderNumber).catch(() => {});
        return;
      }
    } catch {
      // Transient supplier inquiry error; retry on next tick
    }
  }

  // If still processing after maxWaitMs (e.g., VngZz2 robux_send taking 55-90s),
  // schedule an immediate poll and chain a fresh serverless worker so ORDER SUCCESS is never delayed.
  try {
    await Order.updateOne(
      { orderNumber, fulfillmentStatus: { $in: ["processing", "PROCESSING", "pending", "NOT_STARTED"] } },
      { $set: { supplierNextPollAt: new Date(Date.now() + 5_000) } }
    );
  } catch {
    // Non-critical update
  }
  const rawAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || "";
  const appUrl = rawAppUrl
    ? rawAppUrl.replace(/\/+$/, "")
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "";
  if (appUrl && process.env.CRON_SECRET) {
    await fetch(`${appUrl}/api/cron/supplier-orders?limit=5`, {
      headers: {
        "user-agent": "vercel-cron/self-trigger",
        Authorization: `Bearer ${process.env.CRON_SECRET}`,
      },
      signal: AbortSignal.timeout(4000),
    }).catch(() => {});
  }
}
