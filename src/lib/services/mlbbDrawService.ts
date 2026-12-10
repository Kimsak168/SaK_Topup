import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { MlbbDrawCampaign, type IMlbbDrawCampaign, type IMlbbDrawReward, type MlbbDrawRewardId } from "@/models/MlbbDrawCampaign";
import { MlbbDrawEntry, type IMlbbDrawEntry, type MlbbDrawDeliveryStatus } from "@/models/MlbbDrawEntry";
import { checkVngzzPlayer, checkVngzzOrder, createVngzzOrder, isVngzzGameConfigured } from "@/lib/suppliers/vngzz2";
import { getNormalizedPackages } from "@/lib/services/gameService";
import { GamePackage } from "@/models/GamePackage";
import { buildVerifyCacheKey, getCachedVerifyResult, setCachedVerifyResult } from "./playerVerifyCache";

export const MLBB_CAMPAIGN_KEY = "mobile-legends" as const;

export const MLBB_REWARD_DEFINITIONS: ReadonlyArray<{
  rewardId: MlbbDrawRewardId;
  rewardName: string;
  productSku: string;
  productImage: string;
}> = [
  { rewardId: "weekly-diamond-pass", rewardName: "Weekly Diamond Pass", productSku: "MLBB_Diamond_Pass", productImage: "/images/packages/mlbb-diamond-pass.webp" },
  { rewardId: "55-diamonds", rewardName: "55 Diamonds", productSku: "MLBB_55", productImage: "/images/mlbb-diamond.webp" },
  { rewardId: "343-diamonds", rewardName: "343 Diamonds", productSku: "MLBB_343", productImage: "/images/mlbb-diamond.webp" },
  { rewardId: "2987-diamonds", rewardName: "2987 Diamonds", productSku: "MLBB_2987", productImage: "/images/mlbb-diamond.webp" },
];

let indexesPromise: Promise<void> | null = null;

async function ensureIndexes() {
  if (!indexesPromise) {
    indexesPromise = Promise.all([
      MlbbDrawEntry.collection.createIndex({ campaignId: 1, userId: 1, zoneId: 1 }, { unique: true }),
      MlbbDrawEntry.collection.createIndex({ providerReference: 1 }, { unique: true }),
      MlbbDrawEntry.collection.createIndex({ deliveryStatus: 1, createdAt: -1 }),
    ]).then(() => undefined).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  await indexesPromise;
}

export async function getMlbbPackages() {
  const skus = Array.from(new Set(MLBB_REWARD_DEFINITIONS.map((reward) => reward.productSku)));
  const skuSet = new Set(skus);
  const packages = await getNormalizedPackages("vngzz2", "mlbb").catch(() => []);
  const filtered = packages.filter((product) => skuSet.has(product.supplierProductCode));
  if (filtered.length >= skus.length) return filtered;

  await connectDB();
  const dbPackages = await GamePackage.find({
    supplier: "vngzz2",
    supplierProductCode: { $in: skus },
    $or: [{ gameCode: "mlbb" }, { gameSlug: "mlbb" }, { gameSlug: "mobile-legends" }],
  })
    .select("supplierProductCode name sellingPrice isActive supplierAvailable supplierStock")
    .lean();

  return dbPackages.map((pkg) => ({
    supplierProductCode: pkg.supplierProductCode,
    name: pkg.name,
    sellingPrice: pkg.sellingPrice,
    isAvailable: pkg.isActive !== false && pkg.supplierAvailable !== false && pkg.supplierStock !== 0,
    isActive: pkg.isActive,
    supplierAvailable: pkg.supplierAvailable,
    supplierStock: pkg.supplierStock,
  }));
}

export async function ensureMlbbDrawCampaign(): Promise<IMlbbDrawCampaign> {
  await connectDB();
  await ensureIndexes();
  const existing = await MlbbDrawCampaign.findOne({ key: MLBB_CAMPAIGN_KEY });
  if (existing) {
    // Repair only the untouched zero-odds seed from the previous catalogue lookup.
    if (Number(existing.configurationVersion || 0) < 1 && !existing.isEnabled && existing.entriesIssued === 0 && existing.rewards.every((reward) => reward.probability === 0)) {
      for (const reward of existing.rewards) reward.isActive = true;
      existing.configurationVersion = 1;
      await existing.save();
    }
    return existing;
  }

  const rewards: IMlbbDrawReward[] = MLBB_REWARD_DEFINITIONS.map((definition) => ({
    ...definition,
    gameCategory: "mobile-legends",
    probability: 0,
    inventoryLimit: 0,
    awardedCount: 0,
    isActive: true,
  }));

  try {
    return await MlbbDrawCampaign.create({
      key: MLBB_CAMPAIGN_KEY,
      campaignId: "mlbb-launch",
      configurationVersion: 1,
      isEnabled: false,
      maxEntries: 1000,
      entriesIssued: 0,
      rewards,
    });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      const raced = await MlbbDrawCampaign.findOne({ key: MLBB_CAMPAIGN_KEY });
      if (raced) return raced;
    }
    throw error;
  }
}

export function isUsableProduct(product: { sellingPrice?: number | null; isAvailable?: boolean; isActive?: boolean; supplierAvailable?: boolean; supplierStock?: number | null } | undefined) {
  return Boolean(product && typeof product.sellingPrice === "number" && product.sellingPrice > 0 && product.isAvailable !== false && product.isActive !== false && product.supplierAvailable !== false && product.supplierStock !== 0);
}

export function hasInventory(reward: IMlbbDrawReward) {
  return reward.inventoryLimit === 0 || reward.awardedCount < reward.inventoryLimit;
}

export function hasValidOdds(rewards: IMlbbDrawReward[]) {
  const active = rewards.filter((reward) => reward.isActive);
  const sumBasisPoints = active.reduce((sum, reward) => sum + Math.round(Number(reward.probability) * 100), 0);
  return active.length >= 2 && active.some((reward) => reward.probability > 0) && active.every((reward) => reward.probability >= 0 && Math.abs(reward.probability * 100 - Math.round(reward.probability * 100)) < 0.000001) && sumBasisPoints === 10_000;
}

export async function getMlbbDrawPublicState() {
  const campaign = await ensureMlbbDrawCampaign();
  const products = await getMlbbPackages();
  const productsBySku = new Map(products.map((product) => [product.supplierProductCode, product]));
  const oddsConfigured = hasValidOdds(campaign.rewards);
  const enabledRewards = campaign.rewards.filter((reward) => reward.isActive);
  const poolReady = enabledRewards.length >= 2 && enabledRewards.every((reward) =>
    hasInventory(reward) && isUsableProduct(productsBySku.get(reward.productSku))
  );
  const entriesRemaining = Math.max(0, campaign.maxEntries - campaign.entriesIssued);
  const providerConfigured = isVngzzGameConfigured();
  const isOpen = campaign.isEnabled && oddsConfigured && poolReady && entriesRemaining > 0 && providerConfigured;
  const campaignStatus = !campaign.isEnabled
    ? "Disabled"
    : !oddsConfigured
      ? "Configuration incomplete"
      : entriesRemaining === 0
        ? "Entry limit reached"
        : !providerConfigured
          ? "Delivery unavailable"
          : !poolReady
            ? "Rewards unavailable"
            : "Open";
  const notice = isOpen
    ? null
    : !campaign.isEnabled
      ? "This free Mobile Legends draw is not open yet."
      : !oddsConfigured
        ? "Winning probabilities need admin configuration totaling exactly 100%."
        : entriesRemaining === 0
          ? "This campaign has reached its entry limit."
          : !providerConfigured
            ? "Prize delivery is temporarily unavailable."
            : "The reward pool or inventory is temporarily unavailable.";

  return {
    campaignId: campaign.campaignId,
    campaignStatus,
    campaignEnabled: campaign.isEnabled,
    isOpen,
    oddsConfigured,
    entriesRemaining,
    rewards: MLBB_REWARD_DEFINITIONS.map((definition) => {
      const configured = campaign.rewards.find((reward) => reward.rewardId === definition.rewardId);
      const product = productsBySku.get(definition.productSku);
      const available = Boolean(configured?.isActive && isUsableProduct(product) && hasInventory(configured));
      return {
        rewardId: definition.rewardId,
        gameCategory: "mobile-legends" as const,
        productSku: definition.productSku,
        rewardName: definition.rewardName,
        productImage: definition.productImage,
        probability: configured?.isActive ? configured.probability : null,
        inventoryRemaining: configured?.inventoryLimit ? Math.max(0, configured.inventoryLimit - configured.awardedCount) : null,
        isActive: Boolean(configured?.isActive),
        available,
      };
    }),
    notice,
  };
}

export function normalizeMlbbDrawAccount(userValue: unknown, zoneValue: unknown) {
  if (typeof userValue !== "string" || typeof zoneValue !== "string") return null;
  const userId = userValue.trim();
  const zoneId = zoneValue.trim();
  if (!/^\d{6,20}$/.test(userId) || !/^\d{4,5}$/.test(zoneId)) return null;
  return { userId, zoneId };
}

export function chooseMlbbDrawReward(rewards: IMlbbDrawReward[]) {
  const positive = rewards.filter((reward) => reward.probability > 0);
  const totalBasisPoints = positive.reduce((sum, reward) => sum + Math.round(reward.probability * 100), 0);
  if (totalBasisPoints !== 10_000) return null;
  const roll = crypto.randomInt(0, 10_000);
  let cursor = 0;
  for (const reward of positive) {
    cursor += Math.round(reward.probability * 100);
    if (roll < cursor) return reward;
  }
  return positive.at(-1) || null;
}

async function verifyMlbbAccount(userId: string, zoneId: string) {
  const wbCache = getCachedVerifyResult<{ success: true; playerName?: string }>(
    buildVerifyCacheKey("webbuilder", "mlbb", userId, zoneId)
  );
  if (wbCache?.success && wbCache.playerName) {
    return { success: true as const, playerName: wbCache.playerName };
  }
  const vngCache = getCachedVerifyResult<{ success: true; playerName?: string }>(
    buildVerifyCacheKey("vngzz2", "mlbb", userId, zoneId)
  );
  if (vngCache?.success && vngCache.playerName) {
    return { success: true as const, playerName: vngCache.playerName };
  }

  const [campaign, products] = await Promise.all([ensureMlbbDrawCampaign(), getMlbbPackages()]);
  const bySku = new Map(products.map((product) => [product.supplierProductCode, product]));
  const checkReward = campaign.rewards.find((reward) => reward.isActive && isUsableProduct(bySku.get(reward.productSku)));
  if (!isVngzzGameConfigured() || !checkReward) {
    return { success: false as const, unavailable: true, message: "Mobile Legends account verification is unavailable." };
  }
  const result = await checkVngzzPlayer("mlbb", userId, zoneId);
  if (result.valid) {
    const playerName = result.username || "Verified Player";
    setCachedVerifyResult(buildVerifyCacheKey("vngzz2", "mlbb", userId, zoneId), { success: true, playerName });
    return { success: true as const, playerName };
  }
  return { success: false as const, unavailable: false, message: result.message || "Could not verify this Mobile Legends User ID and Zone ID." };
}

export async function verifyMlbbDrawAccount(userId: string, zoneId: string) {
  return verifyMlbbAccount(userId, zoneId);
}

export async function createMlbbDrawEntry(userId: string, zoneId: string, playerName: string) {
  await connectDB();
  await ensureIndexes();
  const existing = await MlbbDrawEntry.findOne({ campaignId: (await ensureMlbbDrawCampaign()).campaignId, userId, zoneId }).lean();
  if (existing) return { entry: existing, created: false };

  const session = await mongoose.startSession();
  let result: { entry: IMlbbDrawEntry | null; created: boolean; error?: string } = { entry: null, created: false };
  try {
    await session.withTransaction(async () => {
      const campaign = await MlbbDrawCampaign.findOne({ key: MLBB_CAMPAIGN_KEY }).session(session);
      if (!campaign?.isEnabled) {
        result = { entry: null, created: false, error: "The Mobile Legends free draw is closed." };
        return;
      }
      if (campaign.entriesIssued >= campaign.maxEntries) {
        result = { entry: null, created: false, error: "The Mobile Legends draw has reached its entry limit." };
        return;
      }

      const products = await getMlbbPackages();
      const productsBySku = new Map(products.map((product) => [product.supplierProductCode, product]));
      const activeRewards = campaign.rewards.filter((reward) =>
        reward.isActive && hasInventory(reward) && isUsableProduct(productsBySku.get(reward.productSku))
      );
      const selected = chooseMlbbDrawReward(activeRewards);
      if (!selected || !hasValidOdds(activeRewards) || !isVngzzGameConfigured()) {
        result = { entry: null, created: false, error: "The Mobile Legends draw is unavailable until its odds, products, and delivery are ready." };
        return;
      }
      const product = productsBySku.get(selected.productSku);
      if (!product || !isUsableProduct(product)) {
        result = { entry: null, created: false, error: "The selected reward product is unavailable." };
        return;
      }
      const rewardState = campaign.rewards.find((reward) => reward.rewardId === selected.rewardId);
      if (!rewardState || !hasInventory(rewardState)) {
        result = { entry: null, created: false, error: "Reward inventory changed. Please try again." };
        return;
      }

      const reference = "MLBBDRAW-" + crypto.randomUUID();
      campaign.entriesIssued += 1;
      rewardState.awardedCount += 1;
      await campaign.save({ session });
      const [entry] = await MlbbDrawEntry.create([{
        campaignId: campaign.campaignId,
        userId,
        zoneId,
        playerName,
        rewardId: selected.rewardId,
        rewardName: selected.rewardName,
        productSku: selected.productSku,
        probability: selected.probability,
        deliveryStatus: "selected",
        providerReference: reference,
      }], { session });
      result = { entry, created: true };
    });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      const campaign = await MlbbDrawCampaign.findOne({ key: MLBB_CAMPAIGN_KEY }).lean();
      const existing = campaign && await MlbbDrawEntry.findOne({ campaignId: campaign.campaignId, userId, zoneId }).lean();
      if (existing) return { entry: existing, created: false };
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return result;
}

function statusFromProvider(status: string): MlbbDrawDeliveryStatus {
  if (["completed", "complete", "delivered", "succeeded", "success", "successful", "done", "finished"].includes(status)) return "delivered";
  if (status === "failed") return "failed";
  if (status === "manual_review") return "manual_review";
  return "processing";
}

export async function submitMlbbDrawDelivery(entryId: string, retryFailed = false) {
  await connectDB();
  let entry = await MlbbDrawEntry.findById(entryId);
  if (!entry) return { success: false, error: "Mobile Legends draw entry not found." };
  if (entry.deliveryStatus === "delivered") return { success: true, entry };
  if (entry.deliveryStatus === "manual_review") return { success: false, entry, error: "This delivery requires manual review." };
  if (!isVngzzGameConfigured()) return { success: false, entry, error: "VNGZZ2 delivery is not configured." };

  let createOrder = false;

  if (entry.deliveryStatus === "failed" && retryFailed) {
    const nextReference = "MLBBDRAW-" + entry._id + "-" + crypto.randomUUID();
    const now = new Date();
    const retried = await MlbbDrawEntry.findOneAndUpdate(
      { _id: entry._id, deliveryStatus: "failed" },
      {
        $set: { deliveryStatus: "processing", providerReference: nextReference, providerOrderId: undefined, providerStatus: "retry_submitting", deliveryError: undefined },
        $push: { deliveryAttempts: { reference: nextReference, providerStatus: "submitting", status: "processing", attemptedAt: now } },
      },
      { new: true },
    );
    entry = retried || await MlbbDrawEntry.findById(entry._id) || entry;
    createOrder = Boolean(retried);
  } else if (entry.deliveryStatus === "failed") {
    return { success: false, entry, error: entry.deliveryError || "Delivery failed. An administrator may retry after review." };
  } else if (entry.deliveryStatus === "selected") {
    const now = new Date();
    const submitted = await MlbbDrawEntry.findOneAndUpdate(
      { _id: entry._id, deliveryStatus: "selected" },
      {
        $set: { deliveryStatus: "processing", providerStatus: "submitting" },
        $push: { deliveryAttempts: { reference: entry.providerReference, providerStatus: "submitting", status: "processing", attemptedAt: now } },
      },
      { new: true },
    );
    entry = submitted || await MlbbDrawEntry.findById(entry._id) || entry;
    createOrder = Boolean(submitted);
  }

  if (entry.deliveryStatus === "delivered") return { success: true, entry };
  if (entry.deliveryStatus !== "processing") return { success: false, entry, error: "Delivery is not in a retryable state." };
  const reference = entry.providerReference;
  try {
    // Only the request that atomically claimed a selected or confirmed-failed
    // entry submits a new provider order. Recovery checks the same reference.
    const providerOrder = createOrder
      ? await createVngzzOrder({ productCode: entry.productSku, playerId: entry.userId, serverId: entry.zoneId, reference })
      : await checkVngzzOrder(reference);
    const deliveryStatus = statusFromProvider(providerOrder.status);
    const errorText = providerOrder.message?.slice(0, 500);
    const updated = await MlbbDrawEntry.findOneAndUpdate(
      { _id: entry._id, providerReference: reference, deliveryStatus: { $ne: "delivered" } },
      {
        $set: {
          providerOrderId: providerOrder.id,
          providerStatus: providerOrder.supplierStatus,
          deliveryStatus,
          deliveryError: deliveryStatus === "failed" || deliveryStatus === "manual_review" ? errorText || providerOrder.status : undefined,
          ...(deliveryStatus === "delivered" ? { deliveredAt: new Date() } : {}),
          "deliveryAttempts.$[attempt].providerOrderId": providerOrder.id,
          "deliveryAttempts.$[attempt].providerStatus": providerOrder.supplierStatus,
          "deliveryAttempts.$[attempt].status": deliveryStatus,
          "deliveryAttempts.$[attempt].error": errorText,
        },
      },
      { new: true, arrayFilters: [{ "attempt.reference": reference }] },
    );
    const current = updated || await MlbbDrawEntry.findById(entry._id) || entry;
    return { success: current.deliveryStatus !== "failed" && current.deliveryStatus !== "manual_review", entry: current };
  } catch {
    const pendingMessage = "Provider acceptance is not confirmed. Reconciliation will check the same provider reference without repeating delivery.";
    const updated = await MlbbDrawEntry.findOneAndUpdate(
      { _id: entry._id, providerReference: reference, deliveryStatus: { $in: ["selected", "processing"] } },
      {
        $set: {
          deliveryStatus: "processing",
          providerStatus: "pending_confirmation",
          deliveryError: pendingMessage,
          "deliveryAttempts.$[attempt].providerStatus": "pending_confirmation",
          "deliveryAttempts.$[attempt].error": pendingMessage,
        },
      },
      { new: true, arrayFilters: [{ "attempt.reference": reference }] },
    );
    const current = updated || await MlbbDrawEntry.findById(entry._id) || entry;
    return { success: false, entry: current, error: current.deliveryError || pendingMessage };
  }
}

export async function refreshMlbbDrawDelivery(entry: IMlbbDrawEntry) {
  if (!entry.providerReference || entry.deliveryStatus === "delivered") return entry;
  try {
    const providerOrder = await checkVngzzOrder(entry.providerReference);
    const deliveryStatus = statusFromProvider(providerOrder.status);
    const failure = providerOrder.message?.slice(0, 500);
    entry.providerOrderId = providerOrder.id;
    entry.providerStatus = providerOrder.supplierStatus;
    entry.deliveryStatus = deliveryStatus;
    entry.deliveryError = deliveryStatus === "failed" || deliveryStatus === "manual_review" ? failure || providerOrder.status : undefined;
    if (deliveryStatus === "delivered") entry.deliveredAt = new Date();
    const attempt = entry.deliveryAttempts.find((item) => item.reference === entry.providerReference);
    if (attempt) {
      attempt.providerOrderId = providerOrder.id;
      attempt.providerStatus = providerOrder.status;
      attempt.status = deliveryStatus;
      attempt.error = failure;
    }
    await entry.save();
  } catch {
    // Keep the most recent provider-confirmed state when reconciliation is unavailable.
  }
  return entry;
}

export function publicMlbbDrawEntry(entry: IMlbbDrawEntry) {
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
