import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { MlbbDrawCampaign, type IMlbbDrawCampaign, type IMlbbDrawReward, type MlbbDrawRewardId } from "@/models/MlbbDrawCampaign";
import { MlbbDrawEntry, type IMlbbDrawEntry, type MlbbDrawDeliveryStatus } from "@/models/MlbbDrawEntry";
import { checkWebBuilderPlayer, createWebBuilderOrder, getWebBuilderOrder } from "@/lib/suppliers/webbuilder";
import { getNormalizedPackages } from "@/lib/services/gameService";
import { GamePackage } from "@/models/GamePackage";
import { buildVerifyCacheKey, getCachedVerifyResult, setCachedVerifyResult } from "./playerVerifyCache";

export const MLBB_CAMPAIGN_KEY = "mobile-legends" as const;
const DEFAULT_MLBB_VERIFY_PRODUCT_ID = "web_product_bdd61202860568f9c8c564bc";

function isWebBuilderConfigured() {
  return Boolean(process.env.WEBBUILDER_API_KEY?.trim());
}

export const MLBB_REWARD_DEFINITIONS: ReadonlyArray<{
  rewardId: MlbbDrawRewardId;
  rewardName: string;
  productSku: string;
  productImage: string;
}> = [
  { rewardId: "weekly-diamond-pass", rewardName: "Weekly Diamond Pass", productSku: "web_product_727dd4b94cf3fda38a31cc32", productImage: "/images/packages/mlbb-weekly.webp" },
  { rewardId: "55-diamonds", rewardName: "55 Diamonds", productSku: "web_product_bdd61202860568f9c8c564bc", productImage: "/images/packages/mlbb-56.webp" },
  { rewardId: "343-diamonds", rewardName: "343 Diamonds", productSku: "web_product_6982da5c80b0cf32fec23680", productImage: "/images/packages/mlbb-56.webp" },
  { rewardId: "2987-diamonds", rewardName: "2987 Diamonds", productSku: "web_product_8d7ddad13e1dea68d9867fb9", productImage: "/images/packages/mlbb-56.webp" },
  { rewardId: "12-diamonds", rewardName: "12 Diamonds", productSku: "MLBB_12", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "19-diamonds", rewardName: "19 Diamonds", productSku: "MLBB_19", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "28-diamonds", rewardName: "28 Diamonds", productSku: "MLBB_28", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "44-diamonds", rewardName: "44 Diamonds", productSku: "MLBB_44", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "59-diamonds", rewardName: "59 Diamonds", productSku: "MLBB_59", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "85-diamonds", rewardName: "85 Diamonds", productSku: "web_product_eabc63c714b3b204033f8c25", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "165-diamonds", rewardName: "165 Diamonds", productSku: "web_product_d79ecc4f21a7c0b8963f43e0", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "170-diamonds", rewardName: "170 Diamonds", productSku: "web_product_def73faaf9f4e19b881080cc", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "240-diamonds", rewardName: "240 Diamonds", productSku: "web_product_cb3303608a7cf5631adfea81", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "275-diamonds", rewardName: "275 Diamonds", productSku: "web_product_7daba4e04c283efc7e335b84", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "296-diamonds", rewardName: "296 Diamonds", productSku: "MLBB_296", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "408-diamonds", rewardName: "408 Diamonds", productSku: "web_product_126530792e534e75c9e00a2a", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "565-diamonds", rewardName: "565 Diamonds", productSku: "web_product_6cecb52a3b9a1fff5ddcdf7e", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "568-diamonds", rewardName: "568 Diamonds", productSku: "MLBB_568", productImage: "/images/app-store/mlbb.webp" },
  { rewardId: "weekly-elite-pack", rewardName: "Weekly Elite Pack", productSku: "web_product_145dfdda3705001e7fdaf51e", productImage: "/images/packages/mlbb-weekly-elite-pack.webp" },
  { rewardId: "mlbb-weekly", rewardName: "Weekly", productSku: "web_product_727dd4b94cf3fda38a31cc32", productImage: "/images/packages/mlbb-weekly.webp" },
  { rewardId: "monthly-elite-pack", rewardName: "Monthly Elite Pack", productSku: "web_product_11129f0b47f539539b95fe09", productImage: "/images/packages/mlbb-monthly-elite-pack.webp" },
  { rewardId: "twilight", rewardName: "Twilight", productSku: "web_product_08067ca64240181e56acf2e6", productImage: "/images/packages/mlbb-twilight-pass.webp" },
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
  const packages = await getNormalizedPackages("webbuilder", "mlbb").catch(() => []);
  const filtered = packages.filter((product) => skuSet.has(product.supplierProductCode));
  if (filtered.length >= skus.length) return filtered;

  await connectDB();
  const dbPackages = await GamePackage.find({
    supplier: "webbuilder",
    supplierProductCode: { $in: skus },
    $or: [{ gameCode: "mlbb" }, { gameSlug: "mlbb" }, { gameSlug: "mobile-legends" }],
  })
    .select("supplierProductCode name sellingPrice isActive supplierAvailable supplierStock customImage")
    .lean();

  const normalizedSkus = new Set(filtered.map((product) => product.supplierProductCode));
  return [...filtered, ...dbPackages.filter((pkg) => !normalizedSkus.has(pkg.supplierProductCode)).map((pkg) => ({
    supplierProductCode: pkg.supplierProductCode,
    name: pkg.name,
    customImage: pkg.customImage,
    sellingPrice: pkg.sellingPrice,
    isAvailable: pkg.isActive !== false && pkg.supplierAvailable !== false && pkg.supplierStock !== 0,
    isActive: pkg.isActive,
    supplierAvailable: pkg.supplierAvailable,
    supplierStock: pkg.supplierStock,
  }))];
}

export async function ensureMlbbDrawCampaign(): Promise<IMlbbDrawCampaign> {
  await connectDB();
  await ensureIndexes();
  const existing = await MlbbDrawCampaign.findOne({ key: MLBB_CAMPAIGN_KEY });
  if (existing) {
    let changed = false;
    // Migrate legacy VNGZZ2 SKUs on stored campaign rewards to WebBuilder SKUs.
    const definitionsById = new Map(MLBB_REWARD_DEFINITIONS.map((item) => [item.rewardId, item]));
    for (const reward of existing.rewards) {
      const def = definitionsById.get(reward.rewardId);
      if (def && reward.productSku !== def.productSku && def.productSku.startsWith("web_product_")) {
        reward.productSku = def.productSku;
        changed = true;
      }
    }
    // Repair only the untouched zero-odds seed from the previous catalogue lookup.
    if (Number(existing.configurationVersion || 0) < 1 && !existing.isEnabled && existing.entriesIssued === 0 && existing.rewards.every((reward) => reward.probability === 0)) {
      for (const reward of existing.rewards) reward.isActive = true;
      existing.configurationVersion = 1;
      changed = true;
    }
    if (changed) {
      await existing.save();
    }
    return existing;
  }

  const rewards: IMlbbDrawReward[] = MLBB_REWARD_DEFINITIONS.filter((definition) =>
    ["weekly-diamond-pass", "55-diamonds", "343-diamonds", "2987-diamonds"].includes(definition.rewardId)
  ).map((definition) => ({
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
  const providerConfigured = isWebBuilderConfigured();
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
        productImage: product?.customImage || definition.productImage,
        sellingPrice: product?.sellingPrice ?? null,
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
  const wbCacheKey = buildVerifyCacheKey("webbuilder", "mlbb", userId, zoneId);
  const wbCache = getCachedVerifyResult<{ success: true; playerName?: string }>(wbCacheKey);
  if (wbCache?.success && wbCache.playerName) {
    return { success: true as const, playerName: wbCache.playerName };
  }

  if (!isWebBuilderConfigured()) {
    return { success: false as const, unavailable: true, message: "Mobile Legends account verification is unavailable." };
  }

  const [campaign, products] = await Promise.all([ensureMlbbDrawCampaign(), getMlbbPackages()]);
  const bySku = new Map(products.map((product) => [product.supplierProductCode, product]));
  const checkReward = campaign.rewards.find((reward) => reward.isActive && isUsableProduct(bySku.get(reward.productSku)));
  const productId = checkReward?.productSku || products[0]?.supplierProductCode || DEFAULT_MLBB_VERIFY_PRODUCT_ID;

  const result = await checkWebBuilderPlayer(productId, userId, zoneId);
  if (result.success) {
    const playerName = result.username || "Verified Player";
    setCachedVerifyResult(wbCacheKey, { success: true, playerName });
    return { success: true as const, playerName };
  }
  return {
    success: false as const,
    unavailable: Boolean(result.isUnavailable),
    message: result.message || "Could not verify this Mobile Legends User ID and Zone ID.",
  };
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
      if (!selected || !hasValidOdds(activeRewards) || !isWebBuilderConfigured()) {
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

// Orders sold before the WebBuilder migration must keep their original provider and reference.
async function legacyMlbbOrder(entry: IMlbbDrawEntry, create: boolean) {
  const { checkVngzzOrder, createVngzzOrder } = await import("@/lib/suppliers/vngzz2");
  const order = create
    ? await createVngzzOrder({ productCode: entry.productSku, playerId: entry.userId, serverId: entry.zoneId, reference: entry.providerReference })
    : await checkVngzzOrder(entry.providerReference);
  return { ...order, failure_reason: order.message };
}

export async function submitMlbbDrawDelivery(entryId: string, retryFailed = false) {
  await connectDB();
  let entry = await MlbbDrawEntry.findById(entryId);
  if (!entry) return { success: false, error: "Mobile Legends draw entry not found." };
  if (entry.deliveryStatus === "delivered") return { success: true, entry };
  if (entry.deliveryStatus === "manual_review") return { success: false, entry, error: "This delivery requires manual review." };
  const legacy = entry.productSku.startsWith("MLBB_");
  if (legacy ? !(await import("@/lib/suppliers/vngzz2")).isVngzzGameConfigured() : !isWebBuilderConfigured()) return { success: false, entry, error: "Delivery is not configured." };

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
      { returnDocument: "after" },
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
      { returnDocument: "after" },
    );
    entry = submitted || await MlbbDrawEntry.findById(entry._id) || entry;
    createOrder = Boolean(submitted);
  }

  if (entry.deliveryStatus === "delivered") return { success: true, entry };
  if (entry.deliveryStatus !== "processing") return { success: false, entry, error: "Delivery is not in a retryable state." };
  const reference = entry.providerReference;
  if (!createOrder && !entry.providerOrderId) {
    // A concurrent opener may still be waiting for the supplier's response.
    // Claim only an unconfirmed submission or one abandoned by a stopped worker.
    const recovery = await MlbbDrawEntry.findOneAndUpdate(
      {
        _id: entry._id, providerReference: reference, deliveryStatus: "processing", providerOrderId: null,
        $or: [
          { providerStatus: { $nin: ["submitting", "retry_submitting"] } },
          { updatedAt: { $lt: new Date(Date.now() - 120_000) } },
        ],
      },
      { $set: { providerStatus: "submitting" } },
      { returnDocument: "after" },
    );
    if (!recovery) {
      const current = await MlbbDrawEntry.findById(entry._id) || entry;
      return { success: !["failed", "manual_review"].includes(current.deliveryStatus), entry: current };
    }
  }
  try {
    // Only the request that atomically claimed a selected or confirmed-failed
    // entry submits a new provider order. Recovery checks the existing order or
    // reuses the same WebBuilder Idempotency-Key when no order ID was captured yet.
    const providerOrder = legacy ? await legacyMlbbOrder(entry, createOrder) : !createOrder && entry.providerOrderId
      ? await getWebBuilderOrder(entry.providerOrderId)
      : await createWebBuilderOrder({
          localOrderId: reference,
          productId: entry.productSku,
          playerId: entry.userId,
          zoneId: entry.zoneId,
          reference,
        });
    const deliveryStatus = statusFromProvider(providerOrder.status);
    const errorText = providerOrder.failure_reason?.slice(0, 500);
    const updated = await MlbbDrawEntry.findOneAndUpdate(
      { _id: entry._id, providerReference: reference, deliveryStatus: { $ne: "delivered" } },
      {
        $set: {
          providerOrderId: providerOrder.id,
          providerStatus: providerOrder.status,
          deliveryStatus,
          deliveryError: deliveryStatus === "failed" || deliveryStatus === "manual_review" ? errorText || providerOrder.status : undefined,
          ...(deliveryStatus === "delivered" ? { deliveredAt: new Date() } : {}),
          "deliveryAttempts.$[attempt].providerOrderId": providerOrder.id,
          "deliveryAttempts.$[attempt].providerStatus": providerOrder.status,
          "deliveryAttempts.$[attempt].status": deliveryStatus,
          "deliveryAttempts.$[attempt].error": errorText,
        },
      },
      { returnDocument: "after", arrayFilters: [{ "attempt.reference": reference }] },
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
      { returnDocument: "after", arrayFilters: [{ "attempt.reference": reference }] },
    );
    const current = updated || await MlbbDrawEntry.findById(entry._id) || entry;
    return { success: false, entry: current, error: current.deliveryError || pendingMessage };
  }
}

export async function refreshMlbbDrawDelivery(entry: IMlbbDrawEntry) {
  if (!entry.providerOrderId || entry.deliveryStatus === "delivered") return entry;
  try {
    const providerOrder = entry.productSku.startsWith("MLBB_") ? await legacyMlbbOrder(entry, false) : await getWebBuilderOrder(entry.providerOrderId);
    const deliveryStatus = statusFromProvider(providerOrder.status);
    const failure = providerOrder.failure_reason?.slice(0, 500);
    entry.providerOrderId = providerOrder.id;
    entry.providerStatus = providerOrder.status;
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
