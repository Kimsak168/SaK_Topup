// Configure the real MLBB paid box without calling a payment or supplier API.
// Example: node --env-file=.env.local scripts/configure-mlbb-box.mjs --odds 0.34,99,0.33,0.33 --apply
import mongoose from "mongoose";
import { mkdir, writeFile } from "node:fs/promises";

const oddsIndex = process.argv.indexOf("--odds");
const odds = (oddsIndex < 0 ? "" : process.argv[oddsIndex + 1] || "").split(",").map(Number);
if (odds.length !== 4 || odds.some(value => !Number.isFinite(value) || value <= 0 || Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) || odds.reduce((sum, value) => sum + Math.round(value * 100), 0) !== 10000) throw new Error("Provide four positive odds with at most two decimal places totaling 100%.");
const definitions = [
  ["weekly-diamond-pass", "Weekly Diamond Pass", "MLBB_Diamond_Pass", "/images/lucky-draw/mlbb-diamond-pass.webp"],
  ["55-diamonds", "55 Diamonds", "MLBB_55", "/images/mlbb-diamond.webp"],
  ["343-diamonds", "343 Diamonds", "MLBB_343", "/images/mlbb-diamond.webp"],
  ["2987-diamonds", "2,987 Diamonds", "MLBB_2987", "/images/mlbb-diamond.webp"],
];
const output = ".local-backups/lucky-draw-readiness";
try {
  if (!(process.env.VNGZZ2_PRIMARY_API_KEY || process.env.VNGZZ2_PAYMENT_API_KEY || process.env.KHQRPAY_API_KEY)?.trim()) throw new Error("Payment credentials are missing.");
  if (!(process.env.VNGZZ2_GAME_API_KEY || process.env.VNGZZ2_PRIMARY_API_KEY || process.env.VNGZZ2_PAYMENT_API_KEY)?.trim()) throw new Error("Mobile Legends supplier credentials are missing.");
  await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 6000 });
  const db = mongoose.connection.db;
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") throw new Error("A transaction-capable MongoDB deployment is required.");
  const collection = db.collection("mlbbdrawcampaigns");
  const current = await collection.findOne({ key: "mobile-legends" });
  if (!current) throw new Error("Open Mobile Legends availability first to initialize its campaign.");
  const packages = await db.collection("gamepackages").find({ supplier: "vngzz2", $or: [{ gameCode: "mlbb" }, { gameSlug: "mobile-legends" }] }).toArray();
  const rewards = definitions.map(([rewardId, rewardName, productSku, productImage], index) => {
    const product = packages.find(item => item.supplierProductCode === productSku);
    if (!product || typeof product.sellingPrice !== "number" || product.sellingPrice <= 0 || product.isActive === false || product.supplierAvailable === false || product.supplierStock === 0) throw new Error(`Reward product unavailable: ${rewardName}`);
    const previous = current.rewards.find(item => item.rewardId === rewardId);
    if (previous?.inventoryLimit > 0 && previous.awardedCount >= previous.inventoryLimit) throw new Error(`Reward inventory exhausted: ${rewardName}`);
    return { ...previous, rewardId, rewardName, productSku, productImage, gameCategory: "mobile-legends", probability: odds[index], inventoryLimit: previous?.inventoryLimit ?? 0, awardedCount: previous?.awardedCount ?? 0, isActive: true };
  });
  if (current.entriesIssued >= current.maxEntries) throw new Error("Campaign entry capacity is exhausted.");
  const apply = process.argv.includes("--apply");
  if (apply) {
    await mkdir(output, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await writeFile(`${output}/mlbb-campaign-before-${stamp}.json`, JSON.stringify(current, null, 2) + "\n", { flag: "wx" });
    const updated = await collection.updateOne({ _id: current._id, updatedAt: current.updatedAt, entriesIssued: current.entriesIssued, rewards: current.rewards }, { $set: { paidBoxEnabled: true, configurationVersion: 1, rewards, updatedAt: new Date() } });
    if (updated.matchedCount !== 1) throw new Error("Campaign changed during configuration. Refresh and retry.");
  }
  const report = { date: new Date().toISOString(), applied: apply, price: 1.29, paidBoxEnabled: true, freePromotionEnabled: current.isEnabled, rewards: rewards.map(({ rewardName, probability }) => ({ rewardName, probability })), realPaymentsCreated: 0, realSupplierOrdersCreated: 0 };
  await mkdir(output, { recursive: true });
  await writeFile(`${output}/mlbb-live-configuration.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await mongoose.disconnect();
}
