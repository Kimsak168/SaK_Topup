import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { requireAdminAuth } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { dispatchPendingTelegramNotifications } from "@/lib/services/telegramOutboxService";
import {
  maskTelegramChatId,
  testTelegramConnection,
  sendTelegramTestMessage,
} from "@/lib/services/telegramNotificationService";
import type { TelegramNotificationEvent } from "@/lib/notifications/telegramFormat";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;

  const url = new URL(req.url);
  const orderNumber = url.searchParams.get("orderNumber")?.trim();

  await connectDB();

  const isConfigured = Boolean(
    process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()
  );
  const chatIdMasked = maskTelegramChatId(process.env.TELEGRAM_ADMIN_CHAT_ID);
  const topics = {
    pending: process.env.TELEGRAM_TOPIC_PENDING?.trim() || "",
    success: process.env.TELEGRAM_TOPIC_SUCCESS?.trim() || "",
    failed: process.env.TELEGRAM_TOPIC_FAILED?.trim() || "",
  };

  // If querying specific order
  if (orderNumber) {
    if (orderNumber.length > 256) {
      return NextResponse.json({ success: false, error: "Invalid order number" }, { status: 400 });
    }
    const order = await Order.findOne({ orderNumber }).select("orderNumber telegramNotifications").lean();
    return NextResponse.json({
      success: true,
      configured: isConfigured,
      chatIdMasked,
      topics,
      notifications: order?.telegramNotifications || [],
    });
  }

  // Dashboard overview query
  try {
    const recentOrders = await Order.find({ "telegramNotifications.0": { $exists: true } })
      .select("orderNumber telegramNotifications updatedAt")
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();

    let sent = 0;
    let failed = 0;
    let retrying = 0;
    let queued = 0;

    const flattenedHistory: Array<{
      orderNumber: string;
      eventId: string;
      kind: string;
      status: string;
      state: string;
      attemptCount: number;
      createdAt: Date;
      sentAt?: Date;
      telegramMessageId?: string;
      lastError?: string;
    }> = [];

    for (const order of recentOrders) {
      const events = (order.telegramNotifications as TelegramNotificationEvent[]) || [];
      for (const ev of events) {
        if (ev.state === "sent") sent++;
        else if (ev.state === "failed") failed++;
        else if (ev.state === "retrying") retrying++;
        else if (ev.state === "queued") queued++;

        flattenedHistory.push({
          orderNumber: order.orderNumber,
          eventId: ev.eventId,
          kind: ev.kind,
          status: ev.status,
          state: ev.state,
          attemptCount: ev.attemptCount,
          createdAt: ev.createdAt,
          sentAt: ev.sentAt,
          telegramMessageId: ev.telegramMessageId,
          lastError: ev.lastError,
        });
      }
    }

    flattenedHistory.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const history = flattenedHistory.slice(0, 50);

    return NextResponse.json({
      success: true,
      configured: isConfigured,
      chatIdMasked,
      topics,
      stats: {
        sent,
        failed,
        retrying,
        queued,
        total: sent + failed + retrying + queued,
      },
      history,
    });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : "Failed to load notification statistics";
    return NextResponse.json({ success: false, error: errorMsg }, { status: 500 });
  }
}

function hasValidCronBearer(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get("authorization")?.trim();
  if (!secret || !authHeader) return false;
  const received = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${secret}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "").trim().toLowerCase();

  if (!(action === "setup_mini_app" && hasValidCronBearer(req))) {
    const auth = await requireAdminAuth(req);
    if (!auth.authorized) return auth.response;
  }

  if (action === "test_connection") {
    const result = await testTelegramConnection();
    return NextResponse.json({
      success: result.ok,
      ...result,
    }, { status: result.ok ? 200 : 400 });
  }

  if (action === "send_test") {
    const topicThreadId = typeof body.topicThreadId === "number" ? body.topicThreadId : undefined;
    const result = await sendTelegramTestMessage(topicThreadId);
    return NextResponse.json({
      success: result.ok,
      messageId: result.ok ? result.messageId : undefined,
      error: !result.ok ? result.error : undefined,
    }, { status: result.ok ? 200 : 400 });
  }

  if (action === "setup_mini_app") {
    const token = process.env.TELEGRAM_CUSTOMER_BOT_TOKEN?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) {
      return NextResponse.json(
        { success: false, error: "TELEGRAM_CUSTOMER_BOT_TOKEN is not configured. Set a separate bot token for the customer Mini App webhook." },
        { status: 400 }
      );
    }
    if (process.env.NODE_ENV === "production" && !process.env.TELEGRAM_WEBHOOK_SECRET?.trim()) {
      return NextResponse.json(
        { success: false, error: "TELEGRAM_WEBHOOK_SECRET must be configured before setting up the production webhook." },
        { status: 400 }
      );
    }

    const rawAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || "";
    const storeUrl =
      rawAppUrl.startsWith("https://") && !rawAppUrl.includes(".vercel.app")
        ? rawAppUrl.replace(/\/+$/, "")
        : "https://www.rieltopup.store";
    const configuredWebhookUrl = process.env.TELEGRAM_WEBHOOK_URL?.trim();
    if (configuredWebhookUrl && !configuredWebhookUrl.startsWith("https://")) {
      return NextResponse.json(
        { success: false, error: "TELEGRAM_WEBHOOK_URL must use HTTPS." },
        { status: 400 }
      );
    }
    const webhookUrl = configuredWebhookUrl || `${storeUrl}/api/telegram/webhook`;
    const base = `https://api.telegram.org/bot${token}`;

    try {
      const [meRes, menuRes, nameRes, descriptionRes, shortDescriptionRes, cmdRes, clearGroupCmdRes, webhookRes] = await Promise.all([
        fetch(`${base}/getMe`).then((r) => r.json()),
        fetch(`${base}/setChatMenuButton`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            menu_button: {
              type: "web_app",
              text: "🛍️ Open Store",
              web_app: { url: storeUrl },
            },
          }),
        }).then((r) => r.json()),
        fetch(`${base}/setMyName`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Riel Topup" }),
        }).then((r) => r.json()),
        fetch(`${base}/setMyDescription`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: "Shop game top-ups and digital products. Browse products, place orders, and receive delivery updates in Telegram.",
          }),
        }).then((r) => r.json()),
        fetch(`${base}/setMyShortDescription`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ short_description: "Game top-ups and digital products from Riel Topup." }),
        }).then((r) => r.json()),
        fetch(`${base}/setMyCommands`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope: { type: "all_private_chats" },
            commands: [
              { command: "start", description: "🏠 បើកម៉ឺនុយហាង (Open Riel Topup)" },
              { command: "games", description: "🎮 ទិញពេជ្រហ្គេម (Game Top-Up)" },
              { command: "product", description: "🛍️ ទិញផលិតផលឌីជីថល (Browse Products)" },
              { command: "track", description: "📦 ឆែកមើលស្ថានភាព Order" },
              { command: "support", description: "💬 ទាក់ទងផ្នែកជំនួយ (Support 24/7)" },
            ],
          }),
        }).then((r) => r.json()),
        fetch(`${base}/setMyCommands`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope: { type: "all_group_chats" },
            commands: [],
          }),
        }).then((r) => r.json()),
        fetch(`${base}/setWebhook`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: webhookUrl,
            drop_pending_updates: false,
            allowed_updates: ["message", "channel_post", "callback_query"],
            ...(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()
              ? { secret_token: process.env.TELEGRAM_WEBHOOK_SECRET.trim() }
              : {}),
          }),
        }).then((r) => r.json()),
      ]);

      const webhookInfoRes = await fetch(`${base}/getWebhookInfo`).then((r) => r.json()).catch(() => null);

      return NextResponse.json({
        success: Boolean(menuRes?.ok && nameRes?.ok && descriptionRes?.ok && shortDescriptionRes?.ok && cmdRes?.ok && clearGroupCmdRes?.ok && webhookRes?.ok),
        botUsername: meRes?.result?.username || null,
        storeUrl,
        webhookUrl,
        menuOk: Boolean(menuRes?.ok),
        profileOk: Boolean(nameRes?.ok && descriptionRes?.ok && shortDescriptionRes?.ok),
        commandsOk: Boolean(cmdRes?.ok),
        webhookOk: Boolean(webhookRes?.ok),
        webhookInfo: webhookInfoRes?.result
          ? {
              url: webhookInfoRes.result.url,
              pendingUpdateCount: webhookInfoRes.result.pending_update_count ?? 0,
              lastErrorMessage: webhookInfoRes.result.last_error_message || null,
            }
          : null,
      });
    } catch (err) {
      return NextResponse.json(
        {
          success: false,
          error: err instanceof Error ? err.message : "Failed to configure Telegram Mini App",
        },
        { status: 500 }
      );
    }
  }

  // Default: dispatch pending outbox notifications
  await connectDB();
  const summary = await dispatchPendingTelegramNotifications();
  return NextResponse.json({ success: true, ...summary });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ success: false, error: "Invalid request payload" }, { status: 400 });
  }

  await connectDB();

  // Retry all failed notifications
  if (body.action === "retry_all_failed") {
    const result = await Order.updateMany(
      { "telegramNotifications.state": "failed" },
      {
        $set: {
          "telegramNotifications.$[elem].state": "retrying",
          "telegramNotifications.$[elem].nextAttemptAt": new Date(),
        },
      },
      {
        arrayFilters: [{ "elem.state": "failed" }],
      }
    );

    void dispatchPendingTelegramNotifications().catch(() => {});

    return NextResponse.json({
      success: true,
      requeuedCount: result.modifiedCount,
      message: `Requeued ${result.modifiedCount} order(s) with failed notifications.`,
    });
  }

  // Retry a single notification event
  const orderNumber = typeof body.orderNumber === "string" ? body.orderNumber.trim() : "";
  const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";

  if (!orderNumber || !eventId || orderNumber.length > 256 || eventId.length > 80) {
    return NextResponse.json(
      { success: false, error: "Order number and event ID are required" },
      { status: 400 }
    );
  }

  const changed = await Order.updateOne(
    {
      orderNumber,
      telegramNotifications: { $elemMatch: { eventId, state: "failed" } },
    },
    {
      $set: {
        "telegramNotifications.$.state": "retrying",
        "telegramNotifications.$.nextAttemptAt": new Date(),
      },
    }
  );

  if (changed.modifiedCount === 1) {
    void dispatchPendingTelegramNotifications().catch(() => {});
  }

  return NextResponse.json({
    success: true,
    requeued: changed.modifiedCount === 1,
  });
}
