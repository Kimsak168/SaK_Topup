import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import vm from "node:vm";
import realCrypto from "node:crypto";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loader(mocks = {}, globals = {}) {
  const modules = new Map();
  const load = (filename) => {
    filename = resolve(filename);
    if (!filename.endsWith(".ts") && !filename.endsWith(".js")) filename += ".ts";
    if (modules.has(filename)) return modules.get(filename).exports;
    const loadedModule = { exports: {} };
    modules.set(filename, loadedModule);
    const source = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const localRequire = (name) => {
      if (name in mocks) return mocks[name];
      if (name === "server-only") return {};
      if (name.startsWith("@/")) return load(resolve("src", name.slice(2)));
      if (name.startsWith(".")) return load(resolve(dirname(filename), name));
      return require(name);
    };
    vm.runInNewContext(source, {
      module: loadedModule, exports: loadedModule.exports, require: localRequire,
      process, console, Buffer, URL, setTimeout, clearTimeout, AbortSignal,
      ...globals,
    }, { filename });
    return loadedModule.exports;
  };
  return load;
}

function serviceWithRoll(roll) {
  const crypto = { ...realCrypto, randomInt: () => roll };
  return loader({
    crypto,
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/FreeFireDrawCampaign": { FreeFireDrawCampaign: {} },
    "@/models/FreeFireDrawEntry": { FreeFireDrawEntry: {} },
    "@/models/GamePackage": { GamePackage: {} },
    "@/lib/suppliers/webbuilder": {},
  })("src/lib/services/freeFireDrawService.ts");
}

test("Free Fire reward selection uses server crypto-weighted boundaries", () => {
  const rewards = [
    { key: "weekly", probability: 25 },
    { key: "weekly-lite", probability: 25 },
    { key: "monthly", probability: 40 },
    { key: "3-in-1", probability: 10 },
  ];
  assert.equal(serviceWithRoll(0).chooseFreeFireDrawReward(rewards).key, "weekly");
  assert.equal(serviceWithRoll(250_000).chooseFreeFireDrawReward(rewards).key, "weekly-lite");
  assert.equal(serviceWithRoll(500_000).chooseFreeFireDrawReward(rewards).key, "monthly");
  assert.equal(serviceWithRoll(900_000).chooseFreeFireDrawReward(rewards).key, "3-in-1");
  assert.equal(serviceWithRoll(0).chooseFreeFireDrawReward([]), null);

  const liveOdds = [
    { key: "diamonds-25", probability: 40 },
    { key: "weekly-lite", probability: 50 },
    { key: "weekly-lite-2", probability: 10 },
    { key: "weekly-lite-3", probability: 0 },
    { key: "diamonds-5600", probability: 0 },
  ];
  assert.equal(serviceWithRoll(0).chooseFreeFireDrawReward(liveOdds).key, "diamonds-25");
  assert.equal(serviceWithRoll(399_999).chooseFreeFireDrawReward(liveOdds).key, "diamonds-25");
  assert.equal(serviceWithRoll(400_000).chooseFreeFireDrawReward(liveOdds).key, "weekly-lite");
  assert.equal(serviceWithRoll(899_999).chooseFreeFireDrawReward(liveOdds).key, "weekly-lite");
  assert.equal(serviceWithRoll(900_000).chooseFreeFireDrawReward(liveOdds).key, "weekly-lite-2");
  assert.equal(serviceWithRoll(999_999).chooseFreeFireDrawReward(liveOdds).key, "weekly-lite-2");
});

test("Free Fire reward mapping maps all 15 standard packages and rejects unrelated products", () => {
  const service = serviceWithRoll(0);
  assert.equal(service.rewardKeyForName("25"), "diamonds-25");
  assert.equal(service.rewardKeyForName("Weekly Lite"), "weekly-lite");
  assert.equal(service.rewardKeyForName("Weekly Lite ×2"), "weekly-lite-2");
  assert.equal(service.rewardKeyForName("Weekly Lite ×3"), "weekly-lite-3");
  assert.equal(service.rewardKeyForName("100"), "diamonds-100");
  assert.equal(service.rewardKeyForName("Weekly Lite ×5"), "weekly-lite-5");
  assert.equal(service.rewardKeyForName("Weekly Membership"), "weekly");
  assert.equal(service.rewardKeyForName("310"), "diamonds-310");
  assert.equal(service.rewardKeyForName("Weekly ×2"), "weekly-2");
  assert.equal(service.rewardKeyForName("520"), "diamonds-520");
  assert.equal(service.rewardKeyForName("Weekly ×3"), "weekly-3");
  assert.equal(service.rewardKeyForName("Monthly Membership"), "monthly");
  assert.equal(service.rewardKeyForName("Weekly ×5"), "weekly-5");
  assert.equal(service.rewardKeyForName("3in1"), "3-in-1");
  assert.equal(service.rewardKeyForName("5600"), "diamonds-5600");
  assert.equal(service.rewardKeyForName("Level Up Package - Level 6"), null);
  assert.equal(service.rewardKeyForName("500 Diamonds"), null);
  assert.equal(service.rewardKeyForName("Monthly ×2"), null);
});

test("Free Fire Player IDs must be numeric and within the expected length", () => {
  const service = serviceWithRoll(0);
  assert.equal(service.normalizeFreeFirePlayerId("123456"), "123456");
  assert.equal(service.normalizeFreeFirePlayerId("12345678901234567890"), "12345678901234567890");
  for (const invalid of ["", "12345", "123456789012345678901", "12abc456", 123456]) {
    assert.equal(service.normalizeFreeFirePlayerId(invalid), null);
  }
});

test("draw entry route fails closed when the campaign is closed and returns server result when open", async () => {
  const effects = { verification: 0, draw: 0, delivery: 0, isOpen: false };
  const service = {
    normalizeFreeFirePlayerId: (value) => typeof value === "string" && /^\d{6,20}$/.test(value) ? value : null,
    getFreeFireDrawPublicState: async () => ({ isOpen: effects.isOpen, notice: "closed" }),
    verifyFreeFirePlayer: async (playerId) => { effects.verification += 1; return { success: true, playerName: `Player ${playerId}` }; },
    createFreeFireDrawEntry: async (playerId, playerName) => {
      effects.draw += 1;
      return { created: true, entry: { _id: { toString: () => "0123456789abcdef01234567" }, campaignId: "ff-test", playerId, playerName, rewardKey: "weekly", rewardLabel: "Weekly", probability: 25, deliveryStatus: "selected" } };
    },
    submitFreeFireDrawDelivery: async () => {
      effects.delivery += 1;
      return { success: true, entry: { _id: "0123456789abcdef01234567", deliveryStatus: "processing", providerStatus: "queued" } };
    },
  };
  const { POST } = loader({
    "next/server": { NextResponse: Response },
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/FreeFireDrawEntry": { FreeFireDrawEntry: {} },
    "@/lib/services/freeFireDrawService": service,
  })("src/app/api/free-fire-draw/route.ts");

  const post = (playerId) => POST(new Request("http://localhost/api/free-fire-draw", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ playerId }),
  }));
  const invalid = await post("12abc456");
  assert.equal(invalid.status, 400);
  const closed = await post("12345678");
  assert.equal(closed.status, 503);
  assert.equal(effects.verification, 0);
  assert.equal(effects.draw, 0);

  effects.isOpen = true;
  const accepted = await post("12345678");
  const body = await accepted.json();
  assert.equal(accepted.status, 201);
  assert.equal(body.entry.rewardKey, "weekly");
  assert.equal(body.entry.deliveryStatus, "processing");
  assert.deepEqual(effects, { verification: 1, draw: 1, delivery: 1, isOpen: true });
});
