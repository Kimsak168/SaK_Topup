import "server-only";
import mongoose from "mongoose";
import type { Collection, Document, Filter } from "mongodb";
import { checkVngZz2Transaction } from "@/lib/services/vngzzPayWayService";
import { getLarastockOrder, purchaseLarastock } from "@/lib/larastock";
import { escapeTelegramHtml } from "@/lib/notifications/telegramFormat";

interface TelegramVoucherOrder extends Document {
  orderId?: string;
  chatId: number | string;
  telegramOrderRef?: string;
  transactionId?: string;
  paymentStatus?: string;
  productId?: string;
  buyerInfo?: string;
  price?: number;
  codes?: string[];
  productName?: string;
  status: string;
  delivered?: boolean;
  createdAt?: Date;
  pollLockToken?: string;
  pollLockUntil?: Date;
}

const TELEGRAM_API_BASE_URL = (process.env.TELEGRAM_API_BASE_URL?.trim() || "https://api.telegram.org")
  .replace(/\/+$/, "");

export interface LaraStockDeliverySummary {
  checked: number;
  delivered: number;
  failed: number;
  skipped: number;
}

async function notifyVoucherAdmin(text: string): Promise<void> {
  const token = (process.env.TELEGRAM_CUSTOMER_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!token || !chatId) return;
  await sendTelegramMessage(chatId, text);
}

async function sendTelegramMessage(chatId: number | string, text: string): Promise<boolean> {
  const token = (
    process.env.TELEGRAM_CUSTOMER_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || ""
  ).trim();
  if (!token) return false;

  try {
    const response = await fetch(`${TELEGRAM_API_BASE_URL}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    const result = await response.json().catch(() => null) as { ok?: boolean } | null;
    return response.ok && result?.ok === true;
  } catch {
    return false;
  }
}

/** Poll accepted LaraStock orders and deliver their codes once the provider completes them. */
export async function pollLarastockDeliveries(limit = 10): Promise<LaraStockDeliverySummary> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");

  const collection = db.collection("larastock_orders") as Collection<TelegramVoucherOrder>;
  const now = new Date();
  const eligible: Filter<TelegramVoucherOrder> = {
    delivered: { $ne: true },
    status: { $in: ["pending_manual", "pending_delivery", "pending_supplier"] },
    $and: [
      { $or: [
        { orderId: { $type: "string" as const, $ne: "" } },
        { status: "pending_delivery", codes: { $type: "array", $ne: [] } },
      ] },
      { $or: [
        { pollLockUntil: { $exists: false } },
        { pollLockUntil: { $lt: now } },
      ] },
    ],
  };
  const candidates = await collection.find(eligible)
    .sort({ lastPolledAt: 1, createdAt: 1 })
    .limit(Math.max(1, Math.min(limit, 20)))
    .toArray();
  const summary: LaraStockDeliverySummary = { checked: 0, delivered: 0, failed: 0, skipped: 0 };

  // Collect payment first. Supplier purchases must never run before the gateway
  // confirms the exact amount and transaction reference.
  const paymentOrders = await collection.find({
    status: "pending_payment",
    paymentStatus: "PENDING",
    transactionId: { $type: "string", $ne: "" },
    $or: [{ pollLockUntil: { $exists: false } }, { pollLockUntil: { $lt: now } }],
  }).sort({ lastPolledAt: 1, createdAt: 1 }).limit(1).toArray();

  for (const candidate of paymentOrders) {
    const lockToken = crypto.randomUUID();
    const claimed = await collection.updateOne(
      { _id: candidate._id, status: "pending_payment", paymentStatus: "PENDING", $or: [{ pollLockUntil: { $exists: false } }, { pollLockUntil: { $lt: new Date() } }] },
      { $set: { pollLockToken: lockToken, pollLockUntil: new Date(Date.now() + 60000) } }
    );
    if (!claimed.modifiedCount) {
      summary.skipped++;
      continue;
    }

    try {
      if (!candidate.transactionId || !candidate.productId || !candidate.price || !candidate.telegramOrderRef) continue;
      const payment = await checkVngZz2Transaction(candidate.transactionId, { timeoutMs: 8000 });
      summary.checked++;
      if (!payment.success || payment.transactionId !== candidate.transactionId) continue;

      if (payment.state === "EXPIRED" || payment.state === "FAILED") {
        const terminal = payment.state === "EXPIRED" ? "payment_expired" : "payment_failed";
        const sent = await sendTelegramMessage(
          candidate.chatId,
          `❌ <b>ការបង់ប្រាក់សម្រាប់ Order ${escapeTelegramHtml(candidate.telegramOrderRef)} មិនបានសម្រេចទេ។</b> សូមចាប់ផ្តើមការទិញថ្មី។`
        );
        if (sent) {
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, status: "pending_payment" },
            { $set: { status: terminal, paymentStatus: payment.state, delivered: true, deliveredAt: new Date() }, $unset: { pollLockToken: "", pollLockUntil: "" } }
          );
          summary.failed++;
        }
        continue;
      }
      if (payment.state !== "PAID") continue;

      const amountMatches = typeof payment.amount === "number" && Math.round(payment.amount * 100) === Math.round(candidate.price * 100);
      const currencyMatches = String(payment.currency || "").toUpperCase() === "USD";
      if (!amountMatches || !currencyMatches) {
        await collection.updateOne(
          { _id: candidate._id, pollLockToken: lockToken, status: "pending_payment" },
          { $set: { status: "payment_review", paymentStatus: "REVIEW", paymentReviewReason: "Provider payment amount/currency mismatch" }, $unset: { pollLockToken: "", pollLockUntil: "" } }
        );
        await sendTelegramMessage(candidate.chatId, "⚠️ បានទទួលការបង់ប្រាក់ ប៉ុន្តែត្រូវការ Admin ពិនិត្យ។ សូមទាក់ទង Support ជាមួយលេខ Order របស់អ្នក។");
        await notifyVoucherAdmin(`⚠️ <b>Voucher payment review</b>\nOrder: ${escapeTelegramHtml(candidate.telegramOrderRef)}\nTransaction amount/currency did not match the order.`);
        summary.failed++;
        continue;
      }

      const settled = await collection.updateOne(
        { _id: candidate._id, pollLockToken: lockToken, status: "pending_payment", paymentStatus: "PENDING" },
        { $set: { status: "purchase_processing", paymentStatus: "PAID", paidAt: new Date(), paymentVerification: payment } }
      );
      if (!settled.modifiedCount) continue;

      try {
        const purchase = await purchaseLarastock(candidate.productId, 1, candidate.buyerInfo || String(candidate.chatId));
        if (purchase.status === "completed" && purchase.codes?.length) {
          const codeLines = purchase.codes.filter((code) => code.trim()).map((code) => `<code>${escapeTelegramHtml(code)}</code>`).join("\n");
          const text = [`✅ <b>បានទទួលការបង់ប្រាក់ និងការកម្ម៉ង់របស់អ្នករួចរាល់!</b>`, candidate.productName ? escapeTelegramHtml(candidate.productName) : "Voucher", codeLines].join("\n");
          const delivered = Boolean(codeLines) && await sendTelegramMessage(candidate.chatId, text);
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, status: "purchase_processing" },
            { $set: { status: delivered ? "completed" : "pending_delivery", codes: purchase.codes, delivered, ...(delivered ? { deliveredAt: new Date() } : {}), supplierPurchaseCompletedAt: new Date() } }
          );
          if (delivered) summary.delivered++;
        } else if (purchase.status === "pending_manual" && purchase.order_id) {
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, status: "purchase_processing" },
            { $set: { status: "pending_manual", orderId: purchase.order_id, supplierOrderCreatedAt: new Date() } }
          );
          await sendTelegramMessage(candidate.chatId, `✅ <b>បានបញ្ជាក់ការបង់ប្រាក់រួចរាល់។</b> LaraStock កំពុងដំណើរការ Order <code>${escapeTelegramHtml(candidate.telegramOrderRef)}</code>។ Bot នឹងផ្ញើកូដពេលរួចរាល់។`);
        } else {
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, status: "purchase_processing" },
            { $set: { status: "purchase_review", purchaseError: "LaraStock returned an incomplete purchase result" } }
          );
          await sendTelegramMessage(candidate.chatId, "⚠️ បានទទួលការបង់ប្រាក់ហើយ។ Admin កំពុងពិនិត្យការដឹកជញ្ជូនរបស់អ្នក។");
          await notifyVoucherAdmin(`⚠️ <b>Paid voucher needs review</b>\nOrder: ${escapeTelegramHtml(candidate.telegramOrderRef)}\nLaraStock did not return a completed order or supplier order ID.`);
          summary.failed++;
        }
      } catch (purchaseError) {
        const errorName = purchaseError instanceof Error ? purchaseError.name : "UnknownError";
        await collection.updateOne(
          { _id: candidate._id, pollLockToken: lockToken, status: "purchase_processing" },
          { $set: { status: "purchase_review", purchaseError: errorName } }
        );
        await sendTelegramMessage(candidate.chatId, "⚠️ បានទទួលការបង់ប្រាក់រួចហើយ។ សូមទាក់ទង Support ដើម្បីបញ្ចប់ការដឹកជញ្ជូន។");
        await notifyVoucherAdmin(`⚠️ <b>Paid voucher purchase needs admin review</b>\nOrder: ${escapeTelegramHtml(candidate.telegramOrderRef)}\nLaraStock purchase returned an error. Check provider balance and order state before retrying.`);
        summary.failed++;
      }
    } catch (error) {
      console.error("[LaraStock payment worker] Payment check failed:", error instanceof Error ? error.name : "UnknownError");
    } finally {
      await collection.updateOne(
        { _id: candidate._id, pollLockToken: lockToken },
        { $unset: { pollLockToken: "", pollLockUntil: "" }, $set: { lastPolledAt: new Date() } }
      ).catch(() => {});
    }
  }

  for (const candidate of candidates) {
    const lockToken = crypto.randomUUID();
    const claimed = await collection.updateOne(
      { _id: candidate._id, ...eligible },
      { $set: { pollLockToken: lockToken, pollLockUntil: new Date(Date.now() + 30000) } }
    );
    if (!claimed.modifiedCount) {
      summary.skipped++;
      continue;
    }

    try {
      if (candidate.status === "pending_delivery" && candidate.codes?.length) {
        const codeLines = candidate.codes.filter((code) => code.trim()).map((code) => `<code>${escapeTelegramHtml(code)}</code>`).join("\n");
        const sent = Boolean(codeLines) && await sendTelegramMessage(
          candidate.chatId,
          [`✅ <b>ការកម្ម៉ង់របស់អ្នករួចរាល់ហើយ!</b>`, candidate.productName ? escapeTelegramHtml(candidate.productName) : "Voucher", codeLines].join("\n")
        );
        if (sent) {
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, delivered: { $ne: true } },
            { $set: { status: "completed", delivered: true, deliveredAt: new Date() }, $unset: { pollLockToken: "", pollLockUntil: "" } }
          );
          summary.delivered++;
        }
        continue;
      }
      if (!candidate.orderId) continue;
      const order = await getLarastockOrder(candidate.orderId);
      summary.checked++;
      if (!order) continue;

      const status = order.status.trim().toLowerCase();
      if (status === "completed" && order.codes?.length) {
        const codeLines = order.codes
          .filter((code) => code.trim())
          .map((code) => `<code>${escapeTelegramHtml(code)}</code>`)
          .join("\n");
        if (!codeLines) continue;

        const text = [
          "✅ <b>ការកម្ម៉ង់របស់អ្នករួចរាល់ហើយ!</b>",
          candidate.productName ? escapeTelegramHtml(candidate.productName) : "Voucher",
          codeLines,
        ].join("\n");
        if (await sendTelegramMessage(candidate.chatId, text)) {
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, delivered: { $ne: true } },
            {
              $set: {
                status: "completed",
                codes: order.codes,
                delivered: true,
                deliveredAt: new Date(),
                updatedAt: new Date(),
              },
              $unset: { pollLockToken: "", pollLockUntil: "" },
            }
          );
          summary.delivered++;
          continue;
        }
      } else if (["failed", "cancelled", "expired"].includes(status)) {
        const sent = await sendTelegramMessage(
          candidate.chatId,
          "❌ <b>Order មិនអាចបញ្ចប់បានទេ។</b> សូមទាក់ទង Support ហើយផ្ដល់លេខ Order របស់អ្នក។"
        );
        if (sent) {
          await collection.updateOne(
            { _id: candidate._id, pollLockToken: lockToken, delivered: { $ne: true } },
            {
              $set: { status, delivered: true, deliveredAt: new Date(), updatedAt: new Date() },
              $unset: { pollLockToken: "", pollLockUntil: "" },
            }
          );
          summary.failed++;
          continue;
        }
      }
    } catch (error) {
      console.error("[LaraStock delivery worker] Order check failed:", error instanceof Error ? error.name : "UnknownError");
    } finally {
      await collection.updateOne(
        { _id: candidate._id, pollLockToken: lockToken },
        { $unset: { pollLockToken: "", pollLockUntil: "" }, $set: { lastPolledAt: new Date() } }
      ).catch(() => {});
    }
  }

  return summary;
}
