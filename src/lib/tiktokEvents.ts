import "server-only";
import { Order, type IOrder } from "@/models/Order";

const TIKTOK_EVENTS_URL = "https://business-api.tiktok.com/open_api/v1.3/event/track/";
const SITE_ORIGIN = "https://www.rieltopup.store";

type TikTokEventName = "ViewContent" | "Search" | "InitiateCheckout" | "Purchase";
type TikTokProperties = {
  order_id?: string;
  num_items?: number;
  search_string?: string;
  currency?: string;
  value?: number;
  content_type?: "product" | "product_group";
  contents?: Array<{
    content_id: string;
    content_name: string;
    price?: number;
    quantity?: number;
  }>;
};

function getTikTokConfig() {
  const pixelId = process.env.TIKTOK_PIXEL_ID || "DCOJKN3C77U8UQDTCOV0";
  const accessToken = process.env.TIKTOK_ACCESS_TOKEN;
  return accessToken ? { pixelId, accessToken } : null;
}

async function sendTikTokEvent(input: {
  event: TikTokEventName;
  eventId: string;
  pageUrl: string;
  properties: TikTokProperties;
}) {
  const config = getTikTokConfig();
  if (!config) throw new Error("TikTok Events API is not configured");

  const response = await fetch(TIKTOK_EVENTS_URL, {
    method: "POST",
    headers: {
      "Access-Token": config.accessToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      event_source: "web",
      event_source_id: config.pixelId,
      data: [{
        event: input.event,
        event_time: Math.floor(Date.now() / 1000),
        event_id: input.eventId,
        page: { url: input.pageUrl },
        properties: input.properties,
      }],
    }),
    signal: AbortSignal.timeout(5000),
    cache: "no-store",
  });

  const result = await response.json().catch(() => null) as { code?: number } | null;
  if (!response.ok || result?.code !== 0) {
    throw new Error(`TikTok Events API rejected ${input.event} (HTTP ${response.status}, code ${result?.code ?? "unknown"})`);
  }
  return true;
}

export async function relayTikTokBrowserEvent(input: {
  event: "ViewContent" | "Search" | "InitiateCheckout";
  eventId: string;
  pagePath: string;
  contentId?: string;
  contentName?: string;
  contentType?: "product" | "product_group";
  searchString?: string;
  value?: number;
  currency?: string;
  quantity?: number;
}) {
  const properties: TikTokProperties = {
    ...(input.searchString ? { search_string: input.searchString } : {}),
    ...(input.contentId && input.contentName && input.contentType ? {
      content_type: input.contentType,
      contents: [{
        content_id: input.contentId,
        content_name: input.contentName,
        ...(input.value !== undefined ? { price: input.value, quantity: input.quantity || 1 } : {}),
      }],
    } : {}),
    ...(input.value !== undefined ? { value: input.value } : {}),
    ...(input.currency ? { currency: input.currency } : {}),
  };

  return sendTikTokEvent({
    event: input.event,
    eventId: input.eventId,
    pageUrl: `${SITE_ORIGIN}${input.pagePath}`,
    properties,
  });
}

export async function sendVerifiedTikTokPurchase(order: IOrder) {
  if (String(order.paymentStatus).toUpperCase() !== "PAID") return;
  const now = new Date();
  const lockUntil = new Date(now.getTime() + 30_000);
  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: { $in: ["PAID", "paid"] },
      tiktokPurchaseSentAt: { $exists: false },
      $or: [
        { tiktokPurchaseLockedUntil: { $exists: false } },
        { tiktokPurchaseLockedUntil: { $lt: now } },
      ],
    },
    { $set: { tiktokPurchaseLockedUntil: lockUntil } },
    { returnDocument: "after" },
  );
  if (!claimed) return;

  try {
    const contentId = String(order.packageId || order.supplierProductCode || order.orderNumber);
    await sendTikTokEvent({
      event: "Purchase",
      eventId: order.orderNumber,
      pageUrl: `${SITE_ORIGIN}/payment/success?orderNumber=${encodeURIComponent(order.orderNumber)}`,
      properties: {
        content_type: "product",
        currency: String(order.currency || "USD").toUpperCase(),
        value: order.amount,
        order_id: order.orderNumber,
        num_items: 1,
        contents: [{
          content_id: contentId,
          content_name: order.packageName,
          price: order.amount,
          quantity: 1,
        }],
      },
    });
    await Order.updateOne(
      { _id: order._id, tiktokPurchaseLockedUntil: lockUntil },
      { $set: { tiktokPurchaseSentAt: new Date() }, $unset: { tiktokPurchaseLockedUntil: 1 } },
    );
  } catch (error) {
    await Order.updateOne(
      { _id: order._id, tiktokPurchaseLockedUntil: lockUntil },
      { $unset: { tiktokPurchaseLockedUntil: 1 } },
    ).catch(() => {});
    console.error(`[TikTok Events] Purchase delivery failed for order ${order.orderNumber}:`, error instanceof Error ? error.message : "unknown error");
  }
}
