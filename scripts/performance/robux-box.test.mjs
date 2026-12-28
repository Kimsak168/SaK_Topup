import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve, join, sep } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { loadTestModules } from "../lib/load-test-module.mjs";

const require = createRequire(import.meta.url);
const temporaryRoot = resolve(".local-backups/robux-box-tests");
let mongo, fixture, base, Campaign, Checkout, Entry, Payment, Package, service, routes, dbPath;

before(async () => {
  fixture = require("../../postman/mocks/box-payment-provider/default.js");
  await new Promise((res) => fixture.listen(0, "127.0.0.1", res));
  base = `http://127.0.0.1:${fixture.address().port}`;
  await fetch(`${base}/test/reset`, { method: "POST" });

  await mkdir(temporaryRoot, { recursive: true });
  dbPath = await mkdtemp(join(temporaryRoot, "mongo-"));
  mongo = await MongoMemoryReplSet.create({
    binary: { downloadDir: resolve("node_modules/.cache/mongodb-memory-server") },
    replSet: { count: 1 },
    instanceOpts: [{ dbName: "robux_box_test", dbPath }],
  });
  await mongoose.connect(mongo.getUri(), { dbName: "robux_box_test" });

  const env = {
    NODE_ENV: "test",
    VNGZZ2_PRIMARY_API_KEY: "fixture-only",
    KHQRPAY_API_KEY: "sk_checkout_fixture", KHQRPAY_BASE_URL: base, VNGZZ2_PAYMENT_BASE_URL: base,
    VNGZZ2_GAME_BASE_URL: base,
  };
  const load = loadTestModules(
    {
      // Fixture requests have no Next.js lifecycle. Keep background polling out of teardown.
      "next/server": { ...require("next/server"), after: () => {} },
      "@/lib/mongodb": { connectDB: async () => mongoose },
      "@/lib/auth": { requireAdminAuth: async () => ({ authorized: true }) },
      "@/lib/services/telegramNotificationService": {
        sendTelegramNotification: async () => ({ ok: true }),
      },
    },
    { process: { env } }
  );

  Campaign = load("src/models/RobuxDrawCampaign").RobuxDrawCampaign;
  Checkout = load("src/models/RobuxBoxCheckout").RobuxBoxCheckout;
  Entry = load("src/models/RobuxDrawEntry").RobuxDrawEntry;
  Payment = load("src/models/Payment").Payment;
  Package = load("src/models/GamePackage").GamePackage;
  await Promise.all([Campaign.init(), Checkout.init(), Entry.init(), Payment.init(), Package.init()]);

  const skus = [
    ["roblox_send_50", "50 Robux", 0.62, 0.69],
    ["roblox_send_100", "100 Robux", 1.24, 1.59],
    ["roblox_send_500", "500 Robux", 6.2, 7.49],
    ["roblox_send_1000", "1000 Robux", 12.4, 14.99],
    ["roblox_send_2000", "2000 Robux", 24.8, 29.49],
    ["roblox_send_10000", "10000 Robux", 124.0, 145.0],
  ];
  await Package.create(
    skus.map(([code, name, buyingPrice, sellingPrice]) => ({
      gameSlug: "robux-send",
      gameCode: "robux_send",
      supplier: "vngzz2",
      supplierProductCode: code,
      name,
      buyingPrice,
      sellingPrice,
      isActive: true,
      supplierAvailable: true,
    }))
  );

  service = load("src/lib/services/robuxBoxService");
  routes = {
    availability: load("src/app/api/robux-draw/checkout/route").GET,
    create: load("src/app/api/robux-draw/checkout/route").POST,
    check: load("src/app/api/robux-draw/checkout/check/route").POST,
    draw: load("src/app/api/robux-draw/checkout/draw/route").POST,
    adminGet: load("src/app/api/admin/robux-draw/route").GET,
    adminPatch: load("src/app/api/admin/robux-draw/route").PATCH,
  };
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (dbPath && resolve(dbPath).startsWith(temporaryRoot + sep)) {
    await rm(dbPath, { recursive: true, force: true });
  }
  if (fixture) await new Promise((res) => fixture.close(res));
});

const token = () => randomBytes(32).toString("hex");

async function call(route, body) {
  const response = await routes[route](
    new Request(`http://localhost/api/robux-draw/checkout/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  return { status: response.status, data: await response.json() };
}

test("Robux Normal ($0.68) and VIP ($1.99) default public states expose all 4 rewards", async () => {
  const stdRes = await routes.availability(new Request("http://localhost/api/robux-draw/checkout?boxType=standard"));
  const std = await stdRes.json();
  assert.equal(stdRes.status, 200);
  assert.equal(std.isOpen, true);
  assert.equal(std.price, 0.68);
  assert.deepEqual(
    std.rewards.map((r) => [r.key, r.probability]),
    [
      ["robux-50", 100],
      ["robux-100", 0],
      ["robux-500", 0],
      ["robux-1000", 0],
    ]
  );

  const vipRes = await routes.availability(new Request("http://localhost/api/robux-draw/checkout?boxType=vip"));
  const vip = await vipRes.json();
  assert.equal(vipRes.status, 200);
  assert.equal(vip.isOpen, true);
  assert.equal(vip.price, 1.99);
  assert.deepEqual(
    vip.rewards.map((r) => [r.key, r.probability]),
    [
      ["robux-100", 100],
      ["robux-500", 0],
      ["robux-2000", 0],
      ["robux-10000", 0],
    ]
  );
});

test("Normal ($0.68) & VIP ($1.99) checkout verifies Roblox Username, enforces payment, and delivers via robux_send", async () => {
  // Invalid Roblox username rejected
  assert.equal((await call("create", { playerId: "ab", checkoutToken: token(), boxType: "standard" })).status, 400);
  assert.equal((await call("create", { playerId: "bad user!", checkoutToken: token(), boxType: "standard" })).status, 400);

  // Normal box ($0.68)
  const stdToken = token();
  const createdStd = await call("create", { playerId: "Saksuuu_KH", checkoutToken: stdToken, boxType: "standard" });
  assert.equal(createdStd.status, 201);
  assert.equal(createdStd.data.price, 0.68);
  assert.equal(createdStd.data.payment.amount, 0.68);
  assert.equal(createdStd.data.entry, null);
  assert.equal((await call("draw", { checkoutToken: stdToken })).status, 402);

  // Cannot reuse token for another username or boxType
  assert.equal((await call("create", { playerId: "OtherUser", checkoutToken: stdToken, boxType: "standard" })).status, 409);
  assert.equal((await call("create", { playerId: "Saksuuu_KH", checkoutToken: stdToken, boxType: "vip" })).status, 409);

  // Settle Normal payment and open box
  const stdDoc = await service.findRobuxBox(stdToken);
  await fetch(`${base}/test/payment`, {
    method: "POST",
    body: JSON.stringify({ transactionId: stdDoc.transactionId, state: "PAID" }),
  });
  const checkedStd = await call("check", { checkoutToken: stdToken });
  assert.equal(checkedStd.data.isPaid, true);

  const drawnStd = await call("draw", { checkoutToken: stdToken });
  assert.equal(drawnStd.status, 200);
  assert.equal(drawnStd.data.entry.rewardKey, "robux-50");
  assert.equal(drawnStd.data.entry.deliveryStatus, "delivered");

  // Re-calling draw returns same entry idempotently
  const drawnStdAgain = await call("draw", { checkoutToken: stdToken });
  assert.equal(drawnStdAgain.data.entry.id, drawnStd.data.entry.id);

  // VIP box ($1.99)
  const vipToken = token();
  const createdVip = await call("create", { playerId: "Roblox_VIP99", checkoutToken: vipToken, boxType: "vip" });
  assert.equal(createdVip.status, 201);
  assert.equal(createdVip.data.price, 1.99);
  const vipDoc = await service.findRobuxBox(vipToken);
  await fetch(`${base}/test/payment`, {
    method: "POST",
    body: JSON.stringify({ transactionId: vipDoc.transactionId, state: "PAID" }),
  });
  const drawnVip = await call("draw", { checkoutToken: vipToken });
  assert.equal(drawnVip.status, 200);
  assert.equal(drawnVip.data.entry.rewardKey, "robux-100");
  assert.equal(drawnVip.data.entry.deliveryStatus, "delivered");

  const providerState = await (await fetch(`${base}/test/state`)).json();
  assert.equal(providerState.deliveries.length, 2);
  assert.equal(providerState.deliveries[0].product_code, "roblox_send_50");
  assert.equal(providerState.deliveries[0].game_user_id, "Saksuuu_KH");
  assert.equal(providerState.deliveries[1].product_code, "roblox_send_100");
  assert.equal(providerState.deliveries[1].game_user_id, "Roblox_VIP99");
});

test("Admin API can customize Normal and VIP Robux reward odds", async () => {
  const patchRes = await routes.adminPatch(
    new Request("http://localhost/api/admin/robux-draw", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        boxType: "vip",
        campaignId: "robux-vip-launch",
        paidBoxEnabled: true,
        maxEntries: 5000,
        rewards: [
          { key: "robux-100", probability: 85, inventoryLimit: 0, isEnabled: true },
          { key: "robux-500", probability: 14, inventoryLimit: 50, isEnabled: true },
          { key: "robux-2000", probability: 0.9, inventoryLimit: 10, isEnabled: true },
          { key: "robux-10000", probability: 0.1, inventoryLimit: 1, isEnabled: true },
        ],
      }),
    })
  );
  const patchJson = await patchRes.json();
  assert.equal(patchRes.status, 200);
  assert.equal(patchJson.success, true);

  const vipRes = await routes.availability(new Request("http://localhost/api/robux-draw/checkout?boxType=vip"));
  const vip = await vipRes.json();
  assert.deepEqual(
    vip.rewards.map((r) => r.probability),
    [85, 14, 0.9, 0.1]
  );
});

test("ten standard boxes use the maximum allowed checkout quantity", async () => {
  const created = await call("create", { playerId: "Saksuuu_KH", checkoutToken: token(), quantity: 10 });
  assert.equal(created.status, 201);
  assert.equal(created.data.payment.amount, 6.8);
});

test("five standard boxes share one payment and retain five distinct entries on retry", async () => {
  const checkoutToken = token();
  const body = { playerId: "Saksuuu_KH", checkoutToken, quantity: 5 };
  for (const quantity of [0, 1.5, 11, "5"]) {
    assert.equal((await call("create", { ...body, quantity })).status, 400);
  }
  assert.equal((await call("create", { ...body, boxType: "unknown" })).status, 400);
  const created = await call("create", body);
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.data.payment.amount, 3.4);
  assert.equal((await call("create", { ...body, quantity: 1 })).status, 409);
  assert.equal((await call("draw", { checkoutToken })).status, 402);
  const { transactionId } = await service.findRobuxBox(checkoutToken);
  await fetch(`${base}/test/payment`, { method: "POST", body: JSON.stringify({ transactionId, state: "PAID" }) });
  const ids = [];
  for (let boxIndex = 0; boxIndex < 5; boxIndex++) {
    const drawn = await call("draw", { checkoutToken, boxIndex });
    assert.equal(drawn.status, 200, JSON.stringify(drawn));
    ids.push(drawn.data.entry.id);
    assert.deepEqual(drawn.data.entries.map(entry => entry.id), ids);
    const retry = await call("draw", { checkoutToken, boxIndex });
    assert.deepEqual(retry.data.entries.map(entry => entry.id), ids);
    const resumed = await call("check", { checkoutToken });
    assert.deepEqual(resumed.data.entries.map(entry => entry.id), ids);
  }
  assert.equal(new Set(ids).size, 5);
});
