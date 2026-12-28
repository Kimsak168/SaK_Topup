import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { loadTestModules } from "../lib/load-test-module.mjs";

const require = createRequire(import.meta.url);
const realCrypto = require("node:crypto");
let mongo, Campaign, Checkout, Package, Entry, service, actualDrawService, drawServiceMock;
let forcedRoll = 0, verifications = 0, qrRequests = 0;
const definitions = [
  { rewardId: "mcgg-55-diamonds", rewardName: "55 Diamonds", productSku: "web_product_728d7bb2d3093c3b5510d54b", productImage: "/images/packages/mcgg-55.webp" },
  { rewardId: "mcgg-86-diamonds", rewardName: "86 Diamonds", productSku: "web_product_584e5ff9b77a8d9889bc2d0f", productImage: "/images/packages/mcgg-165.webp" },
];

before(async () => {
  mongo = await MongoMemoryReplSet.create({
    binary: { version: "8.2.6", downloadDir: resolve("node_modules/.cache/mongodb-memory-server") },
    replSet: { count: 1 },
  });
  await mongoose.connect(mongo.getUri(), { dbName: "magic_chess_odds_test" });
  const drawService = {
    MAGIC_CHESS_REWARD_DEFINITIONS: definitions,
    ensureMagicChessDrawCampaign: () => Campaign.findOne({ key: "magic-chess" }),
    hasMagicChessInventory: reward => reward.inventoryLimit === 0 || reward.awardedCount < reward.inventoryLimit,
    isUsableMagicChessProduct: product => Boolean(product && product.sellingPrice > 0 && product.isActive !== false && product.supplierAvailable !== false && product.supplierStock !== 0),
    verifyMagicChessDrawAccount: async () => { verifications++; return { success: true, playerName: "Fixture Player" }; },
    submitMagicChessDrawDelivery: async entryId => ({ success: true, entry: await Entry.findById(entryId) }),
    publicMagicChessDrawEntry: entry => ({ rewardKey: entry.rewardId, probability: entry.probability, deliveryStatus: entry.deliveryStatus }),
  };
  drawServiceMock = drawService;
  const load = loadTestModules({
    crypto: { ...realCrypto, randomInt: () => forcedRoll },
    "next/server": { after: () => {} },
    "@/lib/checkoutAccount": { checkoutAccount: async () => "google:owner" },
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "./magicChessDrawService": drawService,
    "./vngzzPayWayService": {
      isVngZz2Configured: () => true,
      checkVngZz2Transaction: async transactionId => {
        const checkout = await Checkout.findOne({ transactionId });
        return { success: true, isPaid: true, state: "PAID", transactionId, amount: checkout.amount, currency: checkout.currency };
      },
      generateVngZz2Qr: async input => { qrRequests++; return { ...input, transactionId: `FIXTURE-${input.orderNumber}`, expireInSec: 600, gateway: "khqrpay" }; },
    },
    "./telegramNotificationService": { sendTelegramNotification: async () => {} },
    "./boxNotificationAmounts": { boxProfit: async () => 0, boxUnitPrice: () => 1.29 },
    "./boxNotifications": { trackBoxNotification: () => {} },
  }, { process: { env: { NODE_ENV: "test", WEBBUILDER_API_KEY: "fixture-key" } } });
  Campaign = load("src/models/MagicChessDrawCampaign").MagicChessDrawCampaign;
  Checkout = load("src/models/MagicChessBoxCheckout").MagicChessBoxCheckout;
  Package = load("src/models/GamePackage").GamePackage;
  Entry = load("src/models/MagicChessDrawEntry").MagicChessDrawEntry;
  await Promise.all([Campaign.init(), Checkout.init(), Package.init(), Entry.init()]);
  service = load("src/lib/services/magicChessBoxService");
  actualDrawService = loadTestModules({
    "@/lib/mongodb": { connectDB: async () => mongoose },
  })("src/lib/services/magicChessDrawService");
});

beforeEach(async () => {
  await Promise.all([Campaign.deleteMany({}), Checkout.deleteMany({}), Package.deleteMany({}), Entry.deleteMany({})]);
  forcedRoll = 0; verifications = 0; qrRequests = 0;
  drawServiceMock.MAGIC_CHESS_REWARD_DEFINITIONS = definitions;
  await Campaign.create({
    key: "magic-chess", campaignId: "fixture-odds", paidBoxEnabled: true, maxEntries: 100,
    rewards: definitions.map((definition, index) => ({ ...definition, gameCategory: "magic-chess", probability: index === 0 ? 80 : 20, inventoryLimit: 100, awardedCount: 0, isActive: true })),
  });
  await Package.create(definitions.map(definition => ({
    supplier: "webbuilder", gameCode: "magic_chess", gameSlug: "magic-chess-gogo",
    supplierProductCode: definition.productSku, name: definition.rewardName,
    sellingPrice: 1, isActive: true, supplierAvailable: true,
  })));
});

after(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const token = () => realCrypto.randomBytes(32).toString("hex");
const create = (checkoutToken = token(), quantity = 1) => service.createMagicChessBox("12345678", checkoutToken, "1234", quantity);

test("Magic Chess publishes exact configured odds and reserves the cryptographically selected supplier package", async () => {
  const state = await service.getMagicChessBoxPublicState();
  assert.equal(state.isOpen, true);
  assert.deepEqual(Array.from(state.rewards, reward => reward.probability), [80, 20]);
  forcedRoll = 8000;
  const { checkout } = await create();
  assert.equal(checkout.reward.key, definitions[1].rewardId);
  assert.equal(checkout.reward.supplierProductCode, definitions[1].productSku);
  assert.equal(checkout.reward.probability, 20);
  assert.deepEqual(Array.from(checkout.rewards, reward => reward.probability), [80, 20]);
  const campaign = await Campaign.findOne();
  assert.equal(campaign.entriesIssued, 1);
  assert.deepEqual(campaign.rewards.map(reward => reward.awardedCount), [0, 1]);
});

test("Magic Chess resumes a checkout without rerolling or changing its purchased odds", async () => {
  const checkoutToken = token();
  const initial = await create(checkoutToken);
  await Campaign.updateOne({}, { $set: { "rewards.0.probability": 10, "rewards.1.probability": 90 } });
  forcedRoll = 9999;
  const resumed = await create(checkoutToken);
  assert.equal(resumed.created, false);
  assert.equal(String(resumed.checkout._id), String(initial.checkout._id));
  assert.equal(resumed.checkout.reward.key, definitions[0].rewardId);
  assert.equal(resumed.checkout.reward.probability, 80);
  assert.deepEqual(Array.from(resumed.checkout.rewards, reward => reward.probability), [80, 20]);
  assert.equal(verifications, 1);
  assert.equal(qrRequests, 1);
  assert.equal((await Campaign.findOne()).entriesIssued, 1);
});

test("Magic Chess pauses rather than changing odds when any positive-odds prize is unavailable", async () => {
  await Package.updateOne({ supplierProductCode: definitions[1].productSku }, { $set: { supplierAvailable: false } });
  const state = await service.getMagicChessBoxPublicState();
  assert.equal(state.isOpen, false);
  assert.deepEqual(Array.from(state.rewards, reward => reward.probability), [80, 20]);
  await assert.rejects(create(), /odds or inventory/);
  assert.equal(await Checkout.countDocuments(), 0);
  assert.equal(qrRequests, 0);
});

test("Magic Chess rejects invalid totals and rolls back a multi-box inventory shortage", async () => {
  await Campaign.updateOne({}, { $set: { "rewards.0.probability": 79 } });
  await assert.rejects(create(), /odds or inventory/);
  assert.equal(await Checkout.countDocuments(), 0);
  await Campaign.updateOne({}, { $set: { "rewards.0.probability": 80, "rewards.0.inventoryLimit": 1 } });
  await assert.rejects(create(token(), 2), /Not enough reward inventory/);
  const campaign = await Campaign.findOne();
  assert.equal(campaign.entriesIssued, 0);
  assert.deepEqual(campaign.rewards.map(reward => reward.awardedCount), [0, 0]);
  assert.equal(await Checkout.countDocuments(), 0);
  assert.equal(qrRequests, 0);
});

test("Magic Chess releases the original selected reward when a reservation expires", async () => {
  forcedRoll = 9999;
  const { checkout } = await create();
  await Checkout.updateOne({ _id: checkout._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const state = await service.getMagicChessBoxPublicState();
  assert.equal(state.isOpen, true);
  const campaign = await Campaign.findOne();
  assert.equal(campaign.entriesIssued, 0);
  assert.deepEqual(campaign.rewards.map(reward => reward.awardedCount), [0, 0]);
  assert.equal((await Checkout.findById(checkout._id)).paymentStatus, "EXPIRED");
});

test("Magic Chess opens and records the purchased package with its original odds after settings change", async () => {
  const checkoutToken = token();
  forcedRoll = 9999;
  await create(checkoutToken);
  await Campaign.updateOne({}, { $set: { "rewards.0.probability": 100, "rewards.1.probability": 0, "rewards.1.isActive": false } });
  const result = await service.redeemMagicChessBox(checkoutToken);
  assert.equal(result.rewardKey, definitions[1].rewardId);
  assert.equal(result.probability, 20);
  const entry = await Entry.findOne();
  assert.equal(entry.productSku, definitions[1].productSku);
  assert.equal(entry.probability, 20);
  const saved = await Checkout.findOne();
  assert.equal(saved.paymentStatus, "PAID");
  assert.equal(saved.remainingBoxes, 0);
  // Reopening the completed checkout retrieves the same entry.
  assert.equal((await service.redeemMagicChessBox(checkoutToken)).rewardKey, definitions[1].rewardId);
  assert.equal(await Entry.countDocuments(), 1);
});

test("retrying the same Magic Chess opening cannot consume another box, including concurrent retries", async () => {
  const checkoutToken = token();
  await create(checkoutToken, 2);
  const requestId = realCrypto.randomUUID();
  await Promise.all([
    service.redeemMagicChessBox(checkoutToken, requestId),
    service.redeemMagicChessBox(checkoutToken, requestId),
  ]);
  await service.redeemMagicChessBox(checkoutToken, requestId);
  let checkout = await Checkout.findOne();
  assert.equal(checkout.openedBoxes, 1);
  assert.equal(checkout.remainingBoxes, 1);
  assert.equal(await Entry.countDocuments(), 1);
  await service.redeemMagicChessBox(checkoutToken, realCrypto.randomUUID());
  checkout = await Checkout.findOne();
  const history = await service.getMagicChessOpeningHistory(checkout);
  assert.equal(checkout.openedBoxes, 2);
  assert.equal(history.length, 2);
  assert.equal(new Set(history.map(item => item.boxId)).size, 2);
  assert.ok(history.every(item => item.openedAt && item.deliveryStatus));
  assert.equal((await service.magicChessBoxCheckoutResponse(checkout)).openingHistory.length, 2);
});

for (const version of [2, 3, 4, 5]) {
  test(`Magic Chess v${version} migrates to all 17 prizes, preserving sold rewards`, async () => {
    const retired = version === 2 ? ["mcgg-battle-discounts", "mcgg-lukas-bounty"] : version === 3 ? ["mcgg-lukas-bounty"] : [];
    const [diamonds] = (await Campaign.findOne().lean()).rewards;
    const catalogue = actualDrawService.MAGIC_CHESS_REWARD_DEFINITIONS;
    drawServiceMock.isUsableMagicChessProduct = actualDrawService.isUsableMagicChessProduct;
    const weekly = catalogue.find(item => item.rewardId === "mcgg-weekly-card");
    await Campaign.collection.updateOne({}, { $set: {
      configurationVersion: version,
      entriesIssued: 1,
      rewards: [
        { ...diamonds, probability: ({ 2: 33.34, 3: 50, 4: 100, 5: 90 })[version], awardedCount: 1 },
        { ...weekly, probability: version === 5 ? 10 : 0, isActive: version === 5, inventoryLimit: 6, awardedCount: 0 },
        ...retired.map(rewardId => ({ rewardId, probability: version === 2 ? 33.33 : 50, isActive: true, inventoryLimit: 0, awardedCount: 0 })),
      ],
    } });
    const campaign = await actualDrawService.ensureMagicChessDrawCampaign();
    assert.ok(!campaign.rewards.some(reward => retired.includes(reward.rewardId)));
    drawServiceMock.MAGIC_CHESS_REWARD_DEFINITIONS = catalogue;
    assert.equal(weekly.productSku, "web_product_e91952728f17aa7a477e81db");
    const products = new Map(catalogue.map(product => [product.productSku,product]));
    assert.equal(products.size, 14);
    await Package.insertMany([...products.values()].filter(item => !definitions.some(d => d.productSku === item.productSku)).map(item=>({
      supplier: "webbuilder", gameCode: "magic_chess", gameSlug: "magic-chess-gogo",
      supplierProductCode: item.productSku, name: item.rewardName, sellingPrice: 1.90,
      isActive: true, supplierAvailable: true,
    })));
    const state = await service.getMagicChessBoxPublicState();
    assert.equal(state.isOpen, true);
    assert.equal(state.price, 1.29);
    assert.equal(state.rewards.length, 17);
    assert.equal(state.rewards.find(r => r.rewardId === weekly.rewardId).inventoryRemaining, 6);
    let roll = 0;
    for (const reward of campaign.rewards) {
      forcedRoll = roll;
      const { checkout } = await create();
      assert.equal(checkout.reward.key, reward.rewardId);
      assert.equal(checkout.reward.supplierProductCode, reward.productSku);
      assert.equal(checkout.rewards.length, 17);
      roll += Math.round(reward.probability * 100);
    }
    assert.equal(roll, 10000);
    const saved = await Campaign.findOne();
    assert.equal(saved.configurationVersion, 6);
    assert.equal(saved.entriesIssued, 18);
    assert.equal(saved.rewards[0].awardedCount, 2);
    assert.ok(saved.rewards.slice(1).every(reward => reward.awardedCount === 1));
    await Package.updateOne({supplierProductCode:weekly.productSku}, {$set:{supplierStock:4}});
    assert.equal((await service.getMagicChessBoxPublicState()).isOpen,false);
  });
}

async function bundleFixture(count, responses) {
  const sent = [], notifications = [];
  const load = loadTestModules({
    "next/server": { NextResponse: Response },
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "@/lib/services/gameService": {},
    "@/lib/services/playerLookup": {},
    "@/models/FreeFireDrawEntry": { FreeFireDrawEntry: { findOne: async () => null } },
    "@/lib/services/telegramNotificationService": { sendTelegramNotification: async n => notifications.push(n) },
    "@/lib/suppliers/webbuilder": {
      verifyWebBuilderWebhookSignature: () => true,
      sanitizeWebBuilderText: value => String(value),
      createWebBuilderOrder: async order => {
        sent.push(order);
        const status = responses.shift() || "queued";
        if (status === "timeout") throw Error("lost response");
        return { id: "order-" + sent.length, status };
      },
      getWebBuilderOrder: async id => ({ id, status: "succeeded" }),
    },
  }, { process: { env: { WEBBUILDER_API_KEY: "fixture" } } });
  const draw = load("src/lib/services/magicChessDrawService");
  const reward = draw.MAGIC_CHESS_REWARD_DEFINITIONS.find(d => d.rewardId === "mcgg-weekly-card-" + count);
  const entry = await Entry.create({
    campaignId: "paid:RIEL-MC-CARDTEST:1", userId: "12345678", zoneId: "1234", playerName: "Test",
    ...reward, probability: 0.1, providerReference: "RIEL-MC-CARDTEST-1", deliveryStatus: "selected",
  });
  const webhook = load("src/app/api/webhooks/webbuilder/route").POST;
  async function notify(index) {
    const response = await webhook(new Request("http://localhost/webhook", {
      method: "POST", headers: { "x-webbuilder-event": "event-" + index },
      body: JSON.stringify({event:"order.succeeded", data: {
        order_id:"order-" + index, reference:sent[index-1].reference, product_id:reward.productSku, player_id:entry.userId, zone_id:entry.zoneId,
      }}),
    }));
    assert.equal(response.status, 200);
  }
  return { id: String(entry._id), draw, sent, notifications, notify };
}

test("Weekly x5 uses five distinct references and ignores duplicate or late confirmations", async () => {
  const { id, draw, sent, notifications, notify } = await bundleFixture(5, []);
  const first = (await draw.submitMagicChessDrawDelivery(id)).entry;
  assert.equal(sent.length, 1);
  await Promise.all([notify(1), notify(1), draw.refreshMagicChessDrawDelivery(first)]);
  assert.equal(sent.length, 2);
  await notify(1);
  for (const index of [2, 3, 4]) {
    await notify(index);
    const entry = await Entry.findById(id);
    assert.equal(entry.deliveryStatus, "processing");
    assert.equal(entry.deliveredUnits, index);
    assert.equal(notifications.length, 0);
  }
  await notify(5);
  await notify(5);
  const entry = await Entry.findById(id);
  assert.equal(entry.deliveryStatus, "delivered");
  assert.equal(entry.deliveredUnits, 5);
  assert.equal(entry.deliveryAttempts.length, 5);
  assert.ok(entry.deliveryAttempts.every(a => a.status === "delivered"));
  assert.equal(new Set(sent.map(o => o.reference)).size, 5);
  assert.ok(sent.every(o => o.localOrderId === o.reference && o.productId === "web_product_e91952728f17aa7a477e81db"));
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].status, "SUCCESS");
});

test("Weekly x3 retains completed units on partial failure and retries only the missing cards", async () => {
  const { id, draw, sent } = await bundleFixture(3, ["succeeded", "failed", "succeeded", "succeeded"]);
  const failed = (await draw.submitMagicChessDrawDelivery(id)).entry;
  assert.equal(failed.deliveryStatus, "failed");
  assert.equal(failed.deliveredUnits, 1);
  assert.match(failed.deliveryError, /1\/3 cards delivered/);
  await draw.submitMagicChessDrawDelivery(id);
  assert.equal(sent.length, 2);
  const recovered = (await draw.submitMagicChessDrawDelivery(id, true)).entry;
  assert.equal(recovered.deliveryStatus, "delivered");
  assert.equal(recovered.deliveredUnits, 3);
  assert.equal(recovered.deliveryError, undefined);
  assert.equal(new Set(sent.map(o => o.reference)).size, 4);
  assert.deepEqual(recovered.deliveryAttempts.map(a=>a.status), ["delivered","failed","delivered","delivered"]);
});

test("Weekly x2 recovers a lost response with the same idempotency key and no extra award", async () => {
  const { id, draw, sent } = await bundleFixture(2, ["succeeded", "timeout", "succeeded"]);
  const pending = (await draw.submitMagicChessDrawDelivery(id)).entry;
  assert.equal(pending.deliveredUnits, 1);
  assert.equal(pending.providerStatus, "pending_confirmation");
  const recovered = await draw.refreshMagicChessDrawDelivery(pending);
  assert.equal(recovered.deliveryStatus, "delivered");
  assert.equal(sent[1].localOrderId, sent[2].localOrderId);
  assert.equal(recovered.deliveryAttempts.length, 2);
  assert.equal(new Set(sent.map(o => o.localOrderId)).size, 2);
});

test("Magic Chess account recovery checks the order owner and protects saved tokens", async () => {
  const checkoutToken = token();
  const accountId = "telegram:owner";
  const { checkout } = await service.createMagicChessBox("12345678", checkoutToken, "1234", 1, accountId);
  const { orderNumber } = checkout;
  assert.equal((await service.findMagicChessBox({ orderNumber, accountId })).orderNumber, orderNumber);
  await assert.rejects(service.findMagicChessBox({ orderNumber, accountId: "google:other" }), error => error.status === 404);
  await assert.rejects(service.findMagicChessBox(checkoutToken), error => error.status === 403);
});

