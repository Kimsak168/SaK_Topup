// Targeted catalogue maintenance. Never creates orders, payments, or deliveries.
import "./lib/register-typescript.mjs";
import mongoose from "mongoose";
import { mkdir, writeFile } from "node:fs/promises";
const { connectDB } = await import("../src/lib/mongodb.ts");
const { getVngzzGameConfig, normalizeVngzzGames, normalizeVngzzProducts } = await import("../src/lib/suppliers/vngzz2.ts");
const { syncVngzzCatalogue } = await import("../src/lib/services/vngzzSyncService.ts");
const { Game } = await import("../src/models/Game.ts");
const { GamePackage } = await import("../src/models/GamePackage.ts");

const apply = process.argv.includes("--apply");
const code = "Roblox_GiftsCards";
const { baseUrl, apiKey } = getVngzzGameConfig();
async function readSupplier(path) {
  const response = await fetch(`${baseUrl}/v1/game${path}`, {
    headers: { Accept: "application/json", "X-API-Key": apiKey },
    redirect: "error", signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok || data.success === false || data.status === "error") throw new Error(`Supplier catalogue request failed: HTTP ${response.status}`);
  return data;
}

try {
  // Validate the selected category alone: unrelated malformed categories must
  // not require loosening the application's supplier response validation.
  const catalogue = await readSupplier("/categories");
  const matches = catalogue.categories?.filter(game => game.game_code === code);
  if (matches?.length !== 1) throw new Error("Expected exactly one Roblox gift-card category.");
  const [category] = normalizeVngzzGames({ categories: matches, total: 1 });
  const payload = await readSupplier(`/products?game_code=${encodeURIComponent(code)}`);
  if (payload.game?.game_code !== code) throw new Error("Supplier returned the wrong game.");
  const products = normalizeVngzzProducts(payload);
  if (!products.length) throw new Error("Supplier returned no products; existing records preserved.");

  await connectDB();
  const send = await Game.findOne({ slug: "roblox", supplier: "vngzz2", supplierGameCode: "roblox" }).lean();
  const target = await Game.findOne({ slug: "robux-code", supplier: "vngzz2" }).lean();
  if (!target || !["robux", code].includes(target.supplierGameCode)) throw new Error("Robux Code identity does not match the expected catalogue.");
  if (await Game.exists({ supplier: "vngzz2", supplierGameCode: code, _id: { $ne: target._id } })) throw new Error("Replacement category already has a different game record.");
  const sendFilter = { supplier: "vngzz2", $or: [{ gameSlug: "roblox" }, { gameCode: "roblox" }, { supplierProductCode: /^roblox-send-/ }] };
  const targetFilter = { supplier: "vngzz2", $or: [{ gameSlug: target.slug }, { gameCode: target.supplierGameCode }, { gameCode: code }] };
  const [sendPackages, targetPackages] = await Promise.all([
    GamePackage.find(sendFilter).select("+imageData +imageContentType").lean(),
    GamePackage.find(targetFilter).select("+imageData +imageContentType").lean(),
  ]);
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", removeSendGames: send ? 1 : 0, removeSendPackages: sendPackages.length, previousCodePackages: targetPackages.length, supplierCode: code, fetchedProducts: products.map(p => ({ code: p.product_code, name: p.name, available: p.available })), deliveryField: "Email address" }, null, 2));
  if (apply) {
    const directory = `.local-backups/robux-refresh-${Date.now()}`;
    await mkdir(directory, { recursive: true });
    await writeFile(`${directory}/before.json`, JSON.stringify({ database: mongoose.connection.name, games: [send, target].filter(Boolean), sendPackages, targetPackages }, null, 2));
    await writeFile(`${directory}/supplier.json`, JSON.stringify({ fetchedAt: new Date().toISOString(), category, products }, null, 2));
    await Game.updateOne({ _id: target._id }, { $set: {
      supplierGameCode: code, gameFields: category.game_fields, requiresServer: false,
      userIdLabel: "Email address", description: category.description,
      instruction: "Enter the email address that should receive your Roblox gift code. Check it carefully before paying.",
      type: "voucher", updatedAt: new Date(),
    } });
    const stats = await syncVngzzCatalogue({ gameCode: code, packages: true, source: { games: [category], products: async () => products } });
    if (stats.games.failed || stats.packages.failed) throw new Error(`Catalogue refresh failed. Recovery backup: ${directory}`);
    const currentCodes = products.map(p => p.product_code);
    await GamePackage.updateMany({ ...targetFilter, supplierProductCode: { $nin: currentCodes } }, { $set: { isActive: false, isFeatured: false, supplierAvailable: false, supplierStock: 0, syncedAt: new Date() } });
    // Preserve existing selling prices and activation settings. New supplier
    // products use the existing sync service's margin and inactive defaults.
    await GamePackage.updateMany({ supplier: "vngzz2", gameCode: code }, { $set: { packageType: "voucher" } });
    const removedPackages = await GamePackage.deleteMany({ _id: { $in: sendPackages.map(p => p._id) } });
    const removedGames = send ? await Game.deleteOne({ _id: send._id }) : { deletedCount: 0 };
    const after = await GamePackage.find({ supplier: "vngzz2", gameCode: code }).select("name supplierProductCode supplierAvailable isActive sellingPrice").lean();
    if (after.length !== products.length || await Game.exists({ slug: "roblox" }) || await GamePackage.exists(sendFilter)) throw new Error(`Post-update verification failed. Backup: ${directory}`);
    const result = { backup: directory, removedGames: removedGames.deletedCount, removedPackages: removedPackages.deletedCount, refreshedProducts: after.length, activeProducts: after.filter(p => p.isActive).length, stats };
    await writeFile(`${directory}/result.json`, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
