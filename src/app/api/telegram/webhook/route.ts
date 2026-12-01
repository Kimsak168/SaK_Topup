import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connectDB } from "@/lib/mongodb";
import { Order } from "@/models/Order";
import { Game } from "@/models/Game";
import { GamePackage } from "@/models/GamePackage";
import { escapeTelegramHtml } from "@/lib/notifications/telegramFormat";
import { cleanProductDescription } from "@/lib/productDescription";
import { generateVngZz2Qr } from "@/lib/services/vngzzPayWayService";
import {
  fetchLarastockProducts,
  getLarastockBalance,
  productDisplayName,
  productPrice,
  isProductInStock,
  formatStock,
  type LarastockProduct,
} from "@/lib/larastock";
import { productIcon } from "@/lib/productIcon";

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
const TELEGRAM_API_BASE_URL = (process.env.TELEGRAM_API_BASE_URL?.trim() || "https://api.telegram.org")
  .replace(/\/+$/, "");

// ─── LaraStock product cache (module-level, TTL = 5 min) ─────────────────────

interface ProductCache {
  data: LarastockProduct[];
  ts: number;
}
let _lsCache: ProductCache | null = null;
const LS_CACHE_TTL = 5 * 60 * 1000;
let _lsCacheFetchFailed = false;

async function getCachedProducts(): Promise<LarastockProduct[]> {
  const now = Date.now();
  if (_lsCache && now - _lsCache.ts < LS_CACHE_TTL) return _lsCache.data;
  try {
    const data = await fetchLarastockProducts();
    _lsCache = { data, ts: now };
    _lsCacheFetchFailed = false;
    return data;
  } catch (error) {
    _lsCacheFetchFailed = true;
    console.error("[Telegram products] Catalogue fetch failed:", error instanceof Error ? error.name : "UnknownError");
    return _lsCache?.data ?? [];
  }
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
    const res = await fetch(`${TELEGRAM_API_BASE_URL}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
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
const photoMessageIds = new Set<string>();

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

async function sendProductPhoto(
  chatId: number | string,
  photo: string,
  caption: string,
  inline: InlineRow[]
): Promise<boolean> {
  const photoUrl = photo.startsWith("https://") ? photo : photo.startsWith("/") ? new URL(photo, STORE_URL).toString() : "";
  if (!photoUrl) return false;
  return tgCall("sendPhoto", {
    chat_id: chatId,
    photo: photoUrl,
    caption,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: inline },
  });
}

async function replacePhotoWithMessage(
  chatId: number | string,
  messageId: number,
  text: string,
  inline?: InlineRow[]
): Promise<void> {
  await sendMsg(chatId, text, { inline });
  await tgCall("deleteMessage", { chat_id: chatId, message_id: messageId });
  photoMessageIds.delete(`${chatId}:${messageId}`);
}

async function sendPaymentQr(
  chatId: number | string,
  caption: string,
  qr: { qrImage?: string; qrPngUrl?: string; payUrl?: string; deepLink?: string }
): Promise<boolean> {
  const token = botToken();
  if (!token) return false;

  const replyMarkup = {
    inline_keyboard: [
      ...(qr.payUrl?.startsWith("https://") ? [[{ text: "💳 Open Payment", url: qr.payUrl }]] : []),
      [{ text: "💬 Contact Admin", url: SUPPORT_URL }],
    ],
  };
  const imageMatch = qr.qrImage?.match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/i);

  try {
    let response: Response;
    if (imageMatch) {
      const form = new FormData();
      form.append("chat_id", String(chatId));
      form.append("caption", caption);
      form.append("parse_mode", "HTML");
      form.append("reply_markup", JSON.stringify(replyMarkup));
      const extension = imageMatch[1].toLowerCase().startsWith("jpg") ? "jpg" : imageMatch[1].toLowerCase();
      form.append("photo", new Blob([Buffer.from(imageMatch[2], "base64")], { type: `image/${extension}` }), `payment.${extension}`);
      response = await fetch(`${TELEGRAM_API_BASE_URL}/bot${token}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(10000),
      });
    } else {
      if (qr.qrPngUrl?.startsWith("https://")) {
        response = await fetch(`${TELEGRAM_API_BASE_URL}/bot${token}/sendPhoto`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, photo: qr.qrPngUrl, caption, parse_mode: "HTML", reply_markup: replyMarkup }),
          signal: AbortSignal.timeout(10000),
        });
      } else if (qr.payUrl?.startsWith("https://")) {
        return tgCall("sendMessage", {
          chat_id: chatId,
          text: `${caption}\n\nQR is unavailable; open the secure payment page below.`,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[{ text: "Open Payment", url: qr.payUrl }], ...replyMarkup.inline_keyboard] },
        });
      } else {
        return false;
      }
    }
    const result = await response.json().catch(() => null) as { ok?: boolean; description?: string } | null;
    if (!response.ok || result?.ok !== true) {
      console.error("[Telegram API] sendPhoto failed:", result?.description || response.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[Telegram API] sendPhoto exception:", error instanceof Error ? error.name : "UnknownError");
    return false;
  }
}

async function editMsg(
  chatId: number | string,
  messageId: number,
  text: string,
  inline?: InlineRow[],
  photoMessage = false
): Promise<void> {
  const isPhotoMessage = photoMessage || photoMessageIds.has(`${chatId}:${messageId}`);
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: inline ?? [] },
  };
  await tgCall(isPhotoMessage ? "editMessageCaption" : "editMessageText", payload);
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

async function claimVoucherCheckout(chatId: number, messageId: number, userId: number): Promise<boolean> {
  await connectDB();
  const collection = mongoose.connection.db?.collection("telegram_voucher_checkouts");
  if (!collection) throw new Error("Database connection is not ready");

  try {
    await collection.createIndex({ checkoutKey: 1 }, { unique: true });
    await collection.insertOne({
      checkoutKey: `${chatId}:${messageId}:${userId}`,
      chatId,
      messageId,
      telegramUserId: userId,
      createdAt: new Date(),
    });
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      return false;
    }
    throw error;
  }
}

// ─── Keyboards ───────────────────────────────────────────────────────────────

function mainKeyboard(): object {
  return {
    keyboard: [
      [
        { text: "🎮 ហ្គេម", style: "primary", web_app: { url: STORE_URL } },
        { text: "🛍️ Products", style: "success", web_app: { url: `${STORE_URL}/products` } },
      ],
      [
        { text: "📦 Order", web_app: { url: `${STORE_URL}/orders` } },
        { text: "💬 ជំនួយ" },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

function storeInline(): InlineRow[] {
  return [
    [
      { text: "🎮 ហ្គេម", web_app: { url: STORE_URL }, style: "primary" },
      { text: "🛍️ Products", callback_data: "ls:0" },
    ],
    [
      { text: "📢 Channel", url: CHANNEL_URL },
      { text: "💬 ជំនួយ", url: SUPPORT_URL },
    ],
  ];
}

// ─── LaraStock: Voucher product list ─────────────────────────────────────────

const LS_PAGE_SIZE = 8;

function voucherListInline(products: LarastockProduct[], page: number): InlineRow[] {
  const start = page * LS_PAGE_SIZE;
  const slice = products.slice(start, start + LS_PAGE_SIZE);

  const rows: InlineRow[] = slice.map((p) => {
    const icon = productIcon(productDisplayName(p));
    const price = productPrice(p);
    const oos = isProductInStock(p) ? "" : " 🚫";
    const delivery = p.is_manual ? " 🤝" : " ⚡";
    const label = `${icon} ${productDisplayName(p)} — $${price.toFixed(2)}${delivery}${oos}`;
    return [{ text: label.slice(0, 64), callback_data: `lv:${p.id}` }];
  });

  const nav: { text: string; callback_data: string }[] = [];
  if (page > 0) nav.push({ text: "‹ មុន", callback_data: `ls:${page - 1}` });
  if (start + LS_PAGE_SIZE < products.length) nav.push({ text: "បន្ទាប់ ›", callback_data: `ls:${page + 1}` });
  if (nav.length) rows.push(nav);

  return rows;
}

async function handleVouchersPage(
  chatId: number | string,
  page: number,
  messageId?: number,
  photoMessage = false
): Promise<void> {
  const products = await getCachedProducts();

  if (photoMessage && messageId && !products.length) {
    const text = _lsCacheFetchFailed
      ? "<b>Products are temporarily unavailable.</b>\nPlease try again in a moment."
      : "<b>No products are available right now.</b>\nPlease check back later.";
    const inline: InlineRow[] = _lsCacheFetchFailed ? [[{ text: "Try again", callback_data: "ls:0" }]] : [];
    await replacePhotoWithMessage(chatId, messageId, text, inline);
    return;
  }

  if (!products.length) {
    const text = "🛍️ <b>Products</b>\n⚠️ មិនមានទំនិញនៅពេលនេះទេ។";
    const friendlyText = _lsCacheFetchFailed
      ? "<b>Products are temporarily unavailable.</b>\nPlease try again in a moment."
      : "<b>No products are available right now.</b>\nPlease check back later.";
    const retryKeyboard: InlineRow[] = _lsCacheFetchFailed ? [[{ text: "Try again", callback_data: "ls:0" }]] : [];
    if (messageId) await editMsg(chatId, messageId, friendlyText, retryKeyboard);
    else await sendMsg(chatId, friendlyText, { inline: retryKeyboard, replyMarkup: retryKeyboard.length ? undefined : mainKeyboard() });
    return;
  }

  const totalPages = Math.ceil(products.length / LS_PAGE_SIZE);
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const inline = voucherListInline(products, safePage);

  const text = [
    `🛍️ <b>Products</b>`,
    `⚡ កូដភ្លាមៗ · 🤝 Admin ផ្ញើជូន`,
    `<i>ទំព័រ ${safePage + 1}/${totalPages} (${products.length} មុខ)</i>`,
  ].join("\n");

  if (messageId && photoMessage) {
    await replacePhotoWithMessage(chatId, messageId, text, inline);
  } else if (messageId) {
    await editMsg(chatId, messageId, text, inline);
  } else {
    await sendMsg(chatId, text, { inline });
  }
}

const TOPUP_PAGE_SIZE = 8;

async function handleTopupPackagesPage(
  chatId: number | string,
  page: number,
  messageId?: number
): Promise<void> {
  await connectDB();
  const games = await Game.find({ isActive: true, checkoutSupported: { $ne: false } })
    .select("name slug supplier supplierGameCode")
    .sort({ sortOrder: 1, name: 1 })
    .lean();
  const gameBySlug = new Map(games.map((game) => [game.slug, game]));
  const filter = {
    gameSlug: { $in: games.map((game) => game.slug) },
    isActive: { $ne: false },
    supplierAvailable: { $ne: false },
    sellingPrice: { $gt: 0 },
  };
  const total = await GamePackage.countDocuments(filter);
  if (!total) {
    const text = "No top-up packages are available right now. Open the store to browse the catalogue.";
    const inline: InlineRow[] = [[{ text: "Open Store", web_app: { url: STORE_URL } }]];
    if (messageId) await editMsg(chatId, messageId, text, inline);
    else await sendMsg(chatId, text, { inline });
    return;
  }

  const totalPages = Math.ceil(total / TOPUP_PAGE_SIZE);
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const packages = await GamePackage.find(filter)
    .select("gameSlug name sellingPrice sortOrder")
    .sort({ gameSlug: 1, sortOrder: 1, sellingPrice: 1 })
    .skip(safePage * TOPUP_PAGE_SIZE)
    .limit(TOPUP_PAGE_SIZE)
    .lean();

  const inline: InlineRow[] = packages.flatMap((pkg) => {
    const game = gameBySlug.get(pkg.gameSlug);
    if (!game || typeof pkg.sellingPrice !== "number") return [];
    const supplier = game.supplier || "webbuilder";
    const code = game.supplierGameCode || game.slug;
    const label = `${game.name} · ${pkg.name} — $${pkg.sellingPrice.toFixed(2)}`;
    return [[{
      text: label.slice(0, 64),
      web_app: { url: `${STORE_URL}/games/${supplier}/${code}` },
    }]];
  });

  const navigation: { text: string; callback_data: string }[] = [];
  if (safePage > 0) navigation.push({ text: "‹ Previous", callback_data: `tp:${safePage - 1}` });
  if (safePage + 1 < totalPages) navigation.push({ text: "Next ›", callback_data: `tp:${safePage + 1}` });
  if (navigation.length) inline.push(navigation);
  inline.push([{ text: "Open Full Store", web_app: { url: STORE_URL } }]);

  const text = `<b>Top-Up Packages</b>\n${total} available · Page ${safePage + 1}/${totalPages}\nChoose a package to open its game page and complete checkout.`;
  if (messageId) await editMsg(chatId, messageId, text, inline);
  else await sendMsg(chatId, text, { inline });
}

// ─── LaraStock: Product detail ───────────────────────────────────────────────

async function handleViewProduct(
  chatId: number | string,
  messageId: number | undefined,
  productId: string,
  photoMessage = false
): Promise<void> {
  const products = await getCachedProducts();
  const p = products.find((x) => x.id === productId);

  if (!p) {
    const unavailable = _lsCacheFetchFailed
      ? "Product details couldn't load right now. Please try again in a moment."
      : "This product may be out of date. Open the list and choose another item.";
    const inline: InlineRow[] = [[{ text: _lsCacheFetchFailed ? "Try again" : "Back to products", callback_data: "ls:0" }]];
    if (messageId) await editMsg(chatId, messageId, unavailable, inline, photoMessage);
    else await sendMsg(chatId, unavailable, { inline });
    return;
  }

  const delivery = p.is_manual ? "🤝 Admin ផ្ញើជូន" : "⚡ ភ្លាមៗ";
  const price = productPrice(p);
  const stock = formatStock(p);
  const desc = cleanProductDescription(p.desc_en || p.desc_ar || "");
  const shortDesc = desc.length > 350 ? desc.slice(0, 347) + "…" : desc;

  const text = [
    `${productIcon(productDisplayName(p))} <b>${escapeTelegramHtml(productDisplayName(p))}</b>`,
    shortDesc ? `\n${escapeTelegramHtml(shortDesc)}` : "",
    "",
    `💰 តម្លៃ: <b>$${price.toFixed(2)}</b>`,
    `📦 ស្តុក: <b>${escapeTelegramHtml(stock)}</b>`,
    `🚚 ដឹកជញ្ជូន: <b>${delivery}</b>`,
  ]
    .filter((l) => l !== undefined)
    .join("\n");

  const inStock = isProductInStock(p);
  const inline: InlineRow[] = [];
  if (inStock) {
    inline.push([{ text: "🛒 ទិញឥឡូវ", callback_data: `lb:${productId}` }]);
  } else {
    inline.push([{ text: "🚫 អស់ស្តុក", callback_data: `lv:${productId}` }]);
  }
  inline.push([{ text: "‹ ត្រឡប់ក្រោយ", callback_data: "ls:0" }]);

  if (p.imageUrl && await sendProductPhoto(chatId, p.imageUrl, text, inline)) {
    if (messageId) {
      await tgCall("deleteMessage", { chat_id: chatId, message_id: messageId });
      photoMessageIds.delete(`${chatId}:${messageId}`);
    }
  } else if (messageId) {
    await editMsg(chatId, messageId, text, inline, photoMessage);
  } else {
    await sendMsg(chatId, text, { inline });
  }
}

// ─── LaraStock: Buy confirmation ─────────────────────────────────────────────

async function handleBuyConfirm(
  chatId: number | string,
  messageId: number,
  productId: string,
  photoMessage = false
): Promise<void> {
  const products = await getCachedProducts();
  const p = products.find((x) => x.id === productId);

  if (!p || !isProductInStock(p)) {
    await editMsg(chatId, messageId, "❌ សូមអភ័យទោស ទំនិញនេះអស់ស្តុកហើយ។", [
      [{ text: "‹ ត្រឡប់ក្រោយ", callback_data: "ls:0" }],
    ]);
    return;
  }

  const price = productPrice(p);
  const name = productDisplayName(p);
  const delivery = p.is_manual ? "🤝 Admin ផ្ញើជូន" : "⚡ ភ្លាមៗ";

  const text = [
    `🛒 <b>បញ្ជាក់ការទិញ</b>`,
    "",
    `📦 <b>${escapeTelegramHtml(name)}</b>`,
    `💰 តម្លៃ: <b>$${price.toFixed(2)}</b>`,
    `🚚 ដឹកជញ្ជូន: <b>${delivery}</b>`,
  ].join("\n");

  await editMsg(chatId, messageId, text, [
    [
      { text: "✅ បញ្ជាក់", callback_data: `lbc:${productId}` },
      { text: "❌ បោះបង់", callback_data: `lv:${productId}` },
    ],
  ]);
}

// ─── LaraStock: Execute purchase ─────────────────────────────────────────────

async function handleExecutePurchase(
  chatId: number | string,
  messageId: number,
  productId: string,
  user: { id: number; username?: string; first_name?: string; last_name?: string },
  photoMessage = false
): Promise<void> {
  const products = await getCachedProducts();
  const p = products.find((x) => x.id === productId);

  if (!p || !isProductInStock(p)) {
    await editMsg(chatId, messageId, "❌ ទំនិញនេះមិនមានទៀតទេ។", [
      [{ text: "‹ ត្រឡប់ក្រោយ", callback_data: "ls:0" }],
    ]);
    return;
  }

  await editMsg(chatId, messageId, "⏳ <b>កំពុងបង្កើត QR សម្រាប់បង់ប្រាក់…</b>");

  const buyerInfo = user.username
    ? `@${user.username}`
    : [user.first_name, user.last_name].filter(Boolean).join(" ") || String(user.id);
  let orderRef: string | undefined;

  try {
    const name = productDisplayName(p);
    const price = productPrice(p);
    const supplierBalance = await getLarastockBalance();
    if (supplierBalance === null || supplierBalance < price) {
      await editMsg(chatId, messageId, "❌ ទំនិញនេះមិនទាន់អាចទិញបានទេ។ សូមទាក់ទង Admin។", [
        [{ text: "💬 ទាក់ទង Admin", url: SUPPORT_URL }],
        [{ text: "‹ ត្រឡប់ក្រោយ", callback_data: `lv:${productId}` }],
      ]);
      await notifyAdmin([
        "⚠️ <b>Voucher checkout paused</b>",
        `Product: ${escapeTelegramHtml(name)}`,
        `Required supplier balance: $${price.toFixed(2)}`,
        supplierBalance === null ? "LaraStock balance could not be verified." : `Current balance is below the product price.`,
      ].join("\n"));
      return;
    }
    orderRef = `TG-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    await connectDB();
    const collection = mongoose.connection.db?.collection("larastock_orders");
    if (!collection) throw new Error("Database connection is not ready");
    await collection.insertOne({
      telegramOrderRef: orderRef,
      chatId,
      telegramUserId: user.id,
      buyerInfo,
      productId,
      productName: name,
      price,
      status: "creating_payment",
      paymentStatus: "PENDING",
      delivered: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const qr = await generateVngZz2Qr({
      amount: price,
      currency: "USD",
      orderNumber: orderRef,
      idempotencyKey: `telegram-voucher:${orderRef}`,
      metadata: { productId, productName: name, telegramUserId: user.id },
    });
    await collection.updateOne(
      { telegramOrderRef: orderRef },
      {
        $set: {
          status: "pending_payment",
          transactionId: qr.transactionId,
          paymentExpiresAt: new Date(Date.now() + qr.expireInSec * 1000),
          updatedAt: new Date(),
        },
      }
    );

    const caption = [
      `💳 <b>បង់ប្រាក់សម្រាប់ Order</b>`,
      `📦 ${escapeTelegramHtml(name)}`,
      `💰 <b>$${price.toFixed(2)} USD</b>`,
      `🆔 <code>${escapeTelegramHtml(orderRef)}</code>`,
      "",
      "ស្កេន QR ខាងលើដើម្បីបង់ប្រាក់។ កូដនឹងផ្ញើមក Telegram នេះ បន្ទាប់ពីការបង់ប្រាក់ត្រូវបានបញ្ជាក់។",
    ].join("\n");
    const photoSent = await sendPaymentQr(chatId, caption, qr);
    if (!photoSent && qr.payUrl?.startsWith("https://")) {
      await sendMsg(chatId, `${caption}\n\nQR មិនអាចបង្ហាញបាន។ សូមបើកតំណបង់ប្រាក់៖`, {
        inline: [[{ text: "🏦 បើកការបង់ប្រាក់", url: qr.payUrl }], [{ text: "💬 ទាក់ទង Admin", url: SUPPORT_URL }]],
      });
    } else if (!photoSent) {
      await collection.updateOne(
        { telegramOrderRef: orderRef, status: "pending_payment" },
        { $set: { status: "payment_delivery_failed", updatedAt: new Date() } }
      );
      await editMsg(chatId, messageId, "❌ មិនអាចបង្ហាញ QR បានទេ។ សូមទាក់ទង Admin មុនបង់ប្រាក់។", [
        [{ text: "💬 ទាក់ទង Admin", url: SUPPORT_URL }],
      ]);
      return;
    }
    await editMsg(chatId, messageId, `✅ QR សម្រាប់បង់ប្រាក់ត្រូវបានបង្កើត។ Order <code>${escapeTelegramHtml(orderRef)}</code>`);
    await notifyAdmin([
      "🧾 <b>Telegram Voucher Payment Pending</b>",
      `Product: ${escapeTelegramHtml(name)}`,
      `Buyer: ${escapeTelegramHtml(buyerInfo)} (ID: ${user.id})`,
      `Amount: $${price.toFixed(2)} USD`,
      `Order: ${escapeTelegramHtml(orderRef)}`,
    ].join("\n"));
  } catch (err) {
    console.error("[Telegram Voucher Checkout]", err instanceof Error ? err.name : "UnknownError");
    if (orderRef) {
      await mongoose.connection.db?.collection("larastock_orders").updateOne(
        { telegramOrderRef: orderRef, status: "creating_payment" },
        { $set: { status: "payment_creation_failed", updatedAt: new Date() } }
      ).catch(() => {});
    }
    await editMsg(chatId, messageId, "❌ មិនអាចបង្កើត QR បង់ប្រាក់បានទេ។ សូមព្យាយាមម្ដងទៀត ឬទាក់ទង Admin។", [
      [{ text: "💬 ជំនួយ", url: SUPPORT_URL }],
      [{ text: "‹ ត្រឡប់ក្រោយ", callback_data: "ls:0" }],
    ]);
  }
}

// ─── Callback query dispatcher ───────────────────────────────────────────────

async function handleCallbackQuery(cq: {
  id: string;
  data?: string;
  from: { id: number; username?: string; first_name?: string; last_name?: string };
  message?: { chat: { id: number }; message_id: number; photo?: unknown[] };
}): Promise<void> {
  const data = cq.data ?? "";
  const chatId = cq.message?.chat.id;
  const msgId = cq.message?.message_id;
  const photoMessage = Boolean(cq.message?.photo?.length);
  if (photoMessage && chatId && msgId) {
    const key = `${chatId}:${msgId}`;
    photoMessageIds.add(key);
    if (photoMessageIds.size > 2000) photoMessageIds.delete(photoMessageIds.values().next().value!);
  }

  if (!chatId || !msgId) {
    await answerCB(cq.id);
    return;
  }

  // ls:PAGE — Vouchers product list
  if (data.startsWith("ls:")) {
    await answerCB(cq.id);
    const page = Math.max(0, parseInt(data.slice(3), 10) || 0);
    await handleVouchersPage(chatId, page, msgId, photoMessage);
    return;
  }

  // tp:PAGE — website game top-up packages
  if (data.startsWith("tp:")) {
    await answerCB(cq.id);
    const page = Math.max(0, parseInt(data.slice(3), 10) || 0);
    await handleTopupPackagesPage(chatId, page, msgId);
    return;
  }

  // lv:PRODUCT_ID — View product detail
  if (data.startsWith("lv:")) {
    await answerCB(cq.id);
    const productId = data.slice(3);
    await handleViewProduct(chatId, msgId, productId, photoMessage);
    return;
  }

  // lb:PRODUCT_ID — Buy (show confirmation)
  if (data.startsWith("lb:")) {
    await answerCB(cq.id);
    const productId = data.slice(3);
    await handleBuyConfirm(chatId, msgId, productId, photoMessage);
    return;
  }

  // lbc:PRODUCT_ID — Confirm buy (execute purchase)
  if (data.startsWith("lbc:")) {
    const claimed = await claimVoucherCheckout(chatId, msgId, cq.from.id);
    if (!claimed) {
      await answerCB(cq.id, "This checkout has already been started.");
      return;
    }
    await answerCB(cq.id, "Processing…");
    const productId = data.slice(4);
    await handleExecutePurchase(chatId, msgId, productId, cq.from, photoMessage);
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
    if (process.env.NODE_ENV === "production" && !configuredSecret) {
      console.error("[Telegram Webhook] TELEGRAM_WEBHOOK_SECRET is required in production.");
      return NextResponse.json({ ok: false, error: "Webhook secret is not configured" }, { status: 503 });
    }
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
      try {
        await handleCallbackQuery(update.callback_query);
      } catch (error) {
        console.error("[Telegram Callback] Product action failed:", error instanceof Error ? error.name : "UnknownError");
        const callback = update.callback_query as { message?: { chat?: { id?: number } } };
        const chatId = callback.message?.chat?.id;
        if (chatId) {
          await sendMsg(chatId, "I couldn't load that product right now. Please try again.", {
            inline: [[{ text: "Open products", callback_data: "ls:0" }]],
          });
        }
      }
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
            `🎮 Game Top-Up · 🛍️ Products`,
            `💡 24/7 — ABA KHQR payment`,
            "",
            `👇 Tap below to open the store or browse products:`,
          ].join("\n"),
          {
            inline: [
              [
                { text: "🎮 Games", url: STORE_URL, style: "primary" },
                { text: "🛍️ Products", url: STORE_URL },
              ],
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

    const productStart = rawText.match(/^\/start(?:@\w+)?\s+product_([a-z0-9_-]{1,56})$/i);
    if (productStart) {
      const productId = Buffer.from(productStart[1], "base64url").toString("utf8");
      await handleViewProduct(chatId, undefined, productId);
      return NextResponse.json({ ok: true });
    }

    // /start · /menu · /shop
    if (lower.startsWith("/start") || lower.startsWith("/menu") || lower.startsWith("/shop")) {
      await sendMsg(
        chatId,
        [
          `🌸 <b>Asura Store</b>`,
          `សួស្តី <b>${firstName}</b>! 👋`,
          "",
          `🎮 ទិញពេជ្រហ្គេម · 🛍️ Products`,
          `⚡ លឿន 24/7 តាម ABA KHQR`,
        ].join("\n"),
        { replyMarkup: mainKeyboard() }
      );
      return NextResponse.json({ ok: true });
    }

    // 🎮 ហ្គេម / Games
    if (rawText === "🎮 ហ្គេម" || rawText === "🎮 Games" || lower === "games" || lower === "/games") {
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
        { text: "🛍️ មើលហ្គេមទាំងអស់", web_app: { url: STORE_URL }, style: "primary" },
      ]);

      await sendMsg(
        chatId,
        `🎮 <b>ជ្រើសរើសហ្គេម៖</b>`,
        { inline: gameButtons }
      );
      return NextResponse.json({ ok: true });
    }

    if (rawText === "📦 Top-Up Packages" || lower === "top-up packages" || lower === "/topups") {
      await handleTopupPackagesPage(chatId, 0);
      return NextResponse.json({ ok: true });
    }

    // 🎁 Vouchers — LaraStock
    if (rawText === "🛍️ Products" || lower === "product" || lower === "/product" || lower === "vouchers" || lower === "/vouchers") {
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
          `💡 Browse products or top up games anytime — no account registration needed.`,
        ].join("\n"),
        {
          inline: [
            [{ text: "🛍️ Open Store", web_app: { url: STORE_URL }, style: "success" }],
            [{ text: "🛍️ Browse Products", callback_data: "ls:0" }],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // 📦 Order / 🗒️ Orders / /orders / /track
    if (
      rawText === "📦 Order" ||
      rawText === "🗒️ Orders" ||
      lower === "orders" ||
      lower === "/orders" ||
      lower === "/track"
    ) {
      await sendMsg(
        chatId,
        [
          `📦 <b>ឆែកស្ថានភាព Order</b>`,
          `ផ្ញើលេខកូដ Order មកទីនេះ (ឧ. <code>ASURA-123456</code>)`,
        ].join("\n"),
        {
          inline: [
            [{ text: "📦 បើកទំព័រ Orders", web_app: { url: `${STORE_URL}/orders` }, style: "primary" }],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // 💬 ជំនួយ / Support
    if (rawText === "💬 ជំនួយ" || rawText === "💬 Support" || lower.startsWith("/support") || lower.startsWith("/help")) {
      await sendMsg(
        chatId,
        [
          `💬 <b>ផ្នែកជំនួយ 24/7</b>`,
          `• Admin: @Asuratopupstore`,
          `• Channel: @asura_botstore`,
        ].join("\n"),
        {
          inline: [
            [
              { text: "💬 ឆាតទៅ Admin", url: SUPPORT_URL, style: "primary" },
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
    return NextResponse.json({ ok: false, error: "Webhook processing failed" }, { status: 500 });
  }
}
