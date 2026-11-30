import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { Game } from "@/models/Game";
import { escapeTelegramHtml } from "@/lib/notifications/telegramFormat";
import {
  fetchLarastockProducts,
  purchaseLarastock,
  productDisplayName,
  productPrice,
  isProductInStock,
  formatStock,
  type LarastockProduct,
} from "@/lib/larastock";

export const dynamic = "force-dynamic";

// ─── Config ──────────────────────────────────────────────────────────────────

const rawAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || "";
const STORE_URL =
  rawAppUrl.startsWith("https://") && !rawAppUrl.includes(".vercel.app")
    ? rawAppUrl.replace(/\/+$/, "")
    : "https://www.asuratopup.store";

const SUPPORT_URL =
  process.env.NEXT_PUBLIC_TELEGRAM_SUPPORT || "https://t.me/Asuratopupstore";
const CHANNEL_URL = "https://t.me/asura_botstore";
const ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || "";

// ─── LaraStock product cache (module-level, TTL = 5 min) ─────────────────────

interface ProductCache {
  data: LarastockProduct[];
  ts: number;
}
let _lsCache: ProductCache | null = null;
const LS_CACHE_TTL = 5 * 60 * 1000;

async function getCachedProducts(): Promise<LarastockProduct[]> {
  const now = Date.now();
  if (_lsCache && now - _lsCache.ts < LS_CACHE_TTL) return _lsCache.data;
  try {
    const data = await fetchLarastockProducts();
    _lsCache = { data, ts: now };
    return data;
  } catch {
    return _lsCache?.data ?? [];
  }
}

function invalidateCache(): void {
  _lsCache = null;
}

// ─── Telegram API helpers ────────────────────────────────────────────────────

function botToken(): string {
  return (
    process.env.TELEGRAM_CUSTOMER_BOT_TOKEN?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    ""
  );
}

async function tgCall(method: string, payload: object): Promise<boolean> {
  const token = botToken();
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => "");
      console.error(`[Telegram API] ${method} failed:`, err.slice(0, 300));
    }
    return res.ok;
  } catch (e) {
    console.error(`[Telegram API] ${method} exception:`, e);
    return false;
  }
}

type InlineRow = { text: string; callback_data?: string; url?: string; web_app?: { url: string }; style?: string }[];

async function sendMsg(
  chatId: number | string,
  text: string,
  opts?: {
    inline?: InlineRow[];
    replyMarkup?: object;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (opts?.replyMarkup) {
    payload.reply_markup = opts.replyMarkup;
  } else if (opts?.inline?.length) {
    payload.reply_markup = { inline_keyboard: opts.inline };
  }
  await tgCall("sendMessage", payload);
}

async function editMsg(
  chatId: number | string,
  messageId: number,
  text: string,
  inline?: InlineRow[]
): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (inline?.length) {
    payload.reply_markup = { inline_keyboard: inline };
  }
  await tgCall("editMessageText", payload);
}

async function answerCB(id: string, text?: string, alert = false): Promise<void> {
  await tgCall("answerCallbackQuery", {
    callback_query_id: id,
    text,
    show_alert: alert,
  });
}

async function notifyAdmin(text: string): Promise<void> {
  if (!ADMIN_CHAT_ID) return;
  await sendMsg(ADMIN_CHAT_ID, text);
}

// ─── Keyboards ───────────────────────────────────────────────────────────────

function mainKeyboard(): object {
  return {
    keyboard: [
      [
        { text: "🎮 Games", style: "primary", web_app: { url: STORE_URL } },
        { text: "🚀 Services", style: "primary", web_app: { url: `${STORE_URL}/services` } },
      ],
      [
        { text: "🎁 Vouchers", style: "success" },
        { text: "💎 ទិញពេជ្រ", web_app: { url: STORE_URL } },
      ],
      [
        { text: "🗒️ Orders", web_app: { url: `${STORE_URL}/orders` } },
        { text: "💬 Support" },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

function storeInline(): InlineRow[] {
  return [
    [
      { text: "🎮 Games", web_app: { url: STORE_URL }, style: "primary" },
      { text: "🚀 Services", web_app: { url: `${STORE_URL}/services` } },
    ],
    [{ text: "🎁 Vouchers", callback_data: "ls:0" }],
    [
      { text: "📢 Channel", url: CHANNEL_URL },
      { text: "💬 Support", url: SUPPORT_URL },
    ],
  ];
}

// ─── LaraStock: Voucher product list ─────────────────────────────────────────

const LS_PAGE_SIZE = 8;

function voucherListInline(products: LarastockProduct[], page: number): InlineRow[] {
  const start = page * LS_PAGE_SIZE;
  const slice = products.slice(start, start + LS_PAGE_SIZE);

  const rows: InlineRow[] = slice.map((p) => {
    const icon = p.is_manual ? "🤝" : "⚡";
    const price = productPrice(p);
    const oos = isProductInStock(p) ? "" : " 🚫";
    const label = `${icon} ${productDisplayName(p)} — $${price.toFixed(2)}${oos}`;
    return [{ text: label.slice(0, 64), callback_data: `lv:${p.id}` }];
  });

  const nav: { text: string; callback_data: string }[] = [];
  if (page > 0) nav.push({ text: "‹ Prev", callback_data: `ls:${page - 1}` });
  if (start + LS_PAGE_SIZE < products.length) nav.push({ text: "Next ›", callback_data: `ls:${page + 1}` });
  if (nav.length) rows.push(nav);

  return rows;
}

async function handleVouchersPage(
  chatId: number | string,
  page: number,
  messageId?: number
): Promise<void> {
  const products = await getCachedProducts();

  if (!products.length) {
    const text =
      "🎁 <b>Vouchers</b>\n\n⚠️ No vouchers available right now.\nTry again in a few minutes.";
    if (messageId) await editMsg(chatId, messageId, text);
    else await sendMsg(chatId, text, { replyMarkup: mainKeyboard() });
    return;
  }

  const totalPages = Math.ceil(products.length / LS_PAGE_SIZE);
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const inline = voucherListInline(products, safePage);

  const text = [
    `🎁 <b>Vouchers Store</b>`,
    `⚡ Instant codes · 🤝 Manual delivery`,
    `<i>Page ${safePage + 1}/${totalPages} · ${products.length} products</i>`,
  ].join("\n");

  if (messageId) {
    await editMsg(chatId, messageId, text, inline);
  } else {
    await sendMsg(chatId, text, { inline });
  }
}

// ─── LaraStock: Product detail ───────────────────────────────────────────────

async function handleViewProduct(
  chatId: number | string,
  messageId: number,
  productId: string
): Promise<void> {
  const products = await getCachedProducts();
  const p = products.find((x) => x.id === productId);

  if (!p) {
    await editMsg(chatId, messageId, "❌ This product is no longer available.", [
      [{ text: "‹ Back to Vouchers", callback_data: "ls:0" }],
    ]);
    return;
  }

  const delivery = p.is_manual
    ? "🤝 Manual — delivered within minutes by admin"
    : "⚡ Instant — codes sent immediately";
  const price = productPrice(p);
  const stock = formatStock(p);
  const desc = (p.desc_en || p.desc_ar || "").trim();
  const shortDesc = desc.length > 500 ? desc.slice(0, 497) + "…" : desc;

  const text = [
    `🎁 <b>${escapeTelegramHtml(productDisplayName(p))}</b>`,
    "",
    shortDesc ? escapeTelegramHtml(shortDesc) : "",
    "",
    `💰 <b>Price:</b> $${price.toFixed(2)}`,
    `📦 <b>Stock:</b> ${escapeTelegramHtml(stock)}`,
    `🚚 <b>Delivery:</b> ${delivery}`,
  ]
    .filter((l) => l !== undefined)
    .join("\n");

  const inStock = isProductInStock(p);
  const inline: InlineRow[] = [];
  if (inStock) {
    inline.push([{ text: "🛒 Buy Now", callback_data: `lb:${productId}` }]);
  } else {
    inline.push([{ text: "🚫 Out of Stock", callback_data: `lv:${productId}` }]);
  }
  inline.push([{ text: "‹ Back to Vouchers", callback_data: "ls:0" }]);

  await editMsg(chatId, messageId, text, inline);
}

// ─── LaraStock: Buy confirmation ─────────────────────────────────────────────

async function handleBuyConfirm(
  chatId: number | string,
  messageId: number,
  productId: string
): Promise<void> {
  const products = await getCachedProducts();
  const p = products.find((x) => x.id === productId);

  if (!p || !isProductInStock(p)) {
    await editMsg(chatId, messageId, "❌ Sorry, this product is out of stock.", [
      [{ text: "‹ Back", callback_data: "ls:0" }],
    ]);
    return;
  }

  const price = productPrice(p);
  const name = productDisplayName(p);
  const delivery = p.is_manual ? "🤝 Manual" : "⚡ Instant";

  const text = [
    `🛒 <b>Confirm Purchase</b>`,
    "",
    `📦 <b>Product:</b> ${escapeTelegramHtml(name)}`,
    `💰 <b>Price:</b> $${price.toFixed(2)}`,
    `🚚 <b>Delivery:</b> ${delivery}`,
    "",
    `Tap <b>✅ Confirm</b> to place your order.`,
  ].join("\n");

  await editMsg(chatId, messageId, text, [
    [
      { text: "✅ Confirm", callback_data: `lbc:${productId}` },
      { text: "❌ Cancel", callback_data: `lv:${productId}` },
    ],
  ]);
}

// ─── LaraStock: Execute purchase ─────────────────────────────────────────────

async function handleExecutePurchase(
  chatId: number | string,
  messageId: number,
  productId: string,
  user: { id: number; username?: string; first_name?: string; last_name?: string }
): Promise<void> {
  const products = await getCachedProducts();
  const p = products.find((x) => x.id === productId);

  if (!p || !isProductInStock(p)) {
    await editMsg(chatId, messageId, "❌ This product is no longer available.", [
      [{ text: "‹ Back", callback_data: "ls:0" }],
    ]);
    return;
  }

  // Show processing state
  await editMsg(chatId, messageId, "⏳ <b>Processing your order…</b>\n\nPlease wait a moment.");

  const buyerInfo = user.username
    ? `@${user.username}`
    : [user.first_name, user.last_name].filter(Boolean).join(" ") || String(user.id);

  try {
    const result = await purchaseLarastock(productId, 1, buyerInfo);
    const name = productDisplayName(p);
    const price = productPrice(p);
    const finalPrice = (result.total_price ?? price).toFixed(2);

    if (result.status === "completed" && result.codes?.length) {
      // ⚡ Instant — codes ready
      const codesHtml = result.codes
        .map((c) => `<code>${escapeTelegramHtml(c)}</code>`)
        .join("\n");

      await editMsg(
        chatId,
        messageId,
        [
          `✅ <b>Purchase Complete!</b>`,
          "",
          `📦 <b>${escapeTelegramHtml(name)}</b>`,
          `💰 Total: <b>$${finalPrice}</b>`,
          "",
          `🎁 <b>Your Code(s):</b>`,
          codesHtml,
          "",
          `<i>Keep these safe. Contact support if you have issues.</i>`,
        ].join("\n"),
        [
          [{ text: "🎁 Buy More Vouchers", callback_data: "ls:0" }],
          [{ text: "💬 Support", url: SUPPORT_URL }],
        ]
      );

      await notifyAdmin(
        [
          `🛍️ <b>Voucher Order — Completed</b>`,
          `Product: ${escapeTelegramHtml(name)}`,
          `Buyer: ${escapeTelegramHtml(buyerInfo)} (ID: ${user.id})`,
          `Price: $${finalPrice}`,
          `Codes: ${result.codes.length}`,
          `Status: ✅ Instant delivered`,
        ].join("\n")
      );

      invalidateCache();
    } else if (result.status === "pending_manual") {
      // 🤝 Manual — admin will deliver
      await editMsg(
        chatId,
        messageId,
        [
          `✅ <b>Order Received!</b>`,
          "",
          `📦 <b>${escapeTelegramHtml(name)}</b>`,
          result.order_id
            ? `🆔 Order ID: <code>${escapeTelegramHtml(result.order_id)}</code>`
            : "",
          `💰 Total: <b>$${finalPrice}</b>`,
          "",
          `⏳ Your order is being processed manually.`,
          `You will receive your code(s) within a few minutes.`,
          "",
          `Contact support if delivery takes more than 30 minutes.`,
        ]
          .filter((l) => l !== undefined)
          .join("\n"),
        [
          [{ text: "💬 Contact Support", url: SUPPORT_URL }],
          [{ text: "🎁 More Vouchers", callback_data: "ls:0" }],
        ]
      );

      await notifyAdmin(
        [
          `🛍️ <b>Voucher Order — Manual Pending</b>`,
          `Product: ${escapeTelegramHtml(name)}`,
          result.order_id ? `Order ID: ${escapeTelegramHtml(result.order_id)}` : "",
          `Buyer: ${escapeTelegramHtml(buyerInfo)} (ID: ${user.id})`,
          `Price: $${finalPrice}`,
          `Status: 🤝 Needs manual delivery`,
        ]
          .filter((l) => l !== undefined)
          .join("\n")
      );
    } else {
      await editMsg(
        chatId,
        messageId,
        "❌ Purchase could not be completed. Please contact support.",
        [
          [{ text: "💬 Support", url: SUPPORT_URL }],
          [{ text: "‹ Back", callback_data: "ls:0" }],
        ]
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    const friendly =
      msg === "Insufficient balance"
        ? "❌ This product is temporarily unavailable. Please contact support."
        : msg === "Not enough stock"
          ? "❌ This product just went out of stock."
          : "❌ Purchase failed. Please try again or contact support.";

    console.error("[LaraStock Purchase]", msg);
    await editMsg(chatId, messageId, friendly, [
      [{ text: "💬 Support", url: SUPPORT_URL }],
      [{ text: "‹ Back", callback_data: "ls:0" }],
    ]);
  }
}

// ─── Callback query dispatcher ───────────────────────────────────────────────

async function handleCallbackQuery(cq: {
  id: string;
  data?: string;
  from: { id: number; username?: string; first_name?: string; last_name?: string };
  message?: { chat: { id: number }; message_id: number };
}): Promise<void> {
  const data = cq.data ?? "";
  const chatId = cq.message?.chat.id;
  const msgId = cq.message?.message_id;

  if (!chatId || !msgId) {
    await answerCB(cq.id);
    return;
  }

  // ls:PAGE — Vouchers product list
  if (data.startsWith("ls:")) {
    await answerCB(cq.id);
    const page = Math.max(0, parseInt(data.slice(3), 10) || 0);
    await handleVouchersPage(chatId, page, msgId);
    return;
  }

  // lv:PRODUCT_ID — View product detail
  if (data.startsWith("lv:")) {
    await answerCB(cq.id);
    const productId = data.slice(3);
    await handleViewProduct(chatId, msgId, productId);
    return;
  }

  // lb:PRODUCT_ID — Buy (show confirmation)
  if (data.startsWith("lb:")) {
    await answerCB(cq.id);
    const productId = data.slice(3);
    await handleBuyConfirm(chatId, msgId, productId);
    return;
  }

  // lbc:PRODUCT_ID — Confirm buy (execute purchase)
  if (data.startsWith("lbc:")) {
    await answerCB(cq.id, "Processing…");
    const productId = data.slice(4);
    await handleExecutePurchase(chatId, msgId, productId, cq.from);
    return;
  }

  await answerCB(cq.id);
}

// ─── Message handlers ─────────────────────────────────────────────────────────

function orderStatusText(order: {
  orderNumber: string;
  gameName?: string;
  packageName?: string;
  playerId?: string;
  serverId?: string;
  playerName?: string;
  amount?: number;
  paymentStatus?: string;
  fulfillmentStatus?: string;
}): string {
  const pay = String(order.paymentStatus || "PENDING").toUpperCase();
  const ful = String(order.fulfillmentStatus || "PENDING").toUpperCase();

  const payBadge =
    pay === "PAID"
      ? "🟢 Paid"
      : pay === "EXPIRED"
        ? "⚪ Expired"
        : pay === "FAILED"
          ? "🔴 Failed"
          : "🟡 Pending";

  const fulBadge =
    ful === "COMPLETED" || ful === "DELIVERED"
      ? "✅ Completed"
      : ful === "PROCESSING"
        ? "⏳ Processing"
        : ful === "FAILED"
          ? "⚠️ Manual Review"
          : "🕐 Pending";

  const lines = [
    `📦 <b>Order Details</b>`,
    `━━━━━━━━━━━━━━━━`,
    `• <b>Order ID:</b> <code>${escapeTelegramHtml(order.orderNumber)}</code>`,
    `• <b>Game/Service:</b> ${escapeTelegramHtml(order.gameName || "Top-Up")}`,
    `• <b>Package:</b> ${escapeTelegramHtml(order.packageName || "—")}`,
  ];

  if (order.playerId) lines.push(`• <b>ID:</b> <code>${escapeTelegramHtml(order.playerId)}</code>`);
  if (order.serverId) lines.push(`• <b>Zone:</b> <code>${escapeTelegramHtml(order.serverId)}</code>`);
  if (order.playerName) lines.push(`• <b>IGN:</b> <code>${escapeTelegramHtml(order.playerName)}</code>`);

  const priceStr = typeof order.amount === "number" ? `$${order.amount.toFixed(2)}` : "—";
  lines.push(`• <b>Price:</b> ${escapeTelegramHtml(priceStr)}`);
  lines.push(`• <b>Payment:</b> ${payBadge}`);
  lines.push(`• <b>Status:</b> ${fulBadge}`);

  return lines.join("\n");
}

// ─── Main POST handler ────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    // Webhook secret verification
    const configuredSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (configuredSecret) {
      const headerSecret = req.headers.get("x-telegram-bot-api-secret-token");
      if (headerSecret !== configuredSecret) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }
    }

    const update = await req.json().catch(() => null);
    if (!update || typeof update !== "object") return NextResponse.json({ ok: true });

    // ── 1. Callback query (inline button taps) ────────────────────────────
    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
      return NextResponse.json({ ok: true });
    }

    // ── 2. Channel post ───────────────────────────────────────────────────
    const channelPost = update.channel_post;
    if (channelPost?.chat?.type === "channel") {
      const t = String(channelPost.text || "").trim().toLowerCase();
      if (t.startsWith("/start") || t.startsWith("/shop") || t.startsWith("/menu")) {
        await sendMsg(
          channelPost.chat.id,
          [
            `🌸 <b>Asura Store Top-Up</b>`,
            "",
            `🎮 Game Top-Up · 🚀 SMM Services · 🎁 Vouchers`,
            `💡 24/7 — ABA KHQR payment`,
            "",
            `👇 Tap below to open the store or browse vouchers:`,
          ].join("\n"),
          {
            inline: [
              [
                { text: "🎮 Games", url: STORE_URL, style: "primary" },
                { text: "🚀 Services", url: `${STORE_URL}/services` },
              ],
              [{ text: "🎁 Vouchers — codes delivered instantly", url: STORE_URL }],
              [
                { text: "🗒️ Orders", url: `${STORE_URL}/orders` },
                { text: "💬 Support", url: SUPPORT_URL },
              ],
            ],
          }
        );
      }
      return NextResponse.json({ ok: true });
    }

    // ── 3. Private messages only ──────────────────────────────────────────
    const message = update.message;
    if (!message?.chat || message.chat.type !== "private") {
      return NextResponse.json({ ok: true });
    }

    const chatId = message.chat.id as number;
    const from = message.from || {};
    const firstName = escapeTelegramHtml(from.first_name || "Customer");
    const rawText = String(message.text || "").trim();
    if (!rawText) return NextResponse.json({ ok: true });

    const lower = rawText.toLowerCase();

    // /start · /menu · /shop
    if (lower.startsWith("/start") || lower.startsWith("/menu") || lower.startsWith("/shop")) {
      await sendMsg(
        chatId,
        [
          `🌸 <b>Asura Store Top-Up</b>`,
          "",
          `👋 Welcome, <b>${firstName}</b>!`,
          "",
          `🎮 Top up your games · 🚀 SMM services · 🎁 Digital Vouchers`,
          `💡 ABA KHQR · Fast · 24/7`,
          "",
          `Choose an option below ↓`,
        ].join("\n"),
        { replyMarkup: mainKeyboard() }
      );
      return NextResponse.json({ ok: true });
    }

    // 🎮 Games
    if (rawText === "🎮 Games" || lower === "games" || lower === "/games") {
      await connectDB();
      const activeGames = await Game.find({ isActive: true })
        .select("name slug supplier supplierGameCode")
        .sort({ sortOrder: 1, name: 1 })
        .limit(16)
        .lean();

      const gameButtons: InlineRow[] = [];
      for (let i = 0; i < activeGames.length; i += 2) {
        const row: InlineRow = [];
        for (const g of activeGames.slice(i, i + 2)) {
          const sup = g.supplier || "webbuilder";
          const code = g.supplierGameCode || g.slug;
          row.push({
            text: `🎮 ${g.name}`,
            web_app: { url: `${STORE_URL}/games/${sup}/${code}` },
          });
        }
        gameButtons.push(row);
      }
      gameButtons.push([
        { text: "🛍️ All Games", web_app: { url: STORE_URL }, style: "primary" },
      ]);

      await sendMsg(
        chatId,
        `🎮 <b>Select a game to top up:</b>\n<i>Tap a game to choose a package and pay via ABA KHQR.</i>`,
        { inline: gameButtons }
      );
      return NextResponse.json({ ok: true });
    }

    // 🚀 Services
    if (
      rawText === "🚀 Services" ||
      rawText === "🎁 Vouchers_OLD" ||
      lower === "services" ||
      lower === "/services"
    ) {
      await sendMsg(
        chatId,
        `🚀 <b>SMM Services:</b>\n<i>Followers, Likes, Views — TikTok, Telegram, Facebook & more.</i>`,
        {
          inline: [
            [
              { text: "🎵 TikTok", web_app: { url: `${STORE_URL}/services/tiktok` } },
              { text: "📘 Facebook", web_app: { url: `${STORE_URL}/services/facebook` } },
            ],
            [
              { text: "✈️ Telegram", web_app: { url: `${STORE_URL}/services/telegram` } },
              { text: "📸 Instagram", web_app: { url: `${STORE_URL}/services/instagram` } },
            ],
            [
              { text: "▶️ YouTube", web_app: { url: `${STORE_URL}/services/youtube` } },
              { text: "🎰 Lucky Draw", web_app: { url: `${STORE_URL}/lucky-draw` } },
            ],
            [{ text: "🚀 All Services", web_app: { url: `${STORE_URL}/services` }, style: "primary" }],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // 🎁 Vouchers — LaraStock
    if (rawText === "🎁 Vouchers" || lower === "vouchers" || lower === "/vouchers") {
      await handleVouchersPage(chatId, 0);
      return NextResponse.json({ ok: true });
    }

    // 👤 Account
    if (rawText === "👤 គណនី" || lower === "account" || lower === "/account") {
      const username = from.username ? `@${escapeTelegramHtml(from.username)}` : "—";
      const fullName =
        [from.first_name, from.last_name]
          .filter((v): v is string => typeof v === "string" && v.length > 0)
          .map((v) => escapeTelegramHtml(v))
          .join(" ") || firstName;

      await sendMsg(
        chatId,
        [
          `👤 <b>Your Account</b>`,
          `━━━━━━━━━━━━━━━━`,
          `• <b>Name:</b> ${fullName}`,
          `• <b>Username:</b> ${username}`,
          `• <b>Telegram ID:</b> <code>${escapeTelegramHtml(String(from.id || chatId))}</code>`,
          `• <b>Status:</b> 🟢 Active`,
          "",
          `💡 Top up games or buy vouchers anytime — no account registration needed.`,
        ].join("\n"),
        {
          inline: [
            [{ text: "🛍️ Open Store", web_app: { url: STORE_URL }, style: "success" }],
            [{ text: "🎁 Browse Vouchers", callback_data: "ls:0" }],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // 🗒️ Orders / /orders / /track
    if (
      rawText === "🗒️ Orders" ||
      lower === "orders" ||
      lower === "/orders" ||
      lower === "/track"
    ) {
      await sendMsg(
        chatId,
        [
          `🗒️ <b>Check Order Status</b>`,
          `━━━━━━━━━━━━━━━━`,
          `Send your <b>Order ID</b> here to check status.`,
          "",
          `Example: <code>ASURA-123456-AB12</code> or <code>GWN-96209459</code>`,
          "",
          `Or open the Orders page below:`,
        ].join("\n"),
        {
          inline: [
            [{ text: "📦 Track Orders", web_app: { url: `${STORE_URL}/orders` }, style: "primary" }],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // 💬 Support
    if (rawText === "💬 Support" || lower.startsWith("/support") || lower.startsWith("/help")) {
      await sendMsg(
        chatId,
        [
          `💬 <b>Customer Support</b>`,
          `━━━━━━━━━━━━━━━━`,
          `For questions or issues, contact us:`,
          `• <b>Admin:</b> @Asuratopupstore`,
          `• <b>Channel:</b> @asura_botstore`,
          "",
          `Business hours: 24/7 🕐`,
        ].join("\n"),
        {
          inline: [
            [
              { text: "💬 Chat Admin", url: SUPPORT_URL, style: "primary" },
              { text: "📢 Channel", url: CHANNEL_URL },
            ],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // Order ID lookup: ASURA-..., GWN-..., SMM-..., ORD-...
    const orderMatch =
      rawText.match(/^\/track\s+([A-Za-z0-9_-]{4,40})$/i) ||
      rawText.match(/^((?:ASURA|GWN|SMM|ORD)-[A-Za-z0-9_-]{3,35})$/i);

    if (orderMatch) {
      const orderNum = orderMatch[1].trim().toUpperCase();
      await connectDB();
      const found = await Order.findOne({ orderNumber: orderNum })
        .select(
          "orderNumber gameName packageName playerId serverId playerName amount currency paymentStatus fulfillmentStatus createdAt"
        )
        .lean();

      if (!found) {
        await sendMsg(
          chatId,
          `❌ Order <code>${escapeTelegramHtml(orderNum)}</code> not found.\n\nCheck the ID or contact support.`,
          { inline: storeInline() }
        );
      } else {
        await sendMsg(chatId, orderStatusText(found), { inline: storeInline() });
      }
      return NextResponse.json({ ok: true });
    }

    // Default fallback
    await sendMsg(
      chatId,
      [
        `🌸 <b>Asura Store</b>`,
        "",
        `Use the menu below, or send your Order ID to track it.`,
      ].join("\n"),
      { replyMarkup: mainKeyboard() }
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[Telegram Webhook] Unhandled error:", error);
    return NextResponse.json({ ok: true });
  }
}
