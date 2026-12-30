import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve, join, sep } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { loadTestModules } from "../lib/load-test-module.mjs";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
let mongo, fixture, base, Campaign, Checkout, Entry, Payment, service, reconcileRecentBoxCheckoutsBatch, routes, providerEnv, dbPath;
let forcedRoll;
const temporaryRoot = resolve(".local-backups/free-fire-box-tests");
before(async () => {
  if (process.env.BOX_SIMULATION_URL) {
    base = process.env.BOX_SIMULATION_URL;
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/providers$/);
    await fetch(`${base}/test/reset`, { method: "POST" });
  } else {
    fixture = require("../../postman/mocks/box-payment-provider/default.js");
    await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${fixture.address().port}`;
  }
  await mkdir(temporaryRoot, { recursive: true });
  dbPath = await mkdtemp(join(temporaryRoot, "mongo-"));
  mongo = await MongoMemoryReplSet.create({ binary: { downloadDir: resolve("node_modules/.cache/mongodb-memory-server") }, replSet: { count: 1 }, instanceOpts: [{ dbName: "free_fire_box_test", dbPath }] });
  await mongoose.connect(mongo.getUri(), { dbName: "free_fire_box_test" });
  const env = { NODE_ENV: "test", VNGZZ2_PRIMARY_API_KEY: "fixture-key", KHQRPAY_API_KEY: "sk_checkout_fixture", KHQRPAY_BASE_URL: base, VNGZZ2_PAYMENT_BASE_URL: base, WEBBUILDER_API_KEY: "fixture-key", WEBBUILDER_BASE_URL: base };
  providerEnv = env;
  const cryptoModule = require("node:crypto");
  const load = loadTestModules({
    crypto: { ...cryptoModule, randomInt: (...args) => forcedRoll ?? cryptoModule.randomInt(...args) },
    "next/server": { ...require("next/server"), after: () => {} },
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "@/lib/auth": { requireAdminAuth: async () => ({ authorized: true }) },
  }, { process: { env } });
  Campaign = load("src/models/FreeFireDrawCampaign").FreeFireDrawCampaign;
  Checkout = load("src/models/FreeFireBoxCheckout").FreeFireBoxCheckout;
  Entry = load("src/models/FreeFireDrawEntry").FreeFireDrawEntry;
  Payment = load("src/models/Payment").Payment;
  const Package = load("src/models/GamePackage").GamePackage;
  await Promise.all([Campaign.init(), Checkout.init(), Entry.init(), Payment.init(), Package.init()]);
  await Package.create(["Weekly Lite x2", "100 Diamonds", "25 Diamonds"].map((name, index) => ({ gameSlug: "free-fire-khsgmy", gameCode: "freefire_khsgmy", supplier: "webbuilder", supplierProductCode: "lite-fixture-" + index, name, sellingPrice: 1, isActive: true, supplierAvailable: true })));
  const keys = ["weekly", "weekly-lite", "monthly", "3-in-1"];
  await Package.create(keys.map((key, index) => ({ gameSlug: "free-fire-khsgmy", gameCode: "freefire_khsgmy", supplier: "webbuilder", supplierProductCode: key, name: ["Weekly", "Weekly Lite", "Monthly", "3 in 1"][index], sellingPrice: 1, isActive: true, supplierAvailable: true })));
  await Campaign.create({ key: "free-fire", campaignId: "fixture-paid-box", isEnabled: false, maxEntries: 100, entriesIssued: 0, rewards: keys.map((key) => ({ key, label: key, supplierProductCode: key, probability: 25, inventoryLimit: 100, awardedCount: 0, isEnabled: true })) });
  service = load("src/lib/services/freeFireBoxService");
  ({ reconcileRecentBoxCheckoutsBatch } = load("src/lib/services/boxPaymentReconciler"));
  routes = {
    webhook: load("src/app/api/webhooks/khqrpay/route").POST,
    create: load("src/app/api/free-fire-draw/checkout/route").POST,
    availability: load("src/app/api/free-fire-draw/checkout/route").GET,
    check: load("src/app/api/free-fire-draw/checkout/check/route").POST,
    draw: load("src/app/api/free-fire-draw/checkout/draw/route").POST,
    adminPatch: load("src/app/api/admin/free-fire-draw/route").PATCH,
  };
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (dbPath && resolve(dbPath).startsWith(temporaryRoot + sep)) await rm(dbPath, { recursive: true, force: true });
  if (fixture) await new Promise((resolve) => fixture.close(resolve));
});

const token = () => randomBytes(32).toString("hex");
async function call(route, body) {
  const response = await routes[route](new Request(`http://localhost/api/free-fire-draw/checkout/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() };
}
async function updatePayment(checkoutToken, change) {
  const checkout = await service.findFreeFireBox(checkoutToken);
  await fetch(`${base}/test/payment`, { method: "POST", body: JSON.stringify({ transactionId: checkout.transactionId, ...change }) });
}
async function create(checkoutToken = token(), playerId = "12345678") {
  const result = await call("create", { playerId, checkoutToken, amount: 0.01, rewardKey: "monthly" });
  assert.ok([200, 201].includes(result.status), JSON.stringify(result));
  return { checkoutToken, ...result.data };
}

test("spin and free-spin share one paid-order claim and wallet credit", async () => {
  const load = loadTestModules({
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "@/lib/services/telegramNotificationService": { sendTelegramNotification: async () => {} },
  });
  const { Order } = load("src/models/Order");
  const { RewardWallet } = load("src/models/RewardWallet");
  await Promise.all([Order.init(), RewardWallet.init()]);
  const orderNumber = "PAID-SPIN-FIXTURE";
  await Order.collection.insertOne({ orderNumber, amount: 1, paymentStatus: "PENDING" });
  const submit = async route => {
    const { POST } = load("src/app/api/lucky-draw/" + route + "/route");
    const response = await POST(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ orderNumber }) }));
    return response.json();
  };
  assert.equal((await submit("free-spin")).success, false);
  await Order.collection.updateOne({ orderNumber }, { $set: { paymentStatus: "PAID" } });
  const results = await Promise.all([submit("spin"), submit("free-spin")]);
  assert.equal(results.filter(result => result.success).length, 1);
  assert.equal(results.filter(result => result.alreadySpun).length, 1);
  assert.deepEqual(results[0].prize, results[1].prize);
  const wallet = await RewardWallet.findOne({ identifier: orderNumber }).orFail();
  assert.equal(wallet.transactions.filter(tx => tx.type === "EARN_ORDER").length, 1);
  assert.equal(wallet.vouchers.length, 1);
});

test("paid checkout is available with the free promotion disabled, including older campaign documents", async () => {
  await Campaign.collection.updateOne({}, { $unset: { paidBoxEnabled: "" } });
  const response = await routes.availability();
  const state = await response.json();
  assert.equal(response.status, 200);
  assert.equal(state.isOpen, true);
  assert.equal(state.price, 0.69);
  assert.equal(state.notice, null);
  assert.equal(state.rewards.length, 4);
  assert.equal((await Campaign.findOne()).isEnabled, false);
  assert.equal(await Checkout.countDocuments(), 0);
});

test("paid pause and unavailable rewards block payment independently of free promotion", async () => {
  await Campaign.updateOne({}, { $set: { isEnabled: true, paidBoxEnabled: false } });
  let state = await (await routes.availability()).json();
  assert.equal(state.isOpen, false);
  assert.match(state.notice, /paused/);
  assert.equal((await call("create", { playerId: "12345678", checkoutToken: token() })).status, 503);
  assert.equal(await Checkout.countDocuments(), 0);
  await Campaign.updateOne({}, { $set: { isEnabled: false, paidBoxEnabled: true, "rewards.0.isEnabled": false } });
  state = await (await routes.availability()).json();
  assert.equal(state.isOpen, false);
  assert.match(state.notice, /all four/);
  assert.equal((await call("create", { playerId: "12345678", checkoutToken: token() })).status, 503);
  await Campaign.updateOne({}, { $set: { "rewards.0.isEnabled": true } });
});

test("administrators can pause paid boxes; existing callers preserve that setting", async () => {
  const campaign = await Campaign.findOne();
  const settings = { campaignId: campaign.campaignId, isEnabled: false, maxEntries: 100, rewards: campaign.rewards.map((reward) => ({ key: reward.key, productCode: reward.supplierProductCode, probability: reward.probability, inventoryLimit: reward.inventoryLimit, isEnabled: true })) };
  assert.equal((await call("adminPatch", { ...settings, paidBoxEnabled: false })).status, 200);
  assert.equal((await Campaign.findOne()).paidBoxEnabled, false);
  assert.equal((await call("adminPatch", settings)).status, 200);
  assert.equal((await Campaign.findOne()).paidBoxEnabled, false);
  assert.equal((await call("adminPatch", { ...settings, paidBoxEnabled: "true" })).status, 400);
  assert.equal((await call("adminPatch", { ...settings, paidBoxEnabled: true })).status, 200);
  assert.equal((await Campaign.findOne()).isEnabled, false);
  assert.equal((await (await routes.availability()).json()).isOpen, true);
});

test("paid box rejects malformed credentials and unknown purchases", async () => {
  assert.equal((await call("create", { playerId: "abc", checkoutToken: token() })).status, 400);
  assert.equal((await call("draw", {})).status, 400);
  assert.equal((await call("draw", { checkoutToken: token() })).status, 404);
});

test("price and reward are server controlled; concurrent retries reserve once and cannot draw unpaid", async () => {
  const checkoutToken = token();
  const before = (await Campaign.findOne()).entriesIssued;
  const results = await Promise.all([create(checkoutToken), create(checkoutToken)]);
  assert.equal(results[0].orderNumber, results[1].orderNumber);
  assert.equal(results[0].payment.amount, 0.69);
  assert.equal(results[0].payment.currency, "USD");
  assert.equal(results[0].entry, null);
  assert.equal(results[0].rewards.length, 4);
  assert.equal(results[0].reward, undefined);
  assert.equal((await Campaign.findOne()).entriesIssued, before + 1);
  assert.equal((await call("create", { checkoutToken, playerId: "87654321" })).status, 409);
  assert.equal((await call("draw", { checkoutToken })).status, 402);
  assert.equal(await Entry.countDocuments(), 0);
});

test("wrong amount, currency, reference, network and HTML responses never unlock a draw", async () => {
  const { checkoutToken } = await create();
  for (const change of [
    { state: "PAID", amount: 0.01 },
    { amount: 0.69, currency: "KHR" },
    { currency: "USD", mismatch: true },
    { mismatch: false, unavailable: true },
    { unavailable: false, html: true },
  ]) {
    await updatePayment(checkoutToken, change);
    assert.equal((await call("draw", { checkoutToken })).status, 503);
    assert.equal((await service.findFreeFireBox(checkoutToken)).paymentStatus, "PENDING");
    assert.equal(await Entry.countDocuments(), 0);
  }
});

test("five standard boxes share one payment and retain five distinct entries on retry", async () => {
  const checkoutToken = token();
  const body = { playerId: "12345678", checkoutToken, quantity: 5 };
  for (const quantity of [0, 1.5, 11, "5"]) {
    assert.equal((await call("create", { ...body, quantity })).status, 400);
  }
  assert.equal((await call("create", { ...body, boxType: "vip", quantity: 11 })).status, 400);
  const created = await call("create", body);
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.data.payment.amount, 3.45);
  assert.equal((await call("create", { ...body, quantity: 1 })).status, 409);
  assert.equal((await call("draw", { checkoutToken })).status, 402);
  await updatePayment(checkoutToken, { state: "PAID" });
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

test("an older two-box receipt keeps the first result and the unopened reservation", async () => {
  const checkoutToken = token();
  const orderNumber = "FFBOX-legacy-recovery";
  const reward = { key: "weekly", label: "Weekly", supplierProductCode: "weekly", probability: 25 };
  const { insertedId } = await Entry.collection.insertOne({
    playerId: "12345678", providerReference: orderNumber, campaignId: "paid:" + orderNumber,
    rewardKey: reward.key, rewardLabel: reward.label, deliveryStatus: "delivered",
  });
  const { createHash } = require("node:crypto");
  await Checkout.collection.insertOne({
    orderNumber, playerId: "12345678", tokenHash: createHash("sha256").update(checkoutToken).digest("hex"),
    entryId: String(insertedId), reward, extraRewards: [{ ...reward, key: "monthly", label: "Monthly" }],
    paymentStatus: "PAID", paidAt: new Date(), reserved: true, amount: 1.36, currency: "USD",
  });
  for (let retry = 0; retry < 2; retry++) {
    const restored = await service.findFreeFireBox(checkoutToken);
    assert.equal(restored.totalBoxes, 2);
    assert.equal(restored.remainingBoxes, 1);
    assert.equal(restored.boxRewards[0].entryId, String(insertedId));
    assert.equal(restored.boxRewards[1].key, "monthly");
    assert.equal(restored.openingRequests.length, 1);
  }
  await Checkout.deleteOne({ orderNumber });
  await Entry.deleteOne({ _id: insertedId });
});

test("signed KHQR delivery confirms a box without the browser and credits it only once", async () => {
  const { checkoutToken, orderNumber } = await create();
  const checkout = await service.findFreeFireBox(checkoutToken);
  const id = checkout.transactionId.replace(/^khqrpay-/, "");
  const body = JSON.stringify({ event: "payment.update", id, status: "Paid" });
  providerEnv.KHQRPAY_WEBHOOK_SECRET = "test-only";
  const signature = require("node:crypto").createHmac("sha256", "test-only").update(body).digest("hex");
  const notify = () => routes.webhook(new Request("http://localhost/api/webhooks/khqrpay", {
    method: "POST", headers: { "x-webhook-signature": "sha256=" + signature }, body,
  }));
  try {
    assert.equal((await notify()).status, 503);
    await updatePayment(checkoutToken, { state: "PAID" });
    assert.equal((await notify()).status, 200);
    assert.equal((await notify()).status, 200);
    assert.equal((await service.findFreeFireBox(checkoutToken)).paymentStatus, "PAID");
    assert.equal(await Payment.countDocuments({ orderNumber, status: "PAID" }), 1);
  } finally {
    delete providerEnv.KHQRPAY_WEBHOOK_SECRET;
  }
});

test("confirmed payment enables four rewards; repeated and concurrent redemption returns one delivered reward even after campaign closes", async () => {
  const { checkoutToken, orderNumber } = await create();
  await updatePayment(checkoutToken, { state: "PAID" });
  const checked = await call("check", { checkoutToken });
  assert.equal(checked.data.isPaid, true);
  assert.equal(checked.data.entry, null);
  await Campaign.updateOne({}, { $set: { paidBoxEnabled: false } });
  const results = await Promise.all([call("draw", { checkoutToken }), call("draw", { checkoutToken })]);
  results.forEach((result) => assert.equal(result.status, 200, JSON.stringify(result)));
  assert.equal(results[0].data.entry.id, results[1].data.entry.id);
  assert.equal(results[0].data.entry.rewardKey, results[1].data.entry.rewardKey);
  assert.equal(results[0].data.entry.deliveryStatus, "delivered");
  assert.equal(await Entry.countDocuments({ providerReference: orderNumber }), 1);
  assert.equal(await Payment.countDocuments({ orderNumber, status: "PAID", amount: 0.69 }), 1);
  const providerState = await (await fetch(`${base}/test/state`)).json();
  assert.equal(providerState.deliveries.filter((entry) => entry.reference === orderNumber).length, 1);
  assert.equal((await call("check", { checkoutToken })).data.entry.id, results[0].data.entry.id);
  await Campaign.updateOne({}, { $set: { paidBoxEnabled: true } });
});

test("unpaid reservations expire; late settlement recovers the same reserved reward", async () => {
  const { checkoutToken } = await create();
  const checkout = await service.findFreeFireBox(checkoutToken);
  await Checkout.updateOne({ _id: checkout._id }, { $set: { expiresAt: new Date(0) } });
  await routes.availability(); // Reopening checkout releases stale reservations.
  assert.equal((await service.findFreeFireBox(checkoutToken)).reserved, false);
  await updatePayment(checkoutToken, { state: "PAID" });
  const result = await call("draw", { checkoutToken });
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.data.entry.rewardKey, checkout.reward.key);
});

test("a late paid purchase without recoverable stock is retained for review; closed or incomplete pools cannot create a new QR", async () => {
  const { checkoutToken } = await create();
  await Checkout.updateOne({ tokenHash: (await service.findFreeFireBox(checkoutToken)).tokenHash }, { $set: { expiresAt: new Date(0) } });
  await create();
  await Campaign.updateOne({}, { $set: { isEnabled: false, maxEntries: 1 } });
  await updatePayment(checkoutToken, { state: "PAID" });
  const result = await call("check", { checkoutToken });
  assert.equal(result.data.paymentStatus, "REVIEW");
  assert.equal(result.data.isPaid, false);
  assert.match(result.data.notice, /Payment received/);
  assert.equal((await call("draw", { checkoutToken })).status, 402);
  assert.equal((await call("create", { playerId: "12345678", checkoutToken: token() })).status, 503);
});

test("fallback provider with uncertain creation cannot generate a second payment on retry", async () => {
  await Campaign.updateOne({}, { $set: { isEnabled: true, maxEntries: 100 } });
  delete providerEnv.VNGZZ2_PRIMARY_API_KEY;
  providerEnv.KHQRPAY_API_KEY = "sk_fixture_only_not_a_real_key";
  providerEnv.KHQRPAY_BASE_URL = base;
  const checkoutToken = token();
  const prior = await (await fetch(`${base}/test/state`)).json();
  try {
    assert.equal((await call("create", { checkoutToken, playerId: "12345678" })).status, 503);
    assert.equal((await call("create", { checkoutToken, playerId: "12345678" })).status, 503);
    assert.equal((await service.findFreeFireBox(checkoutToken)).qrCreationStatus, "unknown");
    const current = await (await fetch(`${base}/test/state`)).json();
    assert.equal(current.requests.filter((entry) => entry.path === "/api/v1/aba/create").length - prior.requests.filter((entry) => entry.path === "/api/v1/aba/create").length, 1);
  } finally { providerEnv.KHQRPAY_API_KEY = "sk_checkout_fixture"; providerEnv.VNGZZ2_PRIMARY_API_KEY = "fixture-key"; }
});

test("failed and review deliveries retain the paid reward without claiming delivery or submitting twice", async () => {
  for (const deliveryStatus of ["failed", "manual_review"]) {
    const { checkoutToken, orderNumber } = await create();
    await updatePayment(checkoutToken, { state: "PAID" });
    const configured = await fetch(`${base}/test/delivery`, { method: "POST", body: JSON.stringify({ reference: orderNumber, status: deliveryStatus }) });
    assert.equal(configured.status, 200);
    const first = await call("draw", { checkoutToken });
    const repeated = await call("draw", { checkoutToken });
    assert.equal(first.status, 200);
    assert.equal(first.data.entry.deliveryStatus, deliveryStatus);
    assert.equal(repeated.data.entry.id, first.data.entry.id);
    assert.equal(repeated.data.entry.rewardKey, first.data.entry.rewardKey);
    const provider = await (await fetch(`${base}/test/state`)).json();
    assert.equal(provider.requests.filter(item => item.path === "/orders" && item.body.reference === orderNumber).length, 1);
    assert.equal(await Payment.countDocuments({ orderNumber, status: "PAID" }), 1);
  }
});

test("an accepted delivery with a lost response recovers the same order and reward", async () => {
  const { checkoutToken, orderNumber } = await create();
  await updatePayment(checkoutToken, { state: "PAID" });
  await fetch(`${base}/test/delivery`, { method: "POST", body: JSON.stringify({ reference: orderNumber, status: "processing", html: true }) });
  const uncertain = await call("draw", { checkoutToken });
  assert.equal(uncertain.status, 200);
  assert.equal(uncertain.data.entry.deliveryStatus, "processing");
  assert.match(uncertain.data.entry.deliveryNotice, /not confirmed|pending|reconciliation/i);
  await fetch(`${base}/test/delivery`, { method: "POST", body: JSON.stringify({ reference: orderNumber, status: "succeeded", html: false }) });
  const recovered = await call("draw", { checkoutToken });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.data.entry.deliveryStatus, "delivered");
  assert.equal(recovered.data.entry.id, uncertain.data.entry.id);
  assert.equal(recovered.data.entry.rewardKey, uncertain.data.entry.rewardKey);
  const provider = await (await fetch(`${base}/test/state`)).json();
  assert.equal(provider.deliveries.filter(item => item.reference === orderNumber).length, 1);
  assert.equal(await Entry.countDocuments({ providerReference: orderNumber }), 1);
});

test("100 percent Weekly Lite excludes every other reward while keeping an existing purchase unchanged", async () => {
  const original = await Campaign.findOne({ key: "free-fire" });
  const previousOdds = original.rewards.map(reward => ({ key: reward.key, probability: reward.probability }));
  const existing = await create();
  const savedKey = (await service.findFreeFireBox(existing.checkoutToken)).reward.key;
  await Campaign.updateOne({ key: "free-fire" }, { $set: { rewards: original.rewards.map(reward => ({ ...reward.toObject(), probability: reward.key === "weekly-lite" ? 100 : 0 })) } });
  try {
    const state = await (await routes.availability()).json();
    assert.equal(state.isOpen, true);
    assert.equal(state.rewards.find(reward => reward.key === "weekly-lite").probability, 100);
    assert.ok(state.rewards.filter(reward => reward.key !== "weekly-lite").every(reward => reward.probability === 0));
    for (const roll of [0, 500000, 999999]) {
      forcedRoll = roll;
      const purchase = await create();
      await updatePayment(purchase.checkoutToken, { state: "PAID" });
      const result = await call("draw", { checkoutToken: purchase.checkoutToken });
      assert.equal(result.status, 200);
      assert.equal(result.data.entry.rewardKey, "weekly-lite");
    }
    assert.equal((await service.findFreeFireBox(existing.checkoutToken)).reward.key, savedKey);
  } finally {
    forcedRoll = undefined;
    const current = await Campaign.findOne({ key: "free-fire" });
    await Campaign.updateOne({ key: "free-fire" }, { $set: { rewards: current.rewards.map(reward => ({ ...reward.toObject(), probability: previousOdds.find(item => item.key === reward.key).probability })) } });
  }
});

test("VIP enforces USD 1.99, isolates purchases, verifies settlement and automatically delivers Weekly once", async () => {
  const Package = mongoose.models.GamePackage;
  await Package.create({ gameSlug: "free-fire-khsgmy", gameCode: "freefire_khsgmy", supplier: "webbuilder", supplierProductCode: "vip-11500", name: "11500 Diamonds", sellingPrice: 90, isActive: true, supplierAvailable: true });
  const before = (await Campaign.findOne({ key: "free-fire" })).entriesIssued;
  const availability = await routes.availability(new Request("http://localhost/api/free-fire-draw/checkout?boxType=vip"));
  const state = await availability.json();
  assert.equal(state.price, 1.99);
  assert.equal(state.isOpen, true);
  assert.deepEqual(state.rewards.map(reward => reward.key), ["weekly", "diamonds-11500", "monthly", "3-in-1"]);
  assert.equal((await routes.availability(new Request("http://localhost/api/free-fire-draw/checkout?boxType=invalid"))).status, 400);
  assert.equal((await call("create", { boxType: "invalid", playerId: "12345678", checkoutToken: token() })).status, 400);
  const checkoutToken = token();
  forcedRoll = 250000;
  let created;
  try { created = await call("create", { boxType: "vip", playerId: "12345678", checkoutToken, amount: 0.69, rewardKey: "diamonds-11500" }); }
  finally { forcedRoll = undefined; }
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.data.payment.amount, 1.99);
  assert.equal(created.data.boxType, "vip");
  assert.equal(created.data.entry, null);
  assert.equal((await Campaign.findOne({ key: "free-fire" })).entriesIssued, before);
  assert.equal((await Campaign.findOne({ key: "free-fire-vip" })).entriesIssued, 1);
  assert.equal((await call("create", { boxType: "standard", playerId: "12345678", checkoutToken })).status, 409);
  assert.equal((await call("draw", { checkoutToken })).status, 402);
  await updatePayment(checkoutToken, { state: "PAID", amount: 0.69 });
  assert.equal((await call("draw", { checkoutToken })).status, 503);
  await updatePayment(checkoutToken, { amount: 1.99 });
  const draws = await Promise.all([call("draw", { checkoutToken }), call("draw", { checkoutToken })]);
  draws.forEach(result => assert.equal(result.status, 200, JSON.stringify(result)));
  assert.equal(draws[0].data.entry.id, draws[1].data.entry.id);
  assert.equal(draws[0].data.entry.rewardKey, "weekly");
  assert.equal(draws[0].data.entry.deliveryStatus, "delivered");
  const provider = await (await fetch(`${base}/test/state`)).json();
  const deliveries = provider.deliveries.filter(order => order.reference === created.data.orderNumber);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].product_id, "weekly");
  assert.equal(await Payment.countDocuments({ orderNumber: created.data.orderNumber, amount: 1.99, status: "PAID" }), 1);
  const saved = await call("check", { checkoutToken });
  assert.equal(saved.data.price, 1.99);
  assert.equal(saved.data.boxType, "vip");
});

test("background reconciliation rotates pending purchases across sweeps", async () => {
  const first = await create();
  const second = await create();
  await Checkout.collection.updateOne({ orderNumber: first.orderNumber }, {
    $set: { createdAt: new Date(Date.now() - 39 * 60_000) },
  });
  await Checkout.collection.updateOne({ orderNumber: second.orderNumber }, {
    $set: { createdAt: new Date(Date.now() - 38 * 60_000) },
  });
  await updatePayment(second.checkoutToken, { state: "PAID" });

  assert.deepEqual({ ...await reconcileRecentBoxCheckoutsBatch(1) }, { checked: 1, paid: 0 });
  assert.deepEqual({ ...await reconcileRecentBoxCheckoutsBatch(1) }, { checked: 1, paid: 1 });
  assert.equal((await service.findFreeFireBox(first.checkoutToken)).paymentStatus, "PENDING");
  assert.equal((await service.findFreeFireBox(second.checkoutToken)).paymentStatus, "PAID");
});

test("Lite charges USD 1.60 and delivers each of its four default positive-weight prizes on a resumed purchase", async () => {
  const keys = ["weekly-lite-2", "diamonds-100", "weekly-lite", "diamonds-25"];
  for (const [index, key] of keys.entries()) {
    const checkoutToken = token();
    forcedRoll = 250000 * index;
    let created;
    try { created = await call("create", { boxType: "lite", playerId: "12345678", checkoutToken }); }
    finally { forcedRoll = undefined; }
    assert.equal(created.status, 201);
    const orderNumber = created.data.orderNumber;
    assert.match(orderNumber, /^RIEL-LITE-/);
    assert.equal(created.data.payment.amount, 1.60);
    assert.equal((await call("draw", { checkoutToken, orderNumber })).status, 402);
    await updatePayment(checkoutToken, { state: "PAID", amount: 1.60 });
    const opened = await call("draw", { checkoutToken, orderNumber });
    assert.equal(opened.data.entry.rewardKey, key);
    assert.equal(opened.data.entry.deliveryStatus, "delivered");
    const resumed = await call("check", { checkoutToken, orderNumber });
    assert.equal(resumed.data.entry.id, opened.data.entry.id);
    assert.equal(resumed.data.remainingBoxes, 0);
  }
});

test("Lite restores missing catalogue rewards after sync without duplicating prizes or resetting inventory", async () => {
  const state = () => service.getFreeFireBoxPublicState("lite");
  await state();
  await Campaign.updateOne({ key: "free-fire-lite" }, { $pull: { rewards: { key: "diamonds-100" } } });
  await Campaign.updateOne({ key: "free-fire-lite", "rewards.key": "weekly-lite" }, { $set: { "rewards.$.awardedCount": 2 } });
  const results = await Promise.all([state(), state()]);
  for (const result of results) {
    assert.equal(result.isOpen, true);
    assert.equal(result.rewards.length, 7);
    assert.equal(new Set(result.rewards.map(reward => reward.key)).size, 7);
    assert.ok(result.rewards.every(reward => reward.probability === (["weekly", "3-in-1", "monthly"].includes(reward.key) ? 0 : 25)));
  }
  const saved = await Campaign.findOne({ key: "free-fire-lite" });
  assert.equal(saved.rewards.find(reward => reward.key === "weekly-lite").awardedCount, 2);
});

test("saved Postman collection exercises real route handlers and MongoDB over local HTTP", async () => {
  await Campaign.updateOne({}, { $set: { isEnabled: false, maxEntries: 100 } });
  const app = createServer(async (req, res) => {
    try {
      let input = "";
      for await (const chunk of req) input += chunk;
      if (req.url === "/__fixture/pay") {
        await updatePayment(JSON.parse(input).checkoutToken, { state: "PAID" });
        res.writeHead(200, { "Content-Type": "application/json" }); res.end('{}'); return;
      }
      const route = req.url.split("?")[0] === "/api/free-fire-draw/checkout" ? (req.method === "GET" ? "availability" : "create") : req.url.endsWith("/check") ? "check" : "draw";
      const result = await routes[route](new Request(`http://localhost${req.url}`, { method: req.method, headers: { "Content-Type": "application/json" }, ...(req.method !== "GET" ? { body: input } : {}) }));
      res.writeHead(result.status, { "Content-Type": "application/json" }); res.end(await result.text());
    } catch { res.writeHead(500); res.end('{}'); }
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  try {
    for (const name of ["Free Fire Lite Lucky Box", "Free Fire paid Lucky Box", "Free Fire VIP Lucky Box"]) {
      const { stdout, stderr } = await promisify(execFile)("postman", ["collection", "run", `postman/collections/${name}`, "--env-var", `baseUrl=http://127.0.0.1:${app.address().port}`, "--no-report-events"], { windowsHide: true, timeout: 45_000 });
      console.log(stdout);
      assert.equal(stderr.includes("Error"), false, stderr);
    }
  } finally { await new Promise((resolve) => app.close(resolve)); }
});
