import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import vm from "node:vm";
import realCrypto from "node:crypto";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loader(mocks = {}) {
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
    "@/models/MlbbDrawCampaign": { MlbbDrawCampaign: {} },
    "@/models/MlbbDrawEntry": { MlbbDrawEntry: {} },
    "@/lib/services/gameService": { getNormalizedPackages: async () => [] },
    "@/lib/suppliers/vngzz2": {},
  })("src/lib/services/mlbbDrawService.ts");
}

test("MLBB draw pool uses exact catalog SKUs and only MLBB artwork", () => {
  const service = serviceWithRoll(0);
  assert.deepEqual(Array.from(service.MLBB_REWARD_DEFINITIONS, ({ rewardId, rewardName, productSku, productImage }) => ({ rewardId, rewardName, productSku, productImage })), [
    { rewardId: "weekly-diamond-pass", rewardName: "Weekly Diamond Pass", productSku: "MLBB_Diamond_Pass", productImage: "/images/packages/mlbb-diamond-pass.webp" },
    { rewardId: "55-diamonds", rewardName: "55 Diamonds", productSku: "MLBB_55", productImage: "/images/mlbb-diamond.webp" },
    { rewardId: "343-diamonds", rewardName: "343 Diamonds", productSku: "MLBB_343", productImage: "/images/mlbb-diamond.webp" },
    { rewardId: "2987-diamonds", rewardName: "2987 Diamonds", productSku: "MLBB_2987", productImage: "/images/mlbb-diamond.webp" },
  ]);
});

test("MLBB selection uses secure weighted boundaries and requires configured 100% odds", () => {
  const rewards = [
    { rewardId: "weekly-diamond-pass", probability: 25 },
    { rewardId: "55-diamonds", probability: 25 },
    { rewardId: "343-diamonds", probability: 30 },
    { rewardId: "2987-diamonds", probability: 20 },
  ];
  assert.equal(serviceWithRoll(0).chooseMlbbDrawReward(rewards).rewardId, "weekly-diamond-pass");
  assert.equal(serviceWithRoll(2500).chooseMlbbDrawReward(rewards).rewardId, "55-diamonds");
  assert.equal(serviceWithRoll(5000).chooseMlbbDrawReward(rewards).rewardId, "343-diamonds");
  assert.equal(serviceWithRoll(8000).chooseMlbbDrawReward(rewards).rewardId, "2987-diamonds");
  assert.equal(serviceWithRoll(0).chooseMlbbDrawReward(rewards.slice(1)), null);
});

test("MLBB User ID and Zone ID are validated separately", () => {
  const service = serviceWithRoll(0);
  assert.deepEqual(JSON.parse(JSON.stringify(service.normalizeMlbbDrawAccount("12345678", "1234"))), { userId: "12345678", zoneId: "1234" });
  for (const invalid of [["12345", "1234"], ["123456", "123"], ["123456", "123456"], ["abc123", "1234"], [12345678, "1234"]]) {
    assert.equal(service.normalizeMlbbDrawAccount(...invalid), null);
  }
});

test("MLBB entry API fails closed and does not verify or deliver when campaign is disabled", async () => {
  const effects = { verified: 0, created: 0, delivered: 0, isOpen: false };
  const service = {
    normalizeMlbbDrawAccount: (userId, zoneId) => typeof userId === "string" && typeof zoneId === "string" && /^\d{6,20}$/.test(userId) && /^\d{4,5}$/.test(zoneId) ? { userId, zoneId } : null,
    getMlbbDrawPublicState: async () => ({ isOpen: effects.isOpen, notice: "closed" }),
    verifyMlbbDrawAccount: async () => { effects.verified += 1; return { success: true, playerName: "Sandbox Player" }; },
    createMlbbDrawEntry: async () => { effects.created += 1; return { created: true, entry: { _id: "0123456789abcdef01234567" } }; },
    submitMlbbDrawDelivery: async () => { effects.delivered += 1; return { entry: {} }; },
    publicMlbbDrawEntry: (entry) => entry,
  };
  const { POST } = loader({
    "next/server": { NextResponse: Response },
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/MlbbDrawEntry": { MlbbDrawEntry: {} },
    "@/lib/services/mlbbDrawService": service,
  })("src/app/api/mlbb-draw/route.ts");
  const post = (body) => POST(new Request("http://localhost/api/mlbb-draw", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));

  const invalid = await post({ userId: "12", zoneId: "1234" });
  assert.equal(invalid.status, 400);
  const closed = await post({ userId: "12345678", zoneId: "1234" });
  assert.equal(closed.status, 503);
  assert.deepEqual(effects, { verified: 0, created: 0, delivered: 0, isOpen: false });
});

test("MLBB sandbox delivery forwards the selected SKU, verified account, and zone with stable idempotency", async () => {
  const sandbox = {
    calls: [],
    entry: {
      _id: "0123456789abcdef01234567",
      deliveryStatus: "selected",
      productSku: "MLBB_55",
      userId: "12345678",
      zoneId: "1234",
      providerReference: "MLBBDRAW-SANDBOX-1",
      deliveryAttempts: [],
    },
  };
  const provider = {
    createVngzzOrder: async (input) => {
      sandbox.calls.push(input);
      return { id: "sandbox-provider-order-1", status: "processing", supplierStatus: "processing", message: "sandbox pending" };
    },
    checkVngzzOrder: async () => ({ id: "sandbox-provider-order-1", status: "processing", supplierStatus: "processing", message: "sandbox pending" }),
    checkVngzzPlayer: async () => ({ valid: true, username: "Sandbox Player" }),
    isVngzzGameConfigured: () => true,
  };
  const model = {
    findById: async () => sandbox.entry,
    findOneAndUpdate: async (_query, update) => {
      Object.assign(sandbox.entry, update.$set);
      if (update.$push?.deliveryAttempts) sandbox.entry.deliveryAttempts.push(update.$push.deliveryAttempts);
      for (const [path, value] of Object.entries(update.$set || {})) {
        const match = path.match(/^deliveryAttempts\.\$\[attempt\]\.(.+)$/);
        if (match && sandbox.entry.deliveryAttempts[0]) sandbox.entry.deliveryAttempts[0][match[1]] = value;
      }
      return sandbox.entry;
    },
  };
  const service = loader({
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/MlbbDrawCampaign": { MlbbDrawCampaign: {} },
    "@/models/MlbbDrawEntry": { MlbbDrawEntry: model },
    "@/lib/services/gameService": { getNormalizedPackages: async () => [] },
    "@/lib/suppliers/vngzz2": provider,
  })("src/lib/services/mlbbDrawService.ts");

  process.env.VNGZZ2_GAME_API_KEY = "sandbox-only-test-key";
  try {
    const result = await service.submitMlbbDrawDelivery(sandbox.entry._id);
    assert.equal(result.entry.deliveryStatus, "processing");
    assert.equal(result.entry.providerOrderId, "sandbox-provider-order-1");
    assert.equal(sandbox.calls.length, 1);
    assert.deepEqual(
      { productCode: sandbox.calls[0].productCode, playerId: sandbox.calls[0].playerId, serverId: sandbox.calls[0].serverId, reference: sandbox.calls[0].reference },
      { productCode: "MLBB_55", playerId: "12345678", serverId: "1234", reference: "MLBBDRAW-SANDBOX-1" },
    );
  } finally {
    delete process.env.VNGZZ2_GAME_API_KEY;
  }
});
