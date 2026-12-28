import "server-only";
import crypto from "crypto";
import { connectDB } from "@/lib/mongodb";
import {
  MagicChessDrawCampaign,
  type IMagicChessDrawCampaign,
  type IMagicChessDrawReward,
  type MagicChessDrawRewardId,
} from "@/models/MagicChessDrawCampaign";
import {
  MagicChessDrawEntry,
  type IMagicChessDrawEntry,
  type MagicChessDrawDeliveryStatus,
} from "@/models/MagicChessDrawEntry";
import { checkWebBuilderPlayer, createWebBuilderOrder, getWebBuilderOrder } from "@/lib/suppliers/webbuilder";
import { getNormalizedPackages } from "@/lib/services/gameService";
import { lookupG2BulkPlayer, VERIFICATION_DEADLINE_MS } from "@/lib/services/playerLookup";
import { GamePackage } from "@/models/GamePackage";
import { buildVerifyCacheKey, getCachedVerifyResult, setCachedVerifyResult } from "./playerVerifyCache";
import { MAGIC_CHESS_ARTWORK, MAGIC_CHESS_LABELS } from "@/lib/magicChessBoxConfig";
import { MAGIC_CHESS_REWARD_KEYS, magicChessUnits, MAGIC_CHESS_DEFAULT_ODDS, MAGIC_CHESS_ODDS_CONFIGURATION_VERSION } from "@/lib/magicChessOdds";

export const MAGIC_CHESS_CAMPAIGN_KEY = "magic-chess" as const;
const DEFAULT_MAGIC_CHESS_VERIFY_PRODUCT_ID = "web_product_728d7bb2d3093c3b5510d54b";

function isWebBuilderConfigured() {
  return Boolean(process.env.WEBBUILDER_API_KEY?.trim());
}

const weeklySku = "web_product_e91952728f17aa7a477e81db";
const rewardProducts: Record<MagicChessDrawRewardId, string> = {
  "mcgg-55-diamonds": DEFAULT_MAGIC_CHESS_VERIFY_PRODUCT_ID,
  "mcgg-86-diamonds": "web_product_584e5ff9b77a8d9889bc2d0f",
  "mcgg-165-diamonds": "web_product_bc9e60c69b3347d7c99580e7",
  "mcgg-172-diamonds": "web_product_8867d13c43a4dad4937691b2",
  "mcgg-257-diamonds": "web_product_c0fa2460a90ac9152b4570ac",
  "mcgg-275-diamonds": "web_product_5d53696b51907ee9e57207f0",
  "mcgg-344-diamonds": "web_product_319ab85293fae6ec6ccf2772",
  "mcgg-516-diamonds": "web_product_06ad7cca13157d48c951e639",
  "mcgg-565-diamonds": "web_product_2511d55baff02524a392e491",
  "mcgg-706-diamonds": "web_product_99892f90d8707b0dd4f9cff6",
  "mcgg-1060-diamonds": "web_product_f4f94b5a40217088fa7b1001",
  "mcgg-1346-diamonds": "web_product_32239ebfda162fb353b81fa9",
  "mcgg-1825-diamonds": "web_product_5ad6b795bbe4224a3a9adc8d",
  "mcgg-weekly-card": weeklySku,
  "mcgg-weekly-card-2": weeklySku,
  "mcgg-weekly-card-3": weeklySku,
  "mcgg-weekly-card-5": weeklySku,
};

export const MAGIC_CHESS_REWARD_DEFINITIONS = MAGIC_CHESS_REWARD_KEYS.map(rewardId => ({
  rewardId,
  rewardName: MAGIC_CHESS_LABELS[rewardId],
  productSku: rewardProducts[rewardId],
  productImage: MAGIC_CHESS_ARTWORK[rewardId],
}));

let indexesPromise: Promise<void> | null = null;

async function ensureIndexes() {
  if (!indexesPromise) {
    indexesPromise = Promise.all([
      MagicChessDrawEntry.collection.createIndex({ campaignId: 1, userId: 1, zoneId: 1 }, { unique: true }),
      MagicChessDrawEntry.collection.createIndex({ providerReference: 1 }, { unique: true }),
      MagicChessDrawEntry.collection.createIndex({ "deliveryAttempts.providerOrderId": 1 }, { sparse: true }),
      MagicChessDrawEntry.collection.createIndex({ deliveryStatus: 1, createdAt: -1 }),
    ]).then(() => undefined).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  await indexesPromise;
}

export async function getMagicChessPackages() {
  const skus = Array.from(new Set(MAGIC_CHESS_REWARD_DEFINITIONS.map((reward) => reward.productSku)));
  const skuSet = new Set(skus);
  const packages = await getNormalizedPackages("webbuilder", "magic_chess").catch(() => []);
  const filtered = packages.filter((product) => skuSet.has(product.supplierProductCode));
  if (filtered.length >= skus.length) return filtered;

  await connectDB();
  const dbPackages = await GamePackage.find({
    supplier: "webbuilder",
    supplierProductCode: { $in: skus },
    $or: [{ gameCode: "magic_chess" }, { gameSlug: "magic-chess-gogo" }, { gameSlug: "magic_chess" }],
  })
    .select("supplierProductCode name sellingPrice isActive supplierAvailable supplierStock customImage")
    .lean();

  const normalizedSkus = new Set(filtered.map((product) => product.supplierProductCode));
  return [
    ...filtered,
    ...dbPackages.filter((pkg) => !normalizedSkus.has(pkg.supplierProductCode)).map((pkg) => ({
      supplierProductCode: pkg.supplierProductCode,
      name: pkg.name,
      customImage: pkg.customImage,
      sellingPrice: pkg.sellingPrice,
      isAvailable: pkg.isActive !== false && pkg.supplierAvailable !== false && pkg.supplierStock !== 0,
      isActive: pkg.isActive,
      supplierAvailable: pkg.supplierAvailable,
      supplierStock: pkg.supplierStock,
    })),
  ];
}

export async function ensureMagicChessDrawCampaign(): Promise<IMagicChessDrawCampaign> {
  await connectDB();
  await ensureIndexes();
  const existing = await MagicChessDrawCampaign.findOne({ key: MAGIC_CHESS_CAMPAIGN_KEY });
  if (existing) {
    if (Number(existing.configurationVersion || 0) < MAGIC_CHESS_ODDS_CONFIGURATION_VERSION) {
      const rewards = MAGIC_CHESS_REWARD_DEFINITIONS.map(definition => {
        const saved = existing.rewards.find(reward => reward.rewardId === definition.rewardId);
        const probability = MAGIC_CHESS_DEFAULT_ODDS[definition.rewardId] ?? 0;
        return {
          ...definition,
          gameCategory: "magic-chess" as const,
          probability,
          isActive: probability > 0,
          inventoryLimit: saved?.inventoryLimit ?? 0,
          awardedCount: saved?.awardedCount ?? 0,
        };
      });
      const updated = await MagicChessDrawCampaign.findOneAndUpdate({
        _id: existing._id,
        $or: [
          { configurationVersion: { $lt: MAGIC_CHESS_ODDS_CONFIGURATION_VERSION } },
          { configurationVersion: { $exists: false } },
        ],
        updatedAt: existing.updatedAt,
        entriesIssued: existing.entriesIssued,
        $and: existing.rewards.map(reward => ({ rewards: { $elemMatch: { rewardId: reward.rewardId, awardedCount: reward.awardedCount } } })),
      }, { $set: { rewards, configurationVersion: MAGIC_CHESS_ODDS_CONFIGURATION_VERSION } }, { returnDocument: "after", runValidators: true });
      if (!updated) throw new Error("The Magic Chess campaign changed while applying its odds. Retry the request.");
      return updated;
    }
    let changed = false;
    const definitionsById = new Map(MAGIC_CHESS_REWARD_DEFINITIONS.map((item) => [item.rewardId, item]));
    for (const reward of existing.rewards) {
      const def = definitionsById.get(reward.rewardId);
      if (def && reward.productSku !== def.productSku && def.productSku.startsWith("web_product_")) {
        reward.productSku = def.productSku;
        changed = true;
      }
    }
    if (changed) await existing.save();
    return existing;
  }

  const rewards: IMagicChessDrawReward[] = MAGIC_CHESS_REWARD_DEFINITIONS.map((definition) => ({
    ...definition,
    gameCategory: "magic-chess",
    probability: MAGIC_CHESS_DEFAULT_ODDS[definition.rewardId] ?? 0,
    inventoryLimit: 0,
    awardedCount: 0,
    isActive: (MAGIC_CHESS_DEFAULT_ODDS[definition.rewardId] ?? 0) > 0,
  }));

  try {
    return await MagicChessDrawCampaign.create({
      key: MAGIC_CHESS_CAMPAIGN_KEY,
      campaignId: "magic-chess-launch",
      configurationVersion: MAGIC_CHESS_ODDS_CONFIGURATION_VERSION,
      isEnabled: false,
      paidBoxEnabled: true,
      maxEntries: 1000,
      entriesIssued: 0,
      rewards,
    });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      const raced = await MagicChessDrawCampaign.findOne({ key: MAGIC_CHESS_CAMPAIGN_KEY });
      if (raced) return raced;
    }
    throw error;
  }
}

export function isUsableMagicChessProduct(product: { sellingPrice?: number | null; isAvailable?: boolean; isActive?: boolean; supplierAvailable?: boolean; supplierStock?: number | null } | undefined, units = 1) {
  return Boolean(product && typeof product.sellingPrice === "number" && product.sellingPrice > 0 && product.isAvailable !== false && product.isActive !== false && product.supplierAvailable !== false && (product.supplierStock == null || product.supplierStock >= units));
}

export function hasMagicChessInventory(reward: IMagicChessDrawReward) {
  return reward.inventoryLimit === 0 || reward.awardedCount < reward.inventoryLimit;
}

export function normalizeMagicChessDrawAccount(userValue: unknown, zoneValue: unknown) {
  if (typeof userValue !== "string" || typeof zoneValue !== "string") return null;
  const userId = userValue.trim();
  const zoneId = zoneValue.trim();
  if (!/^\d{6,20}$/.test(userId) || !/^\d{3,10}$/.test(zoneId)) return null;
  return { userId, zoneId };
}

export async function verifyMagicChessDrawAccount(userId: string, zoneId: string) {
  const wbCacheKey = buildVerifyCacheKey("webbuilder", "magic_chess", userId, zoneId);
  const wbCache = getCachedVerifyResult<{ success: true; playerName?: string }>(wbCacheKey);
  if (wbCache?.success && wbCache.playerName) {
    return { success: true as const, playerName: wbCache.playerName };
  }

  const publicLookup = await lookupG2BulkPlayer("magic_chess", userId, zoneId, AbortSignal.timeout(VERIFICATION_DEADLINE_MS)).catch(() => null);
  if (publicLookup?.success && publicLookup.playerName) {
    setCachedVerifyResult(wbCacheKey, { success: true, playerName: publicLookup.playerName });
    return { success: true as const, playerName: publicLookup.playerName };
  }
  if (publicLookup && !publicLookup.success) {
    return {
      success: false as const,
      unavailable: false,
      message: publicLookup.message || "Could not verify this Magic Chess User ID and Zone ID.",
    };
  }

  if (!isWebBuilderConfigured()) {
    return { success: false as const, unavailable: true, message: "Magic Chess account verification is unavailable." };
  }

  const [campaign, products] = await Promise.all([ensureMagicChessDrawCampaign(), getMagicChessPackages()]);
  const bySku = new Map(products.map((product) => [product.supplierProductCode, product]));
  const checkReward = campaign.rewards.find((reward) => reward.isActive && isUsableMagicChessProduct(bySku.get(reward.productSku)));
  const productId = checkReward?.productSku || products[0]?.supplierProductCode || DEFAULT_MAGIC_CHESS_VERIFY_PRODUCT_ID;

  const result = await checkWebBuilderPlayer(productId, userId, zoneId);
  if (result.success) {
    const playerName = result.username || "Verified Player";
    setCachedVerifyResult(wbCacheKey, { success: true, playerName });
    return { success: true as const, playerName };
  }
  return {
    success: false as const,
    unavailable: Boolean(result.isUnavailable),
    message: result.message || "Could not verify this Magic Chess User ID and Zone ID.",
  };
}

function statusFromProvider(status: string): MagicChessDrawDeliveryStatus {
  if (["completed", "complete", "delivered", "succeeded", "success", "successful", "done", "finished"].includes(status)) return "delivered";
  if (status === "failed") return "failed";
  if (status === "manual_review") return "manual_review";
  return "processing";
}

// One supplier order per card. Polling, order responses and signed callbacks all
// advance the same reference atomically, so a late success cannot count twice.
export async function recordMagicChessDelivery(
  entry: IMagicChessDrawEntry,
  order: { id: string; status: string; failure_reason?: string },
  eventId?: string,
): Promise<IMagicChessDrawEntry | null> {
  const status = statusFromProvider(order.status);
  const total = magicChessUnits(entry.rewardId);
  const done = (entry.deliveredUnits || 0) + (status === "delivered" ? 1 : 0);
  const nextCard = status === "delivered" && done < total;
  const error = status === "failed" || status === "manual_review"
    ? ((total > 1 ? done + "/" + total + " cards delivered. " : "") + (order.failure_reason || order.status)).slice(0, 500)
    : undefined;
  const mayResolveReview = eventId && (status === "failed" || status === "delivered");
  const updated = await MagicChessDrawEntry.findOneAndUpdate(
    {
      _id: entry._id,
      providerReference: entry.providerReference,
      providerOrderId: { $in: [null, "", order.id] },
      deliveryStatus: { $in: mayResolveReview ? ["processing", "manual_review"] : ["processing"] },
      ...(eventId ? { webhookEvents: { $ne: eventId } } : {}),
    },
    {
      ...(eventId ? { $addToSet: { webhookEvents: eventId } } : {}),
      $set: {
        "deliveryAttempts.$[attempt].providerOrderId": order.id,
        "deliveryAttempts.$[attempt].providerStatus": order.status,
        "deliveryAttempts.$[attempt].status": status,
        deliveredUnits: done,
        deliveryStatus: nextCard ? "processing" : status,
        providerStatus: nextCard ? "next_card" : order.status,
        ...(nextCard ? { providerReference: "MCGG-" + entry._id + "-card-" + (done + 1) } : { providerOrderId: order.id }),
        ...(status === "delivered" && !nextCard ? { deliveredAt: new Date() } : {}),
        ...(error ? { deliveryError: error, "deliveryAttempts.$[attempt].error": error } : {}),
      },
      ...(!error ? { $unset: {
        deliveryError: "", "deliveryAttempts.$[attempt].error": "",
        ...(nextCard ? { providerOrderId: "" } : {}),
      } } : {}),
    },
    { arrayFilters: [{ "attempt.reference": entry.providerReference }], returnDocument: "after", writeConcern: { w: "majority" } },
  );
  if (!updated || !nextCard) return updated;
  // A crash here leaves a durable next_card state that the worker can resume.
  return (await submitMagicChessDrawDelivery(String(updated._id))).entry || updated;
}

export async function submitMagicChessDrawDelivery(entryId: string, retryFailed = false) {
  await connectDB();
  let entry = await MagicChessDrawEntry.findById(entryId);
  if (!entry) return { success: false, error: "Magic Chess draw entry not found." };
  if (entry.deliveryStatus === "delivered") return { success: true, entry };
  if (entry.deliveryStatus === "manual_review") return { success: false, entry, error: "This delivery requires manual review." };
  if (!isWebBuilderConfigured()) return { success: false, entry, error: "WebBuilder delivery is not configured." };

  let createOrder = false;

  if (entry.deliveryStatus === "failed" && retryFailed) {
    const nextReference = "MCGGDRAW-" + entry._id + "-" + crypto.randomUUID();
    const now = new Date();
    const retried = await MagicChessDrawEntry.findOneAndUpdate(
      { _id: entry._id, providerReference: entry.providerReference, deliveryStatus: "failed" },
      {
        $set: { deliveryStatus: "processing", providerReference: nextReference, providerStatus: "retry_submitting" },
        $unset: { providerOrderId: "", deliveryError: "" },
        $push: { deliveryAttempts: { reference: nextReference, providerStatus: "submitting", status: "processing", attemptedAt: now } },
      },
      { returnDocument: "after" },
    );
    entry = retried || await MagicChessDrawEntry.findById(entry._id) || entry;
    createOrder = Boolean(retried);
  } else if (entry.deliveryStatus === "failed") {
    return { success: false, entry, error: entry.deliveryError || "Delivery failed. An administrator may retry after review." };
  } else if (entry.deliveryStatus === "selected") {
    const now = new Date();
    const submitted = await MagicChessDrawEntry.findOneAndUpdate(
      { _id: entry._id, deliveryStatus: "selected" },
      {
        $set: { deliveryStatus: "processing", providerStatus: "submitting" },
        $push: { deliveryAttempts: { reference: entry.providerReference, providerStatus: "submitting", status: "processing", attemptedAt: now } },
      },
      { returnDocument: "after" },
    );
    entry = submitted || await MagicChessDrawEntry.findById(entry._id) || entry;
    createOrder = Boolean(submitted);
  }

  if (entry.deliveryStatus === "delivered") return { success: true, entry };
  if (entry.deliveryStatus !== "processing") return { success: false, entry, error: "Delivery is not in a retryable state." };
  const reference = entry.providerReference;
  if (!createOrder && !entry.providerOrderId) {
    const recovery = await MagicChessDrawEntry.findOneAndUpdate(
      {
        _id: entry._id,
        providerReference: reference,
        deliveryStatus: "processing",
        providerOrderId: null,
        providerStatus: entry.providerStatus,
        $or: [
          { providerStatus: { $nin: ["submitting", "retry_submitting"] } },
          { updatedAt: { $lt: new Date(Date.now() - 120_000) } },
        ],
      },
      {
        $set: { providerStatus: "submitting" },
        ...(entry.providerStatus === "next_card" ? {
          $push: { deliveryAttempts: { reference, providerStatus: "submitting", status: "processing", attemptedAt: new Date() } },
        } : {}),
      },
      { returnDocument: "after" },
    );
    if (!recovery) {
      const current = await MagicChessDrawEntry.findById(entry._id) || entry;
      return { success: !["failed", "manual_review"].includes(current.deliveryStatus), entry: current };
    }
  }
  try {
    const providerOrder = !createOrder && entry.providerOrderId
      ? await getWebBuilderOrder(entry.providerOrderId)
      : await createWebBuilderOrder({
          localOrderId: reference,
          productId: entry.productSku,
          playerId: entry.userId,
          zoneId: entry.zoneId,
          reference,
        });
    const updated = await recordMagicChessDelivery(entry, providerOrder);
    const current = updated || await MagicChessDrawEntry.findById(entry._id) || entry;
    return { success: !["failed", "manual_review"].includes(current.deliveryStatus), entry: current };
  } catch {
    const deliveryError = "Supplier acceptance is not confirmed yet. Reconciliation will check the order before retrying.";
    const updated = await MagicChessDrawEntry.findOneAndUpdate(
      { _id: entry._id, providerReference: reference, deliveryStatus: "processing", providerOrderId: null },
      {
        $set: {
          deliveryStatus: "processing",
          providerStatus: "pending_confirmation",
          deliveryError,
          "deliveryAttempts.$[attempt].providerStatus": "pending_confirmation",
          "deliveryAttempts.$[attempt].status": "processing",
          "deliveryAttempts.$[attempt].error": deliveryError,
        },
      },
      { arrayFilters: [{ "attempt.reference": reference }], returnDocument: "after" },
    );
    const current = updated || await MagicChessDrawEntry.findById(entry._id) || entry;
    return { success: false, entry: current, error: current.deliveryError || deliveryError };
  }
}

export async function refreshMagicChessDrawDelivery(entry: IMagicChessDrawEntry) {
  if (entry.deliveryStatus !== "processing") return entry;
  if (!entry.providerOrderId) {
    return magicChessUnits(entry.rewardId) > 1
      ? (await submitMagicChessDrawDelivery(String(entry._id))).entry || entry
      : entry;
  }
  try {
    const providerOrder = await getWebBuilderOrder(entry.providerOrderId);
    const updated = await recordMagicChessDelivery(entry, providerOrder);
    return updated ?? await MagicChessDrawEntry.findById(entry._id) ?? entry;
  } catch {
    // Keep the last verified provider state if status lookup is temporarily unavailable.
  }
  return entry;
}

export function publicMagicChessDrawEntry(entry: Pick<IMagicChessDrawEntry, "_id" | "campaignId" | "userId" | "zoneId" | "playerName" | "rewardId" | "rewardName" | "probability" | "deliveryStatus" | "providerStatus" | "deliveryError">) {
  return {
    id: String(entry._id),
    campaignId: entry.campaignId,
    userId: entry.userId,
    zoneId: entry.zoneId,
    playerName: entry.playerName,
    rewardId: entry.rewardId,
    rewardName: entry.rewardName,
    probability: entry.probability,
    deliveryStatus: entry.deliveryStatus,
    providerStatus: entry.providerStatus || null,
    deliveryNotice: entry.deliveryError || null,
  };
}
