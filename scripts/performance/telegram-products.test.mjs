import test from "node:test";
import assert from "node:assert/strict";
import { loadTestModules } from "../lib/load-test-module.mjs";

// Isolated webhook regressions: never contact Telegram, a supplier, or a payment gateway.
function setup(options = {}) {
  const calls = [];
  const claims = new Set();
  const orders = [];
  const payments = [];
  let catalogueCalls = 0;
  const state = {
    products: [product("voucher")],
    stale: false,
    balance: 3,
    ...options,
  };
  const checkoutCollection = {
    async createIndex() {},
    async insertOne(doc) {
      if (claims.has(doc.checkoutKey)) throw { code: 11000 };
      claims.add(doc.checkoutKey);
    },
    async deleteOne(doc) { claims.delete(doc.checkoutKey); },
  };
  const orderCollection = {
    async insertOne(doc) { orders.push(doc); },
    async updateOne(filter, update) {
      const order = orders.find(o => o.telegramOrderRef === filter.telegramOrderRef && (!filter.status || o.status === filter.status));
      if (order) Object.assign(order, update.$set);
    },
  };
  const load = loadTestModules({
    "next/server": { NextResponse: Response },
    mongoose: { connection: { db: { collection: name => name === "telegram_voucher_checkouts" ? checkoutCollection : orderCollection } } },
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/Order": {},
    "@/models/Game": {},
    "@/models/GamePackage": {},
    "@/lib/services/vngzzPayWayService": {
      async generateVngZz2Qr(input) {
        payments.push(input);
        if (state.paymentError) throw new Error("Payment unavailable");
        return { transactionId: "test-transaction", expireInSec: 300, payUrl: "https://payments.example/checkout" };
      },
    },
    "@/lib/larastock": {
      async fetchLarastockCatalogue() {
        catalogueCalls++;
        if (state.catalogueError) throw new Error("Supplier unavailable");
        if (state.catalogueWait) await state.catalogueWait;
        return { products: state.products, stale: state.stale };
      },
      getLarastockBalance: async () => state.balance,
      productDisplayName: p => p.name_en,
      productPrice: p => p.selling_price,
      supplierProductPrice: p => p.your_price,
      isProductInStock: p => p.stock === "unlimited" || p.stock > 0,
      formatStock: p => String(p.stock),
    },
  }, {
    process: { env: { NODE_ENV: "test", TELEGRAM_CUSTOMER_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "test-secret" } },
    console: { ...console, error() {} },
    async fetch(url, init) {
      const call = { method: url.split("/").at(-1), payload: JSON.parse(init.body) };
      calls.push(call);
      const failure = state.telegramResult?.(call);
      return Response.json(failure?.body ?? { ok: true, result: true }, { status: failure?.status ?? 200 });
    },
  });
  const route = load("src/app/api/telegram/webhook/route.ts");
  async function post(update, secret = "test-secret") {
    return route.POST(new Request("https://store.example/api/telegram/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify(update),
    }));
  }
  const callback = (data, photo = false, messageId = 42) => post({
    update_id: 100,
    callback_query: {
      id: "callback-id",
      data,
      from: { id: 7, first_name: "Buyer" },
      message: { message_id: messageId, chat: { id: 7, type: "private" }, ...(photo ? { photo: [{ file_id: "test-photo" }] } : {}) },
    },
  });
  const message = text => post({ message: { chat: { id: 7, type: "private" }, from: { id: 7 }, text } });
  return { state, calls, claims, orders, payments, callback, message, post, catalogueCalls: () => catalogueCalls };
}

function product(id, extra = {}) {
  return { id, name_en: "Voucher & gift", name_ar: "", desc_en: "<p>Instant code</p>", stock: 10, your_price: 2, selling_price: 5, is_manual: false, ...extra };
}

test("product commands stay in chat and the Products menu opens the Mini App", async () => {
  const bot = setup();
  for (const command of ["/products", "products", "/products@asura_bot", "/product", "🛍️ Products"]) {
    assert.equal((await bot.message(command)).status, 200);
    assert.equal(bot.calls.at(-1).payload.reply_markup.inline_keyboard[0][0].callback_data, "lv:voucher");
  }
  assert.equal(bot.catalogueCalls(), 1);
  await bot.message("/start");
  const productsButton = bot.calls.at(-1).payload.reply_markup.keyboard[0][1];
  assert.equal(productsButton.text, "🛍️ Products");
  assert.deepEqual(productsButton.web_app, { url: "https://www.asuratopup.store/telegram/products" });
});

test("buying from a photo edits the caption and keeps the confirmation buttons", async () => {
  const bot = setup();
  await bot.callback("lb:voucher", true);
  const edit = bot.calls.find(c => c.method === "editMessageCaption");
  assert.match(edit.payload.caption, /\$5\.00/);
  assert.equal(edit.payload.text, undefined);
  assert.equal(edit.payload.reply_markup.inline_keyboard[0][0].callback_data, "lbc:voucher:5.00");
});

test("product details return to the page containing the selected product", async () => {
  const bot = setup({ products: Array.from({ length: 10 }, (_, i) => product(String(i))) });
  await bot.callback("lv:9");
  assert.equal(bot.calls.at(-1).payload.reply_markup.inline_keyboard.at(-1)[0].callback_data, "ls:1");
});

test("a failed replacement preserves the existing product photo", async () => {
  const bot = setup({ telegramResult: c => c.method === "sendMessage" ? { body: { ok: false, description: "Unavailable" } } : undefined });
  await bot.callback("ls:0", true);
  assert.ok(bot.calls.some(c => c.method === "sendMessage"));
  assert.ok(!bot.calls.some(c => c.method === "deleteMessage"));
});

test("a rejected product image falls back to a caption with working buttons", async () => {
  const bot = setup({ products: [product("voucher", { imageUrl: "https://images.example/voucher.png" })], telegramResult: c => c.method === "sendPhoto" ? { body: { ok: false }, status: 400 } : undefined });
  await bot.callback("lv:voucher", true);
  assert.ok(bot.calls.some(c => c.method === "editMessageCaption" && c.payload.caption.includes("Voucher &amp; gift")));
  assert.ok(!bot.calls.some(c => c.method === "deleteMessage"));
});

test("unchanged edits do not send duplicate messages", async () => {
  const bot = setup({ telegramResult: c => c.method === "editMessageText" ? { status: 400, body: { ok: false, description: "Bad Request: message is not modified" } } : undefined });
  await bot.callback("ls:0");
  assert.ok(!bot.calls.some(c => c.method === "sendMessage"));
});

test("deleted or uneditable messages fall back to a new message", async () => {
  const bot = setup({ telegramResult: c => c.method === "editMessageText" ? { status: 400, body: { ok: false, description: "message to edit not found" } } : undefined });
  await bot.callback("lb:voucher");
  assert.ok(bot.calls.at(-1).payload.reply_markup.inline_keyboard[0][0].callback_data.startsWith("lbc:"));
  assert.equal(bot.calls.at(-1).method, "sendMessage");
});

test("checkout uses supplier cost for balance and retail price for payment; duplicate taps create one payment", async () => {
  const bot = setup();
  await Promise.all([bot.callback("lbc:voucher:5.00", true), bot.callback("lbc:voucher:5.00", true)]);
  assert.equal(bot.payments.length, 1);
  assert.equal(bot.payments[0].amount, 5);
  assert.equal(bot.orders.length, 1);
  assert.equal(bot.orders[0].status, "pending_payment");
  assert.equal(bot.claims.size, 1);
  assert.equal(bot.calls[0].method, "answerCallbackQuery");
  assert.ok(bot.calls.some(c => c.method === "editMessageCaption" && c.payload.caption.includes(bot.orders[0].telegramOrderRef)));
});

test("fresh stock prevents payment and a failed precheck can be retried", async () => {
  const bot = setup();
  await bot.callback("lb:voucher");
  bot.state.products = [product("voucher", { stock: 0 })];
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.payments.length, 0);
  assert.equal(bot.claims.size, 0);
  bot.state.products = [product("voucher")];
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.payments.length, 1);
});

test("a changed price requires confirmation even on a fresh server instance", async () => {
  const bot = setup({ products: [product("voucher", { selling_price: 6 })] });
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.payments.length, 0);
  assert.equal(bot.claims.size, 0);
  assert.equal(bot.calls.at(-1).payload.reply_markup.inline_keyboard[0][0].callback_data, "lbc:voucher:6.00");
});

test("saved catalogue stays browsable but cannot start a payment until refreshed", async () => {
  const bot = setup({ stale: true });
  await bot.message("/products");
  assert.match(bot.calls.at(-1).payload.text, /Showing saved products/);
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.payments.length, 0);
  assert.equal(bot.claims.size, 0);
  bot.state.stale = false;
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.payments.length, 1);
});

test("concurrent catalogue requests share a supplier fetch", async () => {
  let release;
  const bot = setup({ catalogueWait: new Promise(resolve => { release = resolve; }) });
  const requests = [bot.message("/products"), bot.message("/products")];
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bot.catalogueCalls(), 1);
  release();
  await Promise.all(requests);
});

test("failed payment creation retains deduplication and directs persisted orders to support", async () => {
  const bot = setup({ paymentError: true });
  await bot.callback("lbc:voucher:5.00");
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.payments.length, 1);
  assert.equal(bot.orders[0].status, "payment_creation_failed");
  const recovery = bot.calls.find(c => c.method === "sendMessage" && c.payload.text.includes("payment could not be confirmed"));
  assert.ok(recovery);
  assert.equal(recovery.payload.reply_markup.inline_keyboard[0][0].url, "https://t.me/Asuratopupstore");
  assert.equal(recovery.payload.reply_markup.inline_keyboard[0][0].callback_data, undefined);
});

test("failed payment delivery does not report a successfully sent QR", async () => {
  const bot = setup({ telegramResult: c => c.method === "sendMessage" ? { status: 400, body: { ok: false } } : undefined });
  await bot.callback("lbc:voucher:5.00");
  assert.equal(bot.orders[0].status, "payment_delivery_failed");
  assert.ok(!bot.calls.some(c => c.method === "editMessageText" && c.payload.text.startsWith("✅")));
});

test("unauthorized webhook requests are rejected before any bot or supplier calls", async () => {
  const bot = setup();
  assert.equal((await bot.post({ callback_query: {} }, "wrong-secret")).status, 401);
  assert.equal(bot.calls.length, 0);
  assert.equal(bot.catalogueCalls(), 0);
});
