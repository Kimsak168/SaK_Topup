import test from "node:test";
import assert from "node:assert/strict";
import { loadTestModules } from "../lib/load-test-module.mjs";

const odds = loadTestModules()("src/lib/magicChessOdds");

function adminRoute({ authorized = true, updated = true, inventory = 3, available = true } = {}) {
  const effects = { updates: [], deliveries: [], reads: 0 };
  const reward = { rewardId: "mcgg-55-diamonds", productSku: "mc-sku", probability: 100, awardedCount: inventory, inventoryLimit: 0, isActive: true };
  const mocks = {
    "next/server": { NextResponse: Response },
    "@/lib/auth": { requireAdminAuth: async () => ({ authorized, response: Response.json({ success: false }, { status: 401 }) }) },
    "@/lib/magicChessBoxConfig": { MAGIC_CHESS_BOX: { rewardKeys: [reward.rewardId] } },
    "@/models/MagicChessDrawCampaign": { MagicChessDrawCampaign: {
      findOneAndUpdate: async (...args) => { effects.updates.push(args); return updated ? {} : null; },
    } },
    "@/models/MagicChessDrawEntry": { MagicChessDrawEntry: {} },
    "@/lib/services/magicChessDrawService": {
      MAGIC_CHESS_CAMPAIGN_KEY: "magic-chess",
      MAGIC_CHESS_REWARD_DEFINITIONS: [reward],
      ensureMagicChessDrawCampaign: async () => { effects.reads++; return { rewards: [reward], entriesIssued: 3, updatedAt: "test-version" }; },
      getMagicChessPackages: async () => [{ supplierProductCode: "mc-sku", available }],
      isUsableMagicChessProduct: product => product?.available === true,
      submitMagicChessDrawDelivery: async (...args) => { effects.deliveries.push(args); return { success: true, entry: { deliveryStatus: "processing" } }; },
    },
  };
  const route = loadTestModules(mocks, { process: { env: { WEBBUILDER_API_KEY: "test-key" } } })("src/app/api/admin/magic-chess-draw/route");
  const request = body => new Request("http://localhost/api/admin/magic-chess-draw", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { route, effects, request };
}

const prize = { rewardId: "mcgg-55-diamonds", isActive: true, probability: 100, inventoryLimit: 10 };
const settings = { paidBoxEnabled: true, maxEntries: 1000, rewards: [prize] };

test("Magic Chess admin requires authentication for every operation", async () => {
  const { route, effects, request } = adminRoute({ authorized: false });
  for (const method of ["GET", "PATCH", "POST"]) assert.equal((await route[method](request(settings))).status, 401);
  assert.equal(effects.reads, 0);
  assert.equal(effects.updates.length, 0);
  assert.equal(effects.deliveries.length, 0);
});

test("Magic Chess rejects invalid inventory and entry limits before mutation", async () => {
  const { route, effects, request } = adminRoute();
  for (const patch of [{ maxEntries: 0 }, { maxEntries: 1.5 }, { maxEntries: 100001 }, { rewards: [] }, { rewards: null }, { paidBoxEnabled: "true" }]) {
    assert.equal((await route.PATCH(request({ ...settings, ...patch }))).status, 400);
  }
  for (const patch of [{ inventoryLimit: -1 }, { inventoryLimit: 1000001 }, { inventoryLimit: "10" }, { isActive: null }, { probability: 50.001 }, { probability: "100" }, { probability: -1 }, { probability: 101 }, { rewardId: "55-diamonds" }]) {
    assert.equal((await route.PATCH(request({ ...settings, rewards: [{ ...prize, ...patch }] }))).status, 400);
  }
  assert.equal(effects.updates.length, 0);
});

test("Magic Chess cannot sell invalid odds, unavailable or exhausted rewards", async () => {
  for (const [options, patch, status] of [
    [{}, { rewards: [{ ...prize, isActive: false }] }, 400],
    [{}, { rewards: [{ ...prize, probability: 99.99 }] }, 400],
    [{ available: false }, {}, 409],
    [{ inventory: 10 }, {}, 409],
  ]) {
    const { route, effects, request } = adminRoute(options);
    assert.equal((await route.PATCH(request({ ...settings, ...patch }))).status, status);
    assert.equal(effects.updates.length, 0);
  }
});

test("Magic Chess settings guard the observed counters and preserve awarded quantities", async () => {
  const { route, effects, request } = adminRoute();
  assert.equal((await route.PATCH(request(settings))).status, 200);
  const [filter, update] = effects.updates[0];
  assert.equal(filter.key, "magic-chess");
  assert.equal(filter.entriesIssued, 3);
  assert.equal(filter.updatedAt, "test-version");
  assert.equal(filter.$and[0].rewards.$elemMatch.rewardId, "mcgg-55-diamonds");
  assert.equal(filter.$and[0].rewards.$elemMatch.awardedCount, 3);
  assert.equal(update.$set.rewards[0].awardedCount, 3);
  assert.equal(update.$set.rewards[0].probability, 100);
});

test("Magic Chess reports a conflict when reservations change during a settings save", async () => {
  const { route, request } = adminRoute({ updated: false });
  assert.equal((await route.PATCH(request(settings))).status, 409);
});

test("Magic Chess can pause an unavailable box without contacting the supplier", async () => {
  const { route, effects, request } = adminRoute({ available: false });
  assert.equal((await route.PATCH(request({ ...settings, paidBoxEnabled: false, rewards: [{ ...prize, isActive: false, inventoryLimit: 0 }] }))).status, 200);
  assert.equal(effects.updates[0][1].$set.paidBoxEnabled, false);
  assert.equal(effects.updates[0][1].$set.rewards[0].inventoryLimit, 0);
});

test("Magic Chess delivery retry validates IDs and uses the Magic Chess delivery service", async () => {
  const { route, effects, request } = adminRoute();
  assert.equal((await route.POST(request({ entryId: "invalid", retryFailed: true }))).status, 400);
  assert.equal(effects.deliveries.length, 0);
  const entryId = "0123456789abcdef01234567";
  assert.equal((await route.POST(request({ entryId, retryFailed: true }))).status, 200);
  assert.equal(effects.deliveries[0][0], entryId);
  assert.equal(effects.deliveries[0][1], true);
});

test("Magic Chess weighted selection covers every basis point exactly and excludes zero odds", () => {
  const rewards = [
    { rewardId: "small", isActive: true, probability: 80 },
    { rewardId: "large", isActive: true, probability: 19.99 },
    { rewardId: "rare", isActive: true, probability: 0.01 },
    { rewardId: "zero", isActive: true, probability: 0 },
    { rewardId: "inactive", isActive: false, probability: 100 },
  ];
  const counts = new Map();
  for (let roll = 0; roll < 10_000; roll++) {
    const selected = odds.selectMagicChessReward(rewards, roll);
    assert.ok(selected);
    counts.set(selected.rewardId, (counts.get(selected.rewardId) || 0) + 1);
  }
  assert.deepEqual(Object.fromEntries(counts), { small: 8000, large: 1999, rare: 1 });
  assert.equal(odds.selectMagicChessReward(rewards, -1), null);
  assert.equal(odds.selectMagicChessReward(rewards, 10000), null);
  assert.equal(odds.selectMagicChessReward(rewards, 0.5), null);
});

test("Magic Chess rejects incomplete, duplicate and over-precise probability pools", () => {
  for (const rewards of [[], [{ rewardId: "a", isActive: true, probability: 99.99 }],
    [{ rewardId: "a", isActive: true, probability: 50 }, { rewardId: "a", isActive: true, probability: 50 }],
    [{ rewardId: "a", isActive: true, probability: 99.999 }, { rewardId: "b", isActive: true, probability: 0.001 }],
  ]) {
    assert.equal(odds.hasValidMagicChessOdds(rewards), false);
    assert.equal(odds.selectMagicChessReward(rewards, 0), null);
  }
});

function campaignService(existing = null, conflict = false) {
  const effects = { writes: [] };
  const service = loadTestModules({
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/MagicChessDrawCampaign": { MagicChessDrawCampaign: {
      findOne: async () => existing,
      create: async campaign => campaign,
      findOneAndUpdate: async (filter, update) => {
        effects.writes.push({ filter, update });
        return conflict ? null : { ...existing, ...update.$set };
      },
    } },
    "@/models/MagicChessDrawEntry": { MagicChessDrawEntry: { collection: { createIndex: async () => {} } } },
    "@/models/GamePackage": { GamePackage: {} },
    "@/lib/services/gameService": {},
    "@/lib/services/playerLookup": {},
    "@/lib/suppliers/webbuilder": {},
  })("src/lib/services/magicChessDrawService");
  return { service, effects };
}

function assertMagicChessDefaultOdds(rewards) {
  assert.ok(!rewards.some(reward => ["mcgg-battle-discounts", "mcgg-lukas-bounty"].includes(reward.rewardId)));
  const active = rewards.filter(reward => reward.isActive);
  assert.deepEqual(Object.fromEntries(active.map(reward => [reward.rewardId, reward.probability])), {
    "mcgg-55-diamonds": 40, "mcgg-86-diamonds": 26, "mcgg-165-diamonds": 10, "mcgg-172-diamonds": 6,
    "mcgg-257-diamonds": 4, "mcgg-275-diamonds": 3, "mcgg-344-diamonds": 2,
    "mcgg-weekly-card": 3.5, "mcgg-516-diamonds": 1.5, "mcgg-565-diamonds": 1,
    "mcgg-706-diamonds": 0.8, "mcgg-weekly-card-2": 0.7, "mcgg-1060-diamonds": 0.5,
    "mcgg-1346-diamonds": 0.4, "mcgg-1825-diamonds": 0.3, "mcgg-weekly-card-3": 0.2,
    "mcgg-weekly-card-5": 0.1,
  });
  assert.equal(odds.hasValidMagicChessOdds(rewards), true);
  assert.ok(rewards.filter(reward => !reward.isActive).every(reward => reward.probability === 0));
}

test("all 10,000 rolls match the 17 Magic Chess chart prizes and gallery", async () => {
  const { service } = campaignService();
  const campaign = await service.ensureMagicChessDrawCampaign();
  assertMagicChessDefaultOdds(campaign.rewards);
  const counts = new Map();
  for (let roll = 0; roll < 10_000; roll++) {
    const reward = odds.selectMagicChessReward(campaign.rewards, roll);
    counts.set(reward.rewardId, 1 + (counts.get(reward.rewardId) ?? 0));
  }
  const { MAGIC_CHESS_PACKAGE_ROWS } = loadTestModules()("src/lib/magicChessBoxConfig");
  const gallery = MAGIC_CHESS_PACKAGE_ROWS.flat();
  assert.equal(gallery.length, 17);
  assert.equal(counts.size, 17);
  for (const reward of campaign.rewards) {
    assert.equal(counts.get(reward.rewardId), Math.round(reward.probability * 100));
    const tile = gallery.find(item => item.key === reward.rewardId);
    assert.ok(tile.image && tile.label);
    assert.equal(reward.rewardName, tile.label);
    assert.equal(reward.productImage, tile.image);
  }
  assert.ok(!service.MAGIC_CHESS_REWARD_DEFINITIONS.some(item => ["mcgg-battle-discounts", "mcgg-lukas-bounty"].includes(item.rewardId)));
  assert.equal(campaign.configurationVersion, odds.MAGIC_CHESS_ODDS_CONFIGURATION_VERSION);
});

test("the Weekly Card migration preserves counters, limits and campaign sales status", async () => {
  const existing = {
    _id: "campaign", configurationVersion: 1, updatedAt: new Date(), entriesIssued: 7,
    paidBoxEnabled: false, maxEntries: 500,
    rewards: [{ rewardId: "mcgg-55-diamonds", probability: 100, isActive: true, inventoryLimit: 80, awardedCount: 7 }],
  };
  const { service, effects } = campaignService(existing);
  const campaign = await service.ensureMagicChessDrawCampaign();
  assertMagicChessDefaultOdds(campaign.rewards);
  assert.equal(campaign.entriesIssued, 7);
  assert.equal(campaign.paidBoxEnabled, false);
  assert.equal(campaign.maxEntries, 500);
  assert.equal(campaign.rewards[0].awardedCount, 7);
  assert.equal(campaign.rewards[0].inventoryLimit, 80);
  assert.equal(effects.writes[0].filter.entriesIssued, 7);
  assert.equal(effects.writes[0].filter.$and[0].rewards.$elemMatch.awardedCount, 7);
});

test("the preset migration fails on a concurrent reservation and preserves later admin edits", async () => {
  const existing = {
    _id: "campaign", configurationVersion: 1, updatedAt: new Date(), entriesIssued: 0,
    rewards: [{ rewardId: "mcgg-55-diamonds", productSku: "web_product_728d7bb2d3093c3b5510d54b", probability: 100, isActive: true, inventoryLimit: 0, awardedCount: 0 }],
  };
  const conflicted = campaignService(existing, true);
  await assert.rejects(conflicted.service.ensureMagicChessDrawCampaign(), /changed while applying/);
  const customized = { ...existing, configurationVersion: odds.MAGIC_CHESS_ODDS_CONFIGURATION_VERSION };
  const { service, effects } = campaignService(customized);
  assert.equal(await service.ensureMagicChessDrawCampaign(), customized);
  assert.equal(effects.writes.length, 0);
});
