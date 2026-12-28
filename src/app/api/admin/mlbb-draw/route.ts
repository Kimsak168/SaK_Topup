import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import { MlbbDrawCampaign } from "@/models/MlbbDrawCampaign";
import { MlbbDrawEntry } from "@/models/MlbbDrawEntry";
import {
  ensureMlbbDrawCampaign,
  MLBB_CAMPAIGN_KEY,
  MLBB_REWARD_DEFINITIONS,
  getMlbbPackages,
  isUsableProduct,
  refreshMlbbDrawDelivery,
  submitMlbbDrawDelivery,
} from "@/lib/services/mlbbDrawService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  try {
    const campaign = await ensureMlbbDrawCampaign();
    const products = await getMlbbPackages();
    const productsBySku = new Map(products.map((product) => [product.supplierProductCode, product]));
    const rewards = MLBB_REWARD_DEFINITIONS.map((definition) => {
      const configured = campaign.rewards.find((reward) => reward.rewardId === definition.rewardId);
      const product = productsBySku.get(definition.productSku);
      return {
        ...definition,
        gameCategory: "mobile-legends",
        productImage: product?.customImage || definition.productImage,
        probability: configured?.probability ?? (["12-diamonds", "19-diamonds", "28-diamonds"].includes(definition.rewardId) ? 30 : 0.5),
        inventoryLimit: configured?.inventoryLimit ?? 0,
        awardedCount: configured?.awardedCount ?? 0,
        isActive: Boolean(configured?.isActive),
        productAvailable: isUsableProduct(product),
        catalogName: product?.name || null,
      };
    });
    const entries = await MlbbDrawEntry.find({ campaignId: campaign.campaignId })
      .sort({ createdAt: -1 })
      .limit(100)
      .select("userId zoneId playerName rewardId rewardName productSku probability deliveryStatus providerOrderId providerStatus providerReference deliveryAttempts deliveryError createdAt")
      .lean();

    return NextResponse.json({
      success: true,
      campaign: {
        campaignId: campaign.campaignId,
        isEnabled: campaign.isEnabled,
        paidBoxEnabled: campaign.paidBoxEnabled === true,
        maxEntries: campaign.maxEntries,
        entriesIssued: campaign.entriesIssued,
      },
      rewards,
      entries: entries.map((entry) => ({ ...entry, id: String(entry._id), _id: undefined })),
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to load Mobile Legends Draw settings." }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  if (body?.paidBoxEnabled !== undefined && typeof body.paidBoxEnabled !== "boolean") return NextResponse.json({ success: false, error: "Paid box status must be a boolean." }, { status: 400 });
  const maxEntries = Number(body?.maxEntries);
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100_000) {
    return NextResponse.json({ success: false, error: "Maximum entries must be between 1 and 100,000." }, { status: 400 });
  }
  if (typeof body?.isEnabled !== "boolean" || !Array.isArray(body?.rewards) || body.rewards.length === 0) {
    return NextResponse.json({ success: false, error: "Campaign status and reward configurations are required." }, { status: 400 });
  }

  const current = await ensureMlbbDrawCampaign();
  const paidBoxEnabled = body.paidBoxEnabled ?? current.paidBoxEnabled === true;
  const submitted = new Map<string, Record<string, unknown>>();
  const validIds = new Set<string>(MLBB_REWARD_DEFINITIONS.map((d) => d.rewardId));
  for (const reward of body.rewards as Record<string, unknown>[]) {
    const id = typeof reward?.rewardId === "string" ? reward.rewardId : "";
    if (!validIds.has(id) || submitted.has(id)) {
      return NextResponse.json({ success: false, error: "The reward pool contains an invalid or duplicate Mobile Legends reward." }, { status: 400 });
    }
    submitted.set(id, reward);
  }

  const mappedRewards = MLBB_REWARD_DEFINITIONS.map((definition) => {
    const saved = current.rewards.find((reward) => reward.rewardId === definition.rewardId);
    const awardedCount = saved?.awardedCount ?? 0;
    const input = submitted.get(definition.rewardId);
    if (!input) {
      return {
        ...definition,
        gameCategory: "mobile-legends" as const,
        probability: saved?.probability ?? 0,
        inventoryLimit: saved?.inventoryLimit ?? 0,
        awardedCount,
        isActive: false,
      };
    }
    const probability = Number(input.probability);
    const inventoryLimit = Number(input.inventoryLimit);
    const isActive = input.isActive;
    if (
      typeof isActive !== "boolean" ||
      !Number.isFinite(probability) || probability < 0 || probability > 100 ||
      Math.abs(probability * 100 - Math.round(probability * 100)) > 0.000001 ||
      !Number.isSafeInteger(inventoryLimit) || inventoryLimit < 0 || inventoryLimit > 1_000_000 ||
      (inventoryLimit !== 0 && inventoryLimit < awardedCount)
    ) return null;

    return {
      ...definition,
      gameCategory: "mobile-legends" as const,
      probability,
      inventoryLimit,
      awardedCount,
      isActive,
    };
  });
  if (mappedRewards.some((reward) => reward === null)) {
    return NextResponse.json({ success: false, error: "Reward probability or inventory values are invalid." }, { status: 400 });
  }

  const rewardValues = mappedRewards as NonNullable<(typeof mappedRewards)[number]>[];
  const enabledRewards = rewardValues.filter((reward) => reward.isActive);
  const enabledBasisPoints = enabledRewards.reduce((sum, reward) => sum + Math.round(reward.probability * 100), 0);
  if (body.isEnabled && (
    enabledRewards.length < 2 ||
    enabledRewards.some((reward) => reward.probability <= 0) ||
    enabledBasisPoints !== 10_000
  )) {
    return NextResponse.json({ success: false, error: "Active reward probabilities must be greater than zero and total exactly 100% before enabling." }, { status: 400 });
  }

  if (maxEntries < current.entriesIssued) {
    return NextResponse.json({ success: false, error: "The entry limit cannot be lower than entries already issued." }, { status: 409 });
  }

  if (body.isEnabled || paidBoxEnabled) {
    if (!process.env.WEBBUILDER_API_KEY?.trim()) {
      return NextResponse.json({ success: false, error: "The campaign cannot be enabled until WebBuilder delivery is configured." }, { status: 409 });
    }
    const products = await getMlbbPackages();
    const productsBySku = new Map(products.map((product) => [product.supplierProductCode, product]));
    const guaranteed = rewardValues.find(reward => reward.rewardId === "55-diamonds");
    if (paidBoxEnabled && !guaranteed?.isActive) {
      return NextResponse.json({ success: false, error: "Activate 55 Diamonds before enabling the paid box." }, { status: 400 });
    }
    const required = body.isEnabled ? enabledRewards : enabledRewards.filter(reward => reward.rewardId === "55-diamonds");
    const unavailable = required.find((reward) => {
      const product = productsBySku.get(reward.productSku);
      return !isUsableProduct(product) ||
        (reward.inventoryLimit > 0 && reward.awardedCount >= reward.inventoryLimit);
    });
    if (unavailable) {
      return NextResponse.json({ success: false, error: "The campaign cannot be enabled while an active reward product or its inventory is unavailable." }, { status: 409 });
    }
  }

  try {
    const campaign = await MlbbDrawCampaign.findOneAndUpdate(
      { key: MLBB_CAMPAIGN_KEY, entriesIssued: { $lte: maxEntries } },
      { $set: { isEnabled: body.isEnabled, paidBoxEnabled, maxEntries, rewards: rewardValues, updatedAt: new Date() } },
      { returnDocument: "after", runValidators: true },
    );
    if (!campaign) return NextResponse.json({ success: false, error: "Campaign changed while saving. Refresh and try again." }, { status: 409 });
    return NextResponse.json({ success: true, campaign: { campaignId: campaign.campaignId, isEnabled: campaign.isEnabled, paidBoxEnabled: campaign.paidBoxEnabled, maxEntries: campaign.maxEntries, entriesIssued: campaign.entriesIssued } });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to save Mobile Legends Draw settings." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  if (!/^[a-f\d]{24}$/i.test(entryId)) return NextResponse.json({ success: false, error: "Draw entry is invalid." }, { status: 400 });

  try {
    if (body.retryFailed === true) {
      const result = await submitMlbbDrawDelivery(entryId, true);
      return NextResponse.json({ success: result.success, deliveryStatus: result.entry?.deliveryStatus, error: result.error }, { status: result.success ? 200 : 503 });
    }

    const entry = await MlbbDrawEntry.findById(entryId);
    if (!entry) return NextResponse.json({ success: false, error: "Draw entry not found." }, { status: 404 });
    const current = entry.providerOrderId
      ? await refreshMlbbDrawDelivery(entry)
      : (await submitMlbbDrawDelivery(entryId)).entry || entry;
    return NextResponse.json({ success: true, deliveryStatus: current.deliveryStatus, providerStatus: current.providerStatus || null });
  } catch {
    return NextResponse.json({ success: false, error: "Delivery reconciliation is temporarily unavailable." }, { status: 503 });
  }
}
