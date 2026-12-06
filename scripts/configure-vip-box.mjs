// Updates VIP reward odds only. No payment or supplier API calls.
// Order: Weekly, 11500 Diamonds, Monthly, 3-in-1.
import mongoose from "mongoose";
import { mkdir, writeFile } from "node:fs/promises";

const index = process.argv.indexOf("--odds");
const odds = (index < 0 ? "" : process.argv[index + 1] || "").split(",").map(Number);
if (odds.length !== 4 || odds.some(value => !Number.isFinite(value) || value < 0 || Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) || odds.reduce((sum, value) => sum + Math.round(value * 100), 0) !== 10000) throw new Error("Four nonnegative odds totaling 100% are required (maximum two decimal places).");
const boxIndex = process.argv.indexOf("--box");
const box = boxIndex < 0 ? "vip" : process.argv[boxIndex + 1];
if (!["standard", "vip"].includes(box)) throw new Error("Box must be standard or vip.");
const campaignKey = box === "standard" ? "free-fire" : "free-fire-vip";
const keys = box === "standard" ? ["weekly-lite", "weekly", "monthly", "3-in-1"] : ["weekly", "diamonds-11500", "monthly", "3-in-1"];
try {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB_NAME, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 6000 });
  const campaigns = mongoose.connection.db.collection("freefiredrawcampaigns");
  const current = await campaigns.findOne({ key: campaignKey });
  if (!current || current.rewards.length !== 4 || keys.some(key => current.rewards.filter(reward => reward.key === key).length !== 1)) throw new Error("VIP campaign must contain each of its four rewards exactly once.");
  const rewards = current.rewards.map(reward => ({ ...reward, probability: odds[keys.indexOf(reward.key)] }));
  const applied = process.argv.includes("--apply");
  const output = ".local-backups/lucky-draw-readiness";
  await mkdir(output, { recursive: true });
  if (applied) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await writeFile(`${output}/${box}-campaign-before-${stamp}.json`, JSON.stringify(current, null, 2) + "\n", { flag: "wx" });
    const result = await campaigns.updateOne({ _id: current._id, updatedAt: current.updatedAt, entriesIssued: current.entriesIssued, rewards: current.rewards }, { $set: { rewards, updatedAt: new Date() } });
    if (result.matchedCount !== 1) throw new Error("VIP campaign changed while saving. Refresh and retry.");
  }
  const report = { applied, box, rewards: rewards.map(({ key, probability }) => ({ key, probability })), realPaymentsCreated: 0, realSupplierOrdersCreated: 0 };
  await writeFile(`${output}/${box}-odds-configuration.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await mongoose.disconnect();
}
