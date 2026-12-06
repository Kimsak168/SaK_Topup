import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { requireAdminAuth } from "@/lib/auth";
import { FreeFireDrawCampaign } from "@/models/FreeFireDrawCampaign";
import { FreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import { GamePackage } from "@/models/GamePackage";
import { ensureFreeFireDrawCampaign, rewardKeyForName, submitFreeFireDrawDelivery } from "@/lib/services/freeFireDrawService";
import { FREE_FIRE_BOX_CONFIG, FREE_FIRE_BOX_REWARD_LABELS, isFreeFireBoxType, type FreeFireBoxType } from "@/lib/freeFireBoxConfig";

export const dynamic = "force-dynamic";

async function getCatalogProducts(boxType: FreeFireBoxType = "standard") {
  const packages = await GamePackage.find({ supplier: "webbuilder", $or: [{ gameCode: "freefire_khsgmy" }, { gameSlug: "free-fire-khsgmy" }] })
    .select("supplierProductCode name sellingPrice isActive supplierAvailable supplierStock customImage")
    .sort({ name: 1 }).lean();
  return packages.flatMap((pkg) => {
    const key = rewardKeyForName(pkg.name, boxType);
    if (!key || !(FREE_FIRE_BOX_CONFIG[boxType].rewardKeys as readonly string[]).includes(key)) return [];
    return [{
      key,
      productCode: pkg.supplierProductCode,
      name: pkg.name,
      price: pkg.sellingPrice,
      image: pkg.customImage || null,
      isActive: pkg.isActive !== false && pkg.supplierAvailable !== false && pkg.supplierStock !== 0,
    }];
  });
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const boxType = new URL(req.url).searchParams.get("boxType") ?? "standard";
  if (!isFreeFireBoxType(boxType)) return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  try {
    await connectDB();
    const campaign = await ensureFreeFireDrawCampaign(boxType);
    const [products, entries] = await Promise.all([
      getCatalogProducts(boxType),
      FreeFireDrawEntry.find({}).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    return NextResponse.json({
      success: true,
      campaign: {
        boxType,
        campaignId: campaign.campaignId,
        isEnabled: campaign.isEnabled,
        paidBoxEnabled: campaign.paidBoxEnabled !== false,
        maxEntries: campaign.maxEntries,
        entriesIssued: campaign.entriesIssued,
        rewards: campaign.rewards.map((reward) => ({
          key: reward.key,
          label: reward.label,
          productCode: reward.supplierProductCode,
          probability: reward.probability,
          inventoryLimit: reward.inventoryLimit,
          awardedCount: reward.awardedCount,
          isEnabled: reward.isEnabled,
          image: reward.image || null,
        })),
      },
      products,
      entries: entries.map((entry) => ({
        id: String(entry._id),
        campaignId: entry.campaignId,
        playerId: entry.playerId,
        playerName: entry.playerName || null,
        rewardLabel: entry.rewardLabel,
        probability: entry.probability,
        deliveryStatus: entry.deliveryStatus,
        providerOrderId: entry.providerOrderId || null,
        providerStatus: entry.providerStatus || null,
        deliveryError: entry.deliveryError || null,
        createdAt: entry.createdAt,
      })),
    });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to load Free Fire Draw administration." }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  const boxType = body?.boxType ?? "standard";
  if (!isFreeFireBoxType(boxType)) return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  const config = FREE_FIRE_BOX_CONFIG[boxType];
  const rewardKeys: readonly string[] = config.rewardKeys;
  if (!body || typeof body !== "object" || typeof body.isEnabled !== "boolean" || (body.paidBoxEnabled !== undefined && typeof body.paidBoxEnabled !== "boolean") || !Array.isArray(body.rewards) || body.rewards.length !== 4) {
    return NextResponse.json({ success: false, error: "Provide all four rewards and a campaign status." }, { status: 400 });
  }

  const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim().toLowerCase() : "";
  const maxEntries = Number(body.maxEntries);
  if (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(campaignId) || !Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000) {
    return NextResponse.json({ success: false, error: "Campaign ID or entry limit is invalid." }, { status: 400 });
  }

  try {
    await connectDB();
    const current = await ensureFreeFireDrawCampaign(boxType);
    const products = await getCatalogProducts(boxType);
    const rewardByKey = new Map<string, (typeof body.rewards)[number]>();
    for (const reward of body.rewards) {
      if (!reward || typeof reward !== "object" || !rewardKeys.includes(reward.key)) {
        return NextResponse.json({ success: false, error: "Reward category is invalid." }, { status: 400 });
      }
      if (rewardByKey.has(reward.key)) return NextResponse.json({ success: false, error: "Reward categories must be unique." }, { status: 400 });
      rewardByKey.set(reward.key, reward);
    }
    if (rewardKeys.some((key) => !rewardByKey.has(key))) {
      return NextResponse.json({ success: false, error: "All four reward categories are required." }, { status: 400 });
    }

    const mappedRewards = config.rewardKeys.map((key) => {
      const input = rewardByKey.get(key)!;
      const product = products.find((candidate) => candidate.key === key && candidate.productCode === input.productCode);
      const probability = Number(input.probability);
      const inventoryLimit = Number(input.inventoryLimit);
      const image = typeof input.image === "string" ? input.image.trim() : "";
      const imageIsSafe = !image || (image.startsWith("/images/") && !image.includes("..")) || (() => {
        try { return new URL(image).protocol === "https:"; } catch { return false; }
      })();
      if (!product || !Number.isFinite(probability) || probability < 0 || probability > 100 || !Number.isInteger(inventoryLimit) || inventoryLimit < 0 || inventoryLimit > 1000000 || typeof input.isEnabled !== "boolean" || !imageIsSafe || image.length > 500) {
        return null;
      }
      return {
        key,
        label: FREE_FIRE_BOX_REWARD_LABELS[key],
        supplierProductCode: product.productCode,
        image: image || product.image || undefined,
        probability,
        inventoryLimit,
        awardedCount: campaignId === current.campaignId ? current.rewards.find((item) => item.key === key)?.awardedCount || 0 : 0,
        isEnabled: input.isEnabled,
      };
    });
    if (mappedRewards.some((reward) => !reward)) return NextResponse.json({ success: false, error: "Select a configured Free Fire product for each reward." }, { status: 400 });
    const enabledRewards = mappedRewards.filter((reward) => reward!.isEnabled);
    const probabilityTotal = enabledRewards.reduce((sum, reward) => sum + (reward?.probability || 0), 0);
    if (enabledRewards.length < 2 || Math.abs(probabilityTotal - 100) > 0.001 || enabledRewards.some((reward) => (reward?.probability || 0) <= 0)) {
      return NextResponse.json({ success: false, error: "Enabled reward probabilities must be greater than zero and total exactly 100%." }, { status: 400 });
    }
    if (body.isEnabled && (!process.env.WEBBUILDER_API_KEY?.trim() || enabledRewards.some((reward) => !products.find((product) => product.productCode === reward?.supplierProductCode)?.isActive))) {
      return NextResponse.json({ success: false, error: "The draw cannot be enabled until the provider is configured and each enabled reward is available." }, { status: 409 });
    }
    if (campaignId === current.campaignId && maxEntries < current.entriesIssued) {
      return NextResponse.json({ success: false, error: "The entry limit cannot be lower than the number of entries already issued." }, { status: 409 });
    }

    const changedCampaign = campaignId !== current.campaignId;
    const campaign = await FreeFireDrawCampaign.findOneAndUpdate(
      { key: config.campaignKey },
      { $set: {
        campaignId,
        isEnabled: body.isEnabled,
        ...(body.paidBoxEnabled !== undefined ? { paidBoxEnabled: body.paidBoxEnabled } : {}),
        maxEntries,
        ...(changedCampaign ? { entriesIssued: 0 } : {}),
        rewards: mappedRewards,
        updatedAt: new Date(),
      } },
      { new: true, runValidators: true },
    );
    return NextResponse.json({ success: true, campaign: { campaignId: campaign?.campaignId, isEnabled: campaign?.isEnabled, paidBoxEnabled: campaign?.paidBoxEnabled !== false, maxEntries: campaign?.maxEntries, entriesIssued: campaign?.entriesIssued } });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to save Free Fire Draw settings." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  if (!/^[a-f\d]{24}$/i.test(entryId)) return NextResponse.json({ success: false, error: "Draw entry is invalid." }, { status: 400 });
  try {
    const result = await submitFreeFireDrawDelivery(entryId);
    return NextResponse.json({ success: result.success, deliveryStatus: result.entry?.deliveryStatus, error: result.error }, { status: result.success ? 200 : 503 });
  } catch {
    return NextResponse.json({ success: false, error: "Delivery reconciliation is temporarily unavailable." }, { status: 503 });
  }
}
