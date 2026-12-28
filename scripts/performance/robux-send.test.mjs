import test from "node:test";
import assert from "node:assert/strict";
import { loadTestModules } from "../lib/load-test-module.mjs";

function fixture() {
  const calls = [];
  let order;
  const Order = {
    create: async data => (order = { ...data, _id: "fixture", save: async () => {} }),
    findOne: () => Object.assign(Promise.resolve(order), { lean: async () => order }),
    findOneAndUpdate: async filter => {
      assert.deepEqual([...filter.paymentStatus.$in], ["PAID", "paid"]);
      assert.equal(filter.$nor[0].robuxAutoDelivery.$ne, true);
      if (!order.robuxAutoDelivery || !filter.paymentStatus.$in.includes(order.paymentStatus) ||
          !filter.fulfillmentStatus.$in.includes(order.fulfillmentStatus)) return null;
      order.fulfillmentStatus = "processing";
      return order;
    },
    findByIdAndUpdate: async (_, update) => Object.assign(order, update.$set),
  };
  const load = loadTestModules({
    "next/server": { NextResponse: Response, after: () => {} },
    "@/models/Order": { Order },
    "@/models/Payment": { Payment: { updateOne: async () => {} } },
    "@/models/Game": { Game: { findOne: () => ({ lean: async () => ({ name: "Robux Send" }) }) } },
    "@/models/GamePackage": { GamePackage: { findOne: filter => ({ lean: async () => ({
      supplierProductCode: filter.supplierProductCode, name: "Robux", sellingPrice: 1, isActive: true,
    }) }) } },
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/lib/services/vngzzPayWayService": {
      isVngZz2Configured: () => true,
      generateVngZz2Qr: async () => { calls.push("qr"); return { transactionId: "fixture", qrString: "test" }; },
    },
    "@/lib/services/serverPaymentWatcher": {},
    "@/lib/services/telegramNotificationService": {},
    "@/lib/services/telegramOutboxService": { dispatchOrderNotifications: async () => {} },
    "@/lib/suppliers/webbuilder": {}, "@/lib/suppliers/g2bulk": {},
  }, {
    process: { env: { VNGZZ2_GAME_API_KEY: "fixture-key", VNGZZ2_GAME_BASE_URL: "http://localhost" } },
    fetch: async (url, options) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/products")) return Response.json({ game: { game_code: "robux_send" },
        products: [{ product_code: "roblox_send_50", name: "50 Robux", price: 0.5 }] });
      if (path.endsWith("/create_order")) {
        calls.push(JSON.parse(options.body));
        return Response.json({ data: { status: "pending", id: "provider" } });
      }
      assert.ok(path.endsWith("/check_order"));
      return Response.json({ data: { status: "completed", id: "provider" } });
    },
  });
  const { POST } = load("src/app/api/payment/vngzz2/create/route");
  const service = load("src/lib/services/fulfillmentService");
  return { calls, service, current: () => order, checkout: (sku, slug = "robux-send") => POST(new Request("http://localhost", {
    method: "POST", body: JSON.stringify({ supplier: "vngzz2", gameSlug: slug, playerId: "FixturePlayer", supplierProductCode: sku }),
  })) };
}

test("Unavailable Robux amounts never create payment codes", async () => {
  const f = fixture();
  assert.equal((await f.checkout("roblox_send_1500")).status, 400);
  assert.deepEqual(f.calls, []);
});

test("New Robux order submits only once after payment with the exact supplier fields", async () => {
  const f = fixture();
  assert.equal((await f.checkout("roblox_send_50")).status, 200);
  const order = f.current();
  const ref = order.orderNumber;
  await f.service.triggerAutomaticFulfillment(ref);
  assert.deepEqual(f.calls, ["qr"]);
  order.paymentStatus = "PAID";
  await Promise.all([f.service.triggerAutomaticFulfillment(ref), f.service.triggerAutomaticFulfillment(ref)]);
  assert.deepEqual(f.calls, ["qr", { product_code: "roblox_send_50", game_user_id: "FixturePlayer", reference: ref }]);
  assert.equal((await f.service.reconcileSupplierFulfillment(ref)).fulfillmentStatus, "completed");
});

test("Synced Robux Send slug checks stock and submits after payment", async () => {
  const f = fixture();
  const slug = "vngzz2-robux-send";
  assert.equal((await f.checkout("roblox_send_1500", slug)).status, 400);
  assert.equal((await f.checkout("roblox_send_50", slug)).status, 200);
  const order = f.current();
  assert.equal(order.robuxAutoDelivery, true);
  order.paymentStatus = "PAID";
  await f.service.triggerAutomaticFulfillment(order.orderNumber);
  assert.deepEqual(f.calls, ["qr", { product_code: "roblox_send_50", game_user_id: "FixturePlayer", reference: order.orderNumber }]);
});

test("Pre-rollout Robux orders cannot be submitted or retried", async () => {
  const f = fixture();
  await f.checkout("roblox_send_50");
  const order = f.current();
  delete order.robuxAutoDelivery;
  order.paymentStatus = "PAID";
  await f.service.triggerAutomaticFulfillment(order.orderNumber);
  order.fulfillmentStatus = "processing";
  order.lastSupplierStatus = "INSUFFICIENT_BALANCE";
  await f.service.reconcileSupplierFulfillment(order.orderNumber);
  assert.deepEqual(f.calls, ["qr"]);
});
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

test("MongoDB claims only the new paid Robux order under concurrent callbacks", async () => {
  const db = await MongoMemoryServer.create();
  const conn = await mongoose.createConnection(db.getUri()).asPromise();
  try {
    const Order = conn.model("Order", new mongoose.Schema({
      orderNumber: String, gameSlug: String, supplier: String, paymentStatus: String,
      supplierProductCode: String, fulfillmentStatus: String, robuxAutoDelivery: Boolean,
      playerId: String, supplierOrderId: String,
    }));
    const base = { supplier: "vngzz2", gameSlug: "robux-send", playerId: "FixturePlayer",
      supplierProductCode: "roblox_send_50", paymentStatus: "PAID", fulfillmentStatus: "NOT_STARTED" };
    await Order.create([
      { ...base, orderNumber: "OLD" },
      { ...base, orderNumber: "NEW", robuxAutoDelivery: true },
      { ...base, orderNumber: "UNPAID", robuxAutoDelivery: true, paymentStatus: "PENDING" },
    ]);
    const sent = [];
    const service = loadTestModules({
      "@/lib/mongodb": { connectDB: async () => {} }, "@/models/Order": { Order },
      "@/lib/suppliers/webbuilder": {}, "@/lib/suppliers/g2bulk": {},
      "@/lib/services/telegramNotificationService": {},
      "@/lib/services/telegramOutboxService": { dispatchOrderNotifications: async () => {} },
      "@/lib/suppliers/vngzz2": { createVngzzOrder: async ({ reference }) => {
        sent.push(reference);
        return { id: "fixture", supplierStatus: "pending" };
      } },
    })("src/lib/services/fulfillmentService");
    await Promise.all(["OLD", "NEW", "NEW", "UNPAID", "OLD"].map(id => service.triggerAutomaticFulfillment(id)));
    assert.deepEqual(sent, ["NEW"]);
    assert.equal(await Order.countDocuments({ fulfillmentStatus: "NOT_STARTED" }), 2);
  } finally {
    await conn.close();
    await db.stop();
  }
});
