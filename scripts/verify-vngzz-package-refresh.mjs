// Real supplier adapter + isolated MongoDB against the local Postman simulation.
import "./lib/register-typescript.mjs";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
const base = process.argv[2] || "http://127.0.0.1:4902/suppliers";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+\/suppliers$/);
process.env.VNGZZ2_GAME_BASE_URL = `${base}/vngzz2/api`;
process.env.VNGZZ2_GAME_API_KEY = "catalogue-simulation-key";
process.env.MONGODB_DB_NAME = "package_refresh_simulation";
const database = await MongoMemoryServer.create();
process.env.MONGODB_URI = database.getUri();
try {
  const { connectDB } = await import("../src/lib/mongodb.ts");
  const { Game } = await import("../src/models/Game.ts");
  const { GamePackage } = await import("../src/models/GamePackage.ts");
  const { syncVngzzCatalogue } = await import("../src/lib/services/vngzzSyncService.ts");
  await connectDB();
  for (const code of ["mlbb", "freefire_sgmy", "inactive", "free-fire-likes"]) {
    await Game.create({ supplier: "vngzz2", supplierGameCode: code, slug: `custom-${code}`, name: code,
      image: "/custom.png", isActive: code !== "inactive", gameFields: ["userid"], checkoutSupported: true });
  }
  const seed = await GamePackage.create({ supplier: "vngzz2", gameCode: "mlbb", gameSlug: "custom-mlbb",
    supplierProductCode: "shared-product", name: "My diamonds", sellingPrice: 9.99, isActive: false,
    customImage: "/custom-package.png", adminConfigured: true });
  await GamePackage.create({ supplier: "vngzz2", gameCode: "inactive", gameSlug: "custom-inactive",
    supplierProductCode: "unrelated", name: "Unrelated", sellingPrice: 7, supplierAvailable: true });
  await fetch(`${base}/test/mode?value=broken-categories`);
  const requestOffset = (await (await fetch(`${base}/test/state`)).json()).requests.length;
  const selected = await syncVngzzCatalogue({ packages: true, gameCode: "custom-mlbb" });
  assert.equal(selected.packages.updated, 1);
  assert.equal(selected.packages.failed, 0);
  const active = await syncVngzzCatalogue({ packages: true, onlyActiveGames: true });
  assert.equal(active.games.total, 2, "Skip manual likes and inactive games");
  assert.equal(active.packages.failed, 0);
  const after = await GamePackage.findById(seed._id).lean();
  assert.equal(after.sellingPrice, 9.99);
  assert.equal(after.isActive, false);
  assert.equal(after.name, "My diamonds");
  assert.equal(after.customImage, "/custom-package.png");
  assert.equal(after.buyingPrice, 0.76);
  assert.equal((await Game.findOne({ supplierGameCode: "inactive" }).lean()).checkoutSupported, true);
  assert.equal((await GamePackage.findOne({ gameCode: "inactive" }).lean()).supplierAvailable, true);
  const requests = (await (await fetch(`${base}/test/state`)).json()).requests.slice(requestOffset);
  assert.equal(requests.some(r => r.path.endsWith("/categories")), false);
  assert.ok(requests.every(r => r.method === "GET"));
  await assert.rejects(syncVngzzCatalogue({ packages: true }), /invalid or duplicate game/);
  await fetch(`${base}/test/mode?value=incomplete`);
  const before = JSON.stringify(await GamePackage.find({}).sort({ _id: 1 }).lean());
  assert.equal((await syncVngzzCatalogue({ packages: true, gameCode: "mlbb" })).packages.failed, 1);
  assert.equal(JSON.stringify(await GamePackage.find({}).sort({ _id: 1 }).lean()), before, "Failed products preserve all package data");
  console.log("VNGZZ2 package refresh simulation passed: selected and active games bypass broken categories; manual/inactive games, prices, artwork and toggles preserved; malformed full catalogues and incomplete products rejected. No provider purchases.");
} finally { await mongoose.disconnect(); await database.stop(); }
