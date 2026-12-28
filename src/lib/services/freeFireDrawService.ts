import "server-only";
import crypto from "crypto";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { FreeFireDrawCampaign, type IFreeFireDrawCampaign, type IFreeFireDrawReward } from "@/models/FreeFireDrawCampaign";
import { FreeFireDrawEntry, type IFreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { GamePackage } from "@/models/GamePackage";
import { checkWebBuilderPlayer, createWebBuilderOrder, getWebBuilderOrder } from "@/lib/suppliers/webbuilder";
import { FREE_FIRE_BOX_CONFIG, FREE_FIRE_BOX_REWARD_LABELS, type FreeFireBoxType, type FreeFireRewardKey } from "@/lib/freeFireBoxConfig";
import { buildVerifyCacheKey, getCachedVerifyResult, setCachedVerifyResult } from "./playerVerifyCache";

export const FREE_FIRE_CAMPAIGN_KEY = "free-fire";
export const FREE_FIRE_REWARD_KEYS = FREE_FIRE_BOX_CONFIG.standard.rewardKeys;
export const FREE_FIRE_REWARD_LABELS = FREE_FIRE_BOX_REWARD_LABELS;

let drawIndexesPromise: Promise<void> | null = null;
async function ensureDrawIndexes() {
  if (!drawIndexesPromise) {
    drawIndexesPromise = Promise.all([
      FreeFireDrawEntry.collection.createIndex({ campaignId: 1, playerId: 1 }, { unique: true }),
      FreeFireDrawEntry.collection.createIndex({ providerReference: 1 }, { unique: true }),
    ]).then(() => undefined).catch((error) => {
      drawIndexesPromise = null;
      throw error;
    });
  }
  await drawIndexesPromise;
}

export function rewardKeyForName(name: string, boxType: FreeFireBoxType = "standard"): FreeFireRewardKey | null {
  const normalized = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (boxType === "vip" && /^11[,.]?500(?:\s*diamonds?)?$/.test(normalized)) return "diamonds-11500";
  if (/^25(?:\s*diamonds?)?$/.test(normalized)) return "diamonds-25";
  if (/^100(?:\s*diamonds?)?$/.test(normalized)) return "diamonds-100";
  if (/^310(?:\s*diamonds?)?$/.test(normalized)) return "diamonds-310";
  if (/^520(?:\s*diamonds?)?$/.test(normalized)) return "diamonds-520";
  if (/^5[,.]?600(?:\s*diamonds?)?$/.test(normalized)) return "diamonds-5600";
  if (/^weekly\s*lite\s*[x×]\s*2$/.test(normalized)) return "weekly-lite-2";
  if (/^weekly\s*lite\s*[x×]\s*3$/.test(normalized)) return "weekly-lite-3";
  if (/^weekly\s*lite\s*[x×]\s*5$/.test(normalized)) return "weekly-lite-5";
  if (/^weekly\s*lite$/.test(normalized)) return "weekly-lite";
  if (/^weekly\s*[x×]\s*2$/.test(normalized)) return "weekly-2";
  if (/^weekly\s*[x×]\s*3$/.test(normalized)) return "weekly-3";
  if (/^weekly\s*[x×]\s*5$/.test(normalized)) return "weekly-5";
  if (/^weekly(?:\s+membership)?$/.test(normalized)) return "weekly";
  if (/^monthly(?:\s+membership)?$/.test(normalized)) return "monthly";
  if (/^3\s*in\s*1$/.test(normalized)) return "3-in-1";
  return null;
}

export async function getFreeFirePackages(session?: mongoose.ClientSession) {
  if (!session) await connectDB();
  return GamePackage.find({
    supplier: "webbuilder",
    $or: [{ gameCode: "freefire_khsgmy" }, { gameSlug: "free-fire-khsgmy" }],
  }).select("supplierProductCode name sellingPrice isActive supplierAvailable supplierStock customImage").session(session || null).lean();
}

export async function ensureFreeFireDrawCampaign(boxType: FreeFireBoxType = "standard"): Promise<IFreeFireDrawCampaign> {
  await connectDB();
  await ensureDrawIndexes();
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  let campaign = await FreeFireDrawCampaign.findOne({ key: config.campaignKey });
  if (campaign) {
    const allowedKeys = new Set<string>(config.rewardKeys);
    const configuredRewards = campaign.rewards.filter((reward) => allowedKeys.has(reward.key));
    if (configuredRewards.length !== campaign.rewards.length) {
      campaign.rewards = configuredRewards;
      await campaign.save();
    }
    if (boxType !== "lite" || config.rewardKeys.every(key => configuredRewards.some(reward => reward.key === key))) {
      return campaign;
    }
  }

  const packages = await getFreeFirePackages();
  const rewards = config.rewardKeys.flatMap((key) => {
    const pkg = packages.find((candidate) => rewardKeyForName(candidate.name, boxType) === key);
    if (!pkg) return [];
    return [{
      key,
      label: FREE_FIRE_BOX_REWARD_LABELS[key],
      supplierProductCode: pkg.supplierProductCode,
      image: pkg.customImage || undefined,
      probability: boxType === "lite"
        ? 25
        : (key === config.defaultReward ? 100 : 0),
      inventoryLimit: 0,
      awardedCount: 0,
      isEnabled: true,
    }];
  });

  if (campaign) {
    const savedKeys = campaign.rewards.map(reward => reward.key);
    const missing = rewards.filter(reward => !savedKeys.includes(reward.key));
    if (!missing.length) return campaign;
    // Reconcile only the observed lineup. Preserve counts and limits from the current document.
    const updated = await FreeFireDrawCampaign.findOneAndUpdate(
      { _id: campaign._id, "rewards.key": { $nin: missing.map(reward => reward.key) }, rewards: { $size: savedKeys.length } },
      [{ $set: { rewards: { $concatArrays: [
        { $map: { input: "$rewards", as: "reward", in: { $mergeObjects: ["$$reward", { probability: 25 }] } } },
        { $literal: missing },
      ] } } }],
      { updatePipeline: true, returnDocument: "after" },
    );
    return updated ?? FreeFireDrawCampaign.findById(campaign._id).orFail();
  }

  try {
    campaign = await FreeFireDrawCampaign.create({
      key: config.campaignKey,
      campaignId: config.campaignKey + "-launch",
      isEnabled: false,
      maxEntries: 1000,
      entriesIssued: 0,
      rewards,
    });
    return campaign;
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      const existing = await FreeFireDrawCampaign.findOne({ key: config.campaignKey });
      if (existing) return existing;
    }
    throw error;
  }
}

export function usablePackage(pkg: { sellingPrice?: number | null; isActive?: boolean; supplierAvailable?: boolean; supplierStock?: number | null } | undefined) {
  return Boolean(pkg && typeof pkg.sellingPrice === "number" && pkg.sellingPrice > 0 && pkg.isActive !== false && pkg.supplierAvailable !== false && pkg.supplierStock !== 0);
}

export function availableInventory(reward: IFreeFireDrawReward) {
  return reward.inventoryLimit === 0 || reward.awardedCount < reward.inventoryLimit;
}

export async function getFreeFireDrawPublicState(
  boxType: FreeFireBoxType = "standard",
  existingCampaign?: IFreeFireDrawCampaign,
  existingPackages?: Awaited<ReturnType<typeof getFreeFirePackages>>,
) {
  const campaign = existingCampaign ?? await ensureFreeFireDrawCampaign(boxType);
  const packages = existingPackages ?? await getFreeFirePackages();
  const packageByCode = new Map(packages.map((pkg) => [pkg.supplierProductCode, pkg]));
  const eligible = campaign.rewards.filter((reward) => reward.isEnabled && availableInventory(reward) && usablePackage(packageByCode.get(reward.supplierProductCode)));
  if (boxType === "standard" && eligible[0] && process.env.NODE_ENV !== "test") {
    cachedVerifyProductId = { id: eligible[0].supplierProductCode, expiresAt: Date.now() + 5 * 60_000 };
  }
  const totalWeight = eligible.reduce((sum, reward) => sum + reward.probability, 0);
  const lastPositiveKey = [...eligible].reverse().find((reward) => reward.probability > 0)?.key;
  let roundedTotal = 0;
  const rewards = campaign.rewards.map((reward) => {
    const pkg = packageByCode.get(reward.supplierProductCode);
    const isAvailable = reward.isEnabled && availableInventory(reward) && usablePackage(pkg);
    let probability = isAvailable && totalWeight > 0 ? Math.round((reward.probability / totalWeight) * 10000) / 100 : 0;
    if (isAvailable && lastPositiveKey && reward.key === lastPositiveKey) {
      probability = Math.max(0, Math.round((100 - roundedTotal) * 100) / 100);
    }
    roundedTotal += probability;
    return {
      key: reward.key,
      label: reward.label,
      image: reward.image || pkg?.customImage || null,
      probability,
      available: isAvailable,
      inventoryRemaining: reward.inventoryLimit === 0 ? null : Math.max(0, reward.inventoryLimit - reward.awardedCount),
    };
  });
  const providerConfigured = Boolean(process.env.WEBBUILDER_API_KEY?.trim());
  const entriesRemaining = Math.max(0, campaign.maxEntries - campaign.entriesIssued);
  const isOpen = campaign.isEnabled && eligible.length > 0 && providerConfigured && entriesRemaining > 0 && totalWeight > 0;
  const notice = isOpen
    ? null
    : !campaign.isEnabled
      ? "The free draw is not open yet."
      : entriesRemaining === 0
        ? "This campaign has reached its entry limit."
        : !providerConfigured
          ? "Prize delivery is temporarily unavailable."
          : "The reward pool is temporarily unavailable.";

  return {
    campaignId: campaign.campaignId,
    isOpen,
    maxEntries: campaign.maxEntries,
    entriesRemaining,
    rewards,
    notice,
  };
}

export function chooseFreeFireDrawReward(rewards: IFreeFireDrawReward[]) {
  const positive = rewards.filter((reward) => reward.probability > 0);
  const total = positive.reduce((sum, reward) => sum + reward.probability, 0);
  if (!total) return null;
  const roll = (crypto.randomInt(0, 1_000_000) / 1_000_000) * total;
  let cursor = 0;
  for (const reward of positive) {
    cursor += reward.probability;
    if (roll < cursor) return reward;
  }
  return positive.at(-1) || null;
}

let cachedVerifyProductId: { id: string; expiresAt: number } | null = null;
const DEFAULT_FF_VERIFY_PRODUCT_ID = "web_product_9c49381bdfe8553e36e8e506";

// Share only server-owned checks. A browser abort must not cancel another checkout.
const pendingEligibility = new Map<string, ReturnType<typeof checkFreeFireEligibility>>();

export async function verifyFreeFirePlayer(playerId: string, signal?: AbortSignal) {
  if (signal || process.env.NODE_ENV === "test") return checkFreeFireEligibility(playerId, signal);
  const pending = pendingEligibility.get(playerId);
  if (pending) return pending;
  const check = checkFreeFireEligibility(playerId)
    .finally(() => pendingEligibility.delete(playerId));
  pendingEligibility.set(playerId, check);
  return check;
}

async function checkFreeFireEligibility(playerId: string, signal?: AbortSignal) {
  if (!process.env.WEBBUILDER_API_KEY?.trim()) {
    return { success: false as const, unavailable: true, message: "Account verification is temporarily unavailable." };
  }
  const cacheKey = buildVerifyCacheKey("webbuilder", "freefire_khsgmy", playerId);
  const cached = getCachedVerifyResult<{ success: true; playerName: string }>(cacheKey);
  if (cached?.success && cached.playerName) {
    return { success: true as const, playerName: cached.playerName };
  }
  let productId =
    process.env.NODE_ENV !== "test" && cachedVerifyProductId && cachedVerifyProductId.expiresAt > Date.now()
      ? cachedVerifyProductId.id
      : undefined;
  if (!productId) {
    await connectDB();
    const [campaign, packages] = await Promise.all([ensureFreeFireDrawCampaign(), getFreeFirePackages()]);
    const packageByCode = new Map(packages.map((pkg) => [pkg.supplierProductCode, pkg]));
    const firstReward = campaign.rewards.find((reward) =>
      reward.isEnabled && availableInventory(reward) && usablePackage(packageByCode.get(reward.supplierProductCode))
    );
    productId = firstReward?.supplierProductCode || DEFAULT_FF_VERIFY_PRODUCT_ID;
    if (productId && process.env.NODE_ENV !== "test") {
      cachedVerifyProductId = { id: productId, expiresAt: Date.now() + 5 * 60_000 };
    }
  }
  signal?.throwIfAborted();
  const result = await checkWebBuilderPlayer(productId, playerId, undefined, signal);
  if (result.success) {
    const playerName = result.username || "Verified Player";
    setCachedVerifyResult(cacheKey, { success: true, playerName });
    return { success: true as const, playerName };
  }
  return { success: false as const, unavailable: Boolean(result.isUnavailable), message: result.message || "Could not verify this Free Fire Player ID." };
}

export async function createFreeFireDrawEntry(playerId: string, playerName: string) {
  await connectDB();
  const playerKey = playerId.trim();
  const existing = await FreeFireDrawEntry.findOne({ campaignId: (await ensureFreeFireDrawCampaign()).campaignId, playerId: playerKey }).lean();
  if (existing) return { entry: existing, created: false };

  const session = await mongoose.startSession();
  let result: { entry: IFreeFireDrawEntry | null; created: boolean; error?: string } = { entry: null, created: false };
  try {
    await session.withTransaction(async () => {
      const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_CAMPAIGN_KEY }).session(session);
      if (!campaign || !campaign.isEnabled) {
        result = { entry: null, created: false, error: "The free draw is closed." };
        return;
      }
      if (campaign.entriesIssued >= campaign.maxEntries) {
        result = { entry: null, created: false, error: "The free draw has reached its entry limit." };
        return;
      }

      const packages = await getFreeFirePackages(session);
      const packageByCode = new Map(packages.map((pkg) => [pkg.supplierProductCode, pkg]));
      const eligible = campaign.rewards.filter((reward) => reward.isEnabled && availableInventory(reward) && usablePackage(packageByCode.get(reward.supplierProductCode)));
      const selected = chooseFreeFireDrawReward(eligible);
      const totalWeight = eligible.reduce((sum, reward) => sum + reward.probability, 0);
      const pkg = selected ? packageByCode.get(selected.supplierProductCode) : undefined;
      if (!selected || !pkg || !usablePackage(pkg) || !process.env.WEBBUILDER_API_KEY?.trim()) {
        result = { entry: null, created: false, error: "The free draw is unavailable until all configured rewards and delivery are ready." };
        return;
      }

      const rewardState = campaign.rewards.find((reward) => reward.key === selected.key);
      if (!rewardState || !availableInventory(rewardState)) {
        result = { entry: null, created: false, error: "Reward inventory changed. Please try again." };
        return;
      }

      const probability = Math.round((selected.probability / totalWeight) * 10000) / 100;
      campaign.entriesIssued += 1;
      rewardState.awardedCount += 1;
      await campaign.save({ session });
      const [entry] = await FreeFireDrawEntry.create([{
        campaignId: campaign.campaignId,
        playerId: playerKey,
        playerName,
        rewardKey: selected.key,
        rewardLabel: selected.label,
        supplierProductCode: selected.supplierProductCode,
        probability,
        deliveryStatus: "selected",
        providerReference: `FFDRAW-${crypto.randomUUID()}`,
      }], { session });
      result = { entry, created: true };
    });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      const campaign = await FreeFireDrawCampaign.findOne({ key: FREE_FIRE_CAMPAIGN_KEY }).lean();
      const existing = campaign && await FreeFireDrawEntry.findOne({ campaignId: campaign.campaignId, playerId: playerKey }).lean();
      if (existing) return { entry: existing, created: false };
    }
    throw error;
  } finally {
    await session.endSession();
  }

  return result;
}

function statusFromProvider(status: string): IFreeFireDrawEntry["deliveryStatus"] {
  if (status === "succeeded") return "delivered";
  if (status === "failed") return "failed";
  if (status === "manual_review") return "manual_review";
  return "processing";
}

// Concurrent openings on the same server should receive the same supplier result.
// The database claim below also protects requests handled by different servers.
const pendingDeliveries = new Map<string, ReturnType<typeof deliverFreeFireEntry>>();

export async function submitFreeFireDrawDelivery(entryId: string) {
  const pending = pendingDeliveries.get(entryId);
  if (pending) return pending;
  const delivery = deliverFreeFireEntry(entryId);
  pendingDeliveries.set(entryId, delivery);
  try {
    return await delivery;
  } finally {
    pendingDeliveries.delete(entryId);
  }
}

async function deliverFreeFireEntry(entryId: string) {
  await connectDB();
  const entry = await FreeFireDrawEntry.findById(entryId);
  if (!entry) return { success: false, error: "Draw entry not found." };
  if (["delivered", "failed", "manual_review"].includes(entry.deliveryStatus)) return { success: entry.deliveryStatus !== "failed", entry };
  if (!process.env.WEBBUILDER_API_KEY?.trim()) return { success: false, error: "WebBuilder delivery is not configured." };

  // Only one caller can submit a given entry. Allow recovery after a worker
  // exits mid-request, always reusing the entry's original supplier reference.
  const claimed = await FreeFireDrawEntry.findOneAndUpdate(
    {
      _id: entry._id, providerOrderId: null, deliveryStatus: { $in: ["selected", "processing"] },
      $or: [{ providerStatus: { $ne: "submitting" } }, { updatedAt: { $lt: new Date(Date.now() - 120_000) } }],
    },
    { $set: { deliveryStatus: "processing", providerStatus: "submitting" } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const current = await FreeFireDrawEntry.findById(entry._id) || entry;
    return { success: current.deliveryStatus !== "failed", entry: current };
  }

  try {
    const providerOrder = await createWebBuilderOrder({
      localOrderId: entry.providerReference,
      productId: entry.supplierProductCode,
      playerId: entry.playerId,
      reference: entry.providerReference,
    });
    const deliveryStatus = statusFromProvider(providerOrder.status);
    const updated = await FreeFireDrawEntry.findOneAndUpdate(
      { _id: entry._id, deliveryStatus: "processing", providerStatus: "submitting", providerOrderId: null },
      { $set: {
        providerOrderId: providerOrder.id,
        providerStatus: providerOrder.status,
        deliveryStatus,
        deliveryError: providerOrder.failure_reason || undefined,
        ...(deliveryStatus === "delivered" ? { deliveredAt: new Date() } : {}),
      } },
      { returnDocument: "after" },
    );
    const current = updated || await FreeFireDrawEntry.findById(entry._id) || entry;
    return { success: current.deliveryStatus !== "failed", entry: current };
  } catch {
    // A timed-out create request may already have been accepted. Keep the stable
    // idempotency reference and mark it pending for safe status reconciliation.
    const deliveryError = "Supplier acceptance is not confirmed yet. Reconciliation will reuse the same idempotency key.";
    const updated = await FreeFireDrawEntry.findOneAndUpdate(
      { _id: entry._id, deliveryStatus: "processing", providerStatus: "submitting", providerOrderId: null },
      { $set: { deliveryStatus: "processing", providerStatus: "pending_confirmation", deliveryError } },
      { returnDocument: "after" },
    );
    const current = updated || await FreeFireDrawEntry.findById(entry._id) || entry;
    return { success: false, entry: current, error: current.deliveryError || deliveryError };
  }
}

export async function refreshFreeFireDrawDelivery(
  entry: IFreeFireDrawEntry,
  options?: Parameters<typeof getWebBuilderOrder>[1],
) {
  if (!entry.providerOrderId || ["delivered", "failed", "manual_review"].includes(entry.deliveryStatus)) return entry;
  try {
    const providerOrder = await getWebBuilderOrder(entry.providerOrderId, options);
    const deliveryStatus = statusFromProvider(providerOrder.status);
    const deliveryError = providerOrder.failure_reason;
    const updated = await FreeFireDrawEntry.findOneAndUpdate(
      { _id: entry._id, providerOrderId: entry.providerOrderId, deliveryStatus: entry.deliveryStatus },
      {
        $set: {
          providerStatus: providerOrder.status,
          deliveryStatus,
          ...(deliveryError ? { deliveryError } : {}),
          ...(deliveryStatus === "delivered" ? { deliveredAt: new Date() } : {}),
        },
        ...(!deliveryError ? { $unset: { deliveryError: "" } } : {}),
      },
      { returnDocument: "after" },
    );
    return updated ?? await FreeFireDrawEntry.findById(entry._id) ?? entry;
  } catch {
    // Keep the last verified provider state if status lookup is temporarily unavailable.
  }
  return entry;
}

export function normalizeFreeFirePlayerId(value: unknown) {
  if (typeof value !== "string") return null;
  const playerId = value.trim();
  return /^\d{6,20}$/.test(playerId) ? playerId : null;
}
