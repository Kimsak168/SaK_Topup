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
const temporaryRoot = resolve(".local-backups/mlbb-box-tests");
let mongo, fixture, base, Campaign, Checkout, Entry, Payment, Package, service, routes, dbPath;
let forcedRoll = 34;
before(async () => {
  if (process.env.BOX_SIMULATION_URL) {
    base = process.env.BOX_SIMULATION_URL;
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/providers$/);
    await fetch(`${base}/test/reset`, { method: "POST" });
  } else {
    fixture = require("../../postman/mocks/box-payment-provider/default.js");
    await new Promise(resolve => fixture.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${fixture.address().port}`;
  }
  await mkdir(temporaryRoot, { recursive: true });
  dbPath = await mkdtemp(join(temporaryRoot, "mongo-"));
  mongo = await MongoMemoryReplSet.create({ binary: { downloadDir: resolve("node_modules/.cache/mongodb-memory-server") }, replSet: { count: 1 }, instanceOpts: [{ dbName: "mlbb_box_test", dbPath }] });
  await mongoose.connect(mongo.getUri(), { dbName: "mlbb_box_test" });
  const env = { NODE_ENV: "test", VNGZZ2_PRIMARY_API_KEY: "fixture-only", KHQRPAY_API_KEY: "sk_checkout_fixture", KHQRPAY_BASE_URL: base, VNGZZ2_PAYMENT_BASE_URL: base, VNGZZ2_GAME_BASE_URL: base };
  const crypto = require("node:crypto");
  const load = loadTestModules({
    crypto: { ...crypto, randomInt: (...args) => forcedRoll ?? crypto.randomInt(...args) },
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "@/lib/auth": { requireAdminAuth: async () => ({ authorized: true }) },
    "@/lib/services/gameService": { getNormalizedPackages: async () => Package.find({ supplier: "vngzz2", gameCode: "mlbb" }).lean() },
  }, { process: { env } });
  Campaign = load("src/models/MlbbDrawCampaign").MlbbDrawCampaign;
  Checkout = load("src/models/MlbbBoxCheckout").MlbbBoxCheckout;
  Entry = load("src/models/MlbbDrawEntry").MlbbDrawEntry;
  Payment = load("src/models/Payment").Payment;
  Package = load("src/models/GamePackage").GamePackage;
  await Promise.all([Campaign.init(), Checkout.init(), Entry.init(), Payment.init(), Package.init()]);
  const definitions = load("src/lib/services/mlbbDrawService").MLBB_REWARD_DEFINITIONS;
  const odds = [0.34, 99, 0.33, 0.33];
  await Package.create(definitions.map(item => ({ gameSlug: "mobile-legends", gameCode: "mlbb", supplier: "vngzz2", supplierProductCode: item.productSku, name: item.rewardName, sellingPrice: 2, isActive: true, supplierAvailable: true })));
  await Campaign.create({ key: "mobile-legends", campaignId: "fixture-mlbb-paid", isEnabled: false, paidBoxEnabled: true, configurationVersion: 1, maxEntries: 100, rewards: definitions.map((item, index) => ({ ...item, gameCategory: "mobile-legends", probability: odds[index], inventoryLimit: 100, awardedCount: 0, isActive: true })) });
  service = load("src/lib/services/mlbbBoxService");
  routes = {
    create: load("src/app/api/mlbb-draw/checkout/route").POST,
    availability: load("src/app/api/mlbb-draw/checkout/route").GET,
    check: load("src/app/api/mlbb-draw/checkout/check/route").POST,
    draw: load("src/app/api/mlbb-draw/checkout/draw/route").POST,
    admin: load("src/app/api/admin/mlbb-draw/route").PATCH,
  };
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (dbPath && resolve(dbPath).startsWith(temporaryRoot + sep)) await rm(dbPath, { recursive: true, force: true });
  if (fixture) await new Promise(resolve => fixture.close(resolve));
});
const token = () => randomBytes(32).toString("hex");
async function call(route, body) {
  const response = await routes[route](new Request(`http://localhost/api/mlbb-draw/checkout/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() };
}
async function create(checkoutToken = token()) {
  const result = await call("create", { userId: "12345678", zoneId: "1234", checkoutToken, amount: 0.01, rewardId: "2987-diamonds" });
  assert.ok([200, 201].includes(result.status), JSON.stringify(result));
  return { checkoutToken, ...result.data };
}
async function pay(checkoutToken, change = { state: "PAID" }) {
  const checkout = await service.findMlbbBox(checkoutToken);
  await fetch(`${base}/test/payment`, { method: "POST", body: JSON.stringify({ transactionId: checkout.transactionId, ...change }) });
}

test("paid availability preserves exact configured odds independently of free promotion", async () => {
  const response = await routes.availability();
  const state = await response.json();
  assert.equal(response.status, 200);
  assert.equal(state.isOpen, true);
  assert.equal(state.price, 1.29);
  assert.deepEqual(state.rewards.map(item => item.probability), [0.34, 99, 0.33, 0.33]);
  assert.equal(await Checkout.countDocuments(), 0);
  assert.equal((await Campaign.findOne()).isEnabled, false);
});

test("invalid IDs, paused box, incomplete odds and unavailable inventory cannot create payment", async () => {
  assert.equal((await call("create", { userId: "12345678", zoneId: "12", checkoutToken: token() })).status, 400);
  assert.equal((await call("create", { userId: "00000000", zoneId: "1234", checkoutToken: token() })).status, 400, "Supplier success envelope cannot override an explicitly invalid player");
  await Campaign.updateOne({}, { $set: { paidBoxEnabled: false } });
  assert.equal((await call("create", { userId: "12345678", zoneId: "1234", checkoutToken: token() })).status, 503);
  await Campaign.updateOne({}, { $set: { paidBoxEnabled: true, "rewards.1.probability": 98 } });
  assert.equal((await call("create", { userId: "12345678", zoneId: "1234", checkoutToken: token() })).status, 503);
  await Campaign.updateOne({}, { $set: { "rewards.1.probability": 99 } });
  await Package.updateOne({ supplierProductCode: "MLBB_2987" }, { $set: { supplierAvailable: false } });
  assert.equal((await call("create", { userId: "12345678", zoneId: "1234", checkoutToken: token() })).status, 503);
  await Package.updateOne({ supplierProductCode: "MLBB_2987" }, { $set: { supplierAvailable: true } });
  const state = await (await fetch(`${base}/test/state`)).json();
  assert.equal(state.payments.length, 0);
});

test("server controls USD 1.29 price and account binding; unpaid draws stay private", async () => {
  const purchase = await create();
  assert.equal(purchase.payment.amount, 1.29);
  assert.equal(purchase.entry, null);
  assert.equal(purchase.reward, undefined);
  assert.equal((await call("draw", { checkoutToken: purchase.checkoutToken })).status, 402);
  assert.equal((await call("create", { userId: "12345678", zoneId: "9999", checkoutToken: purchase.checkoutToken })).status, 409);
  assert.equal((await call("check", { checkoutToken: token() })).status, 404);
  assert.equal(await Entry.countDocuments(), 0);
});

test("mismatched amount currency and reference plus HTTP/HTML errors never unlock a box", async () => {
  const { checkoutToken } = await create();
  for (const change of [{ state: "PAID", amount: 1.28 }, { state: "PAID", amount: 1.29, currency: "KHR" }, { state: "PAID", currency: "USD", mismatch: true }, { mismatch: false, unavailable: true }, { unavailable: false, html: true }]) {
    await pay(checkoutToken, change);
    const response = await call("draw", { checkoutToken });
    assert.ok(response.status >= 400, JSON.stringify(response));
    assert.equal(response.data.entry, undefined);
  }
  assert.equal(await Entry.countDocuments(), 0);
});

test("confirmed concurrent redemption delivers one saved reward to the bound user and zone", async () => {
  const { checkoutToken, orderNumber } = await create();
  await pay(checkoutToken);
  const results = await Promise.all(Array.from({ length: 4 }, () => call("draw", { checkoutToken })));
  for (const result of results) { assert.equal(result.status, 200); assert.equal(result.data.entry.rewardId, "55-diamonds"); }
  const recovered = await call("check", { checkoutToken });
  assert.equal(recovered.data.entry.deliveryStatus, "delivered");
  assert.equal(recovered.data.zoneId, "1234");
  assert.equal(new Set(results.map(item => item.data.entry.id)).size, 1);
  const state = await (await fetch(`${base}/test/state`)).json();
  const submissions = state.requests.filter(item => item.path === "/v1/game/create_order" && item.body.reference === orderNumber);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].body.product_code, "MLBB_55");
  assert.equal(submissions[0].body.game_user_id, "12345678");
  assert.equal(submissions[0].body.game_zone_id, "1234");
  assert.equal(await Payment.countDocuments({ orderNumber, status: "PAID" }), 1);
});

test("expired reservations release once and late confirmed payment retains review receipt", async () => {
  const { checkoutToken } = await create();
  await Checkout.updateOne({ tokenHash: (await service.findMlbbBox(checkoutToken)).tokenHash }, { $set: { expiresAt: new Date(0) } });
  const before = (await Campaign.findOne()).entriesIssued;
  await routes.availability();
  await routes.availability();
  assert.equal((await Campaign.findOne()).entriesIssued, before - 1);
  await Campaign.updateOne({}, { $set: { maxEntries: before - 1 } });
  await pay(checkoutToken);
  const checked = await call("check", { checkoutToken });
  assert.equal(checked.data.paymentStatus, "REVIEW");
  assert.match(checked.data.notice, /Payment received/);
  assert.equal((await call("draw", { checkoutToken })).status, 402);
  await Campaign.updateOne({}, { $set: { maxEntries: 100 } });
});

test("accepted supplier order with lost response recovers without another submission", async () => {
  const { checkoutToken, orderNumber } = await create();
  await pay(checkoutToken);
  await fetch(`${base}/test/delivery`, { method: "POST", body: JSON.stringify({ reference: orderNumber, status: "processing", html: true }) });
  const first = await call("draw", { checkoutToken });
  assert.equal(first.data.entry.deliveryStatus, "processing");
  await fetch(`${base}/test/delivery`, { method: "POST", body: JSON.stringify({ reference: orderNumber, status: "succeeded", html: false }) });
  const saved = await call("check", { checkoutToken });
  assert.equal(saved.data.entry.id, first.data.entry.id);
  assert.equal(saved.data.entry.deliveryStatus, "delivered");
  const state = await (await fetch(`${base}/test/state`)).json();
  assert.equal(state.requests.filter(item => item.path === "/v1/game/create_order" && item.body.reference === orderNumber).length, 1);
});

test("every approved odds interval produces its configured reward without reroll on retry", async () => {
  for (const [roll, expected] of [[0, "weekly-diamond-pass"], [34, "55-diamonds"], [9934, "343-diamonds"], [9967, "2987-diamonds"]]) {
    forcedRoll = roll;
    const { checkoutToken } = await create();
    await pay(checkoutToken);
    const result = await call("draw", { checkoutToken });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.data.entry.rewardId, expected);
    assert.equal((await call("draw", { checkoutToken })).data.entry.id, result.data.entry.id);
  }
  forcedRoll = 34;
});

test("concurrent checkout retries reserve once and a paid reward survives campaign closure", async () => {
  const checkoutToken = token();
  const before = (await Campaign.findOne()).entriesIssued;
  const created = await Promise.all(Array.from({ length: 4 }, () => create(checkoutToken)));
  assert.equal(new Set(created.map(item => item.orderNumber)).size, 1);
  assert.equal((await Campaign.findOne()).entriesIssued, before + 1);
  await pay(checkoutToken);
  await Campaign.updateOne({}, { $set: { paidBoxEnabled: false } });
  const first = await call("draw", { checkoutToken });
  assert.equal(first.status, 200);
  assert.equal(first.data.entry.deliveryStatus, "delivered");
  assert.equal((await call("draw", { checkoutToken })).data.entry.id, first.data.entry.id);
  await Campaign.updateOne({}, { $set: { paidBoxEnabled: true } });
});

test("supplier delivery failure stays failed with one saved result and one submission", async () => {
  const { checkoutToken, orderNumber } = await create();
  await pay(checkoutToken);
  await fetch(`${base}/test/delivery`, { method: "POST", body: JSON.stringify({ reference: orderNumber, status: "failed" }) });
  const first = await call("draw", { checkoutToken });
  assert.equal(first.status, 200);
  assert.equal(first.data.entry.deliveryStatus, "failed");
  const repeated = await call("draw", { checkoutToken });
  assert.equal(repeated.data.entry.deliveryStatus, "failed");
  assert.equal(repeated.data.entry.id, first.data.entry.id);
  const state = await (await fetch(`${base}/test/state`)).json();
  assert.equal(state.requests.filter(item => item.path === "/v1/game/create_order" && item.body.reference === orderNumber).length, 1);
});

test("admin can pause paid checkout separately and old clients preserve the saved switch", async () => {
  const current = await Campaign.findOne();
  const settings = { isEnabled: false, maxEntries: 100, rewards: current.rewards.map(item => item.toObject ? item.toObject() : item) };
  assert.equal((await call("admin", { ...settings, paidBoxEnabled: "true" })).status, 400);
  assert.equal((await call("admin", { ...settings, paidBoxEnabled: false })).status, 200);
  assert.equal((await call("admin", settings)).status, 200);
  assert.equal((await Campaign.findOne()).paidBoxEnabled, false);
  assert.equal((await call("admin", { ...settings, paidBoxEnabled: true })).status, 200);
  assert.equal((await Campaign.findOne()).paidBoxEnabled, true);
});

test("saved Postman collection exercises real MLBB routes and local database over HTTP", async () => {
  const app = createServer(async (req, res) => {
    try {
      let input = "";
      for await (const chunk of req) input += chunk;
      if (req.url === "/__fixture/pay") {
        await pay(JSON.parse(input).checkoutToken);
        res.writeHead(200, { "Content-Type": "application/json" }); res.end('{}'); return;
      }
      const route = req.url.split("?")[0] === "/api/mlbb-draw/checkout" ? (req.method === "GET" ? "availability" : "create") : req.url.endsWith("/check") ? "check" : "draw";
      const result = await routes[route](new Request(`http://localhost${req.url}`, { method: req.method, headers: { "Content-Type": "application/json" }, ...(req.method !== "GET" ? { body: input } : {}) }));
      res.writeHead(result.status, { "Content-Type": "application/json" }); res.end(await result.text());
    } catch { res.writeHead(500); res.end('{}'); }
  });
  await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
  try {
    const { stdout, stderr } = await promisify(execFile)("postman", ["collection", "run", "postman/collections/Mobile Legends paid Lucky Box", "--env-var", `baseUrl=http://127.0.0.1:${app.address().port}`, "--no-report-events"], { windowsHide: true, timeout: 45_000 });
    console.log(stdout);
    assert.equal(stderr.includes("Error"), false, stderr);
  } finally { await new Promise(resolve => app.close(resolve)); }
});
