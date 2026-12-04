import { timingSafeEqual } from "node:crypto";

export function hasStrictCronBearer(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get("authorization")?.trim();
  if (!secret || !authHeader) return false;
  const received = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${secret}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export interface SetupMiniAppResult {
  status: number;
  body: Record<string, unknown>;
}

export async function setupTelegramMiniApp(): Promise<SetupMiniAppResult> {
  const token =
    process.env.TELEGRAM_CUSTOMER_BOT_TOKEN?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    return {
      status: 400,
      body: {
        success: false,
        error:
          "TELEGRAM_CUSTOMER_BOT_TOKEN is not configured. Set a separate bot token for the customer Mini App webhook.",
      },
    };
  }

  if (process.env.NODE_ENV === "production" && !process.env.TELEGRAM_WEBHOOK_SECRET?.trim()) {
    return {
      status: 400,
      body: {
        success: false,
        error: "TELEGRAM_WEBHOOK_SECRET must be configured before setting up the production webhook.",
      },
    };
  }

  const rawAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || "";
  const storeUrl =
    rawAppUrl.startsWith("https://") && !rawAppUrl.includes(".vercel.app")
      ? rawAppUrl.replace(/\/+$/, "")
      : "https://www.rieltopup.store";

  const configuredWebhookUrl = process.env.TELEGRAM_WEBHOOK_URL?.trim();
  if (configuredWebhookUrl && !configuredWebhookUrl.startsWith("https://")) {
    return {
      status: 400,
      body: { success: false, error: "TELEGRAM_WEBHOOK_URL must use HTTPS." },
    };
  }

  const webhookUrl =
    configuredWebhookUrl && !configuredWebhookUrl.includes(".railway.app") && !configuredWebhookUrl.includes(".vercel.app")
      ? configuredWebhookUrl
      : `${storeUrl}/api/telegram/webhook`;
  const base = `https://api.telegram.org/bot${token}`;

  try {
    const [
      meRes,
      menuRes,
      nameRes,
      descriptionRes,
      shortDescriptionRes,
      cmdRes,
      clearGroupCmdRes,
      webhookRes,
    ] = await Promise.all([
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
          description:
            "Shop game top-ups and digital products. Browse products, place orders, and receive delivery updates in Telegram.",
        }),
      }).then((r) => r.json()),
      fetch(`${base}/setMyShortDescription`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          short_description: "Game top-ups and digital products from Riel Topup.",
        }),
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

    const webhookInfoRes = await fetch(`${base}/getWebhookInfo`)
      .then((r) => r.json())
      .catch(() => null);

    return {
      status: 200,
      body: {
        success: Boolean(
          menuRes?.ok &&
            nameRes?.ok &&
            descriptionRes?.ok &&
            shortDescriptionRes?.ok &&
            cmdRes?.ok &&
            clearGroupCmdRes?.ok &&
            webhookRes?.ok
        ),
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
      },
    };
  } catch (err) {
    return {
      status: 500,
      body: {
        success: false,
        error: err instanceof Error ? err.message : "Failed to configure Telegram Mini App",
      },
    };
  }
}
