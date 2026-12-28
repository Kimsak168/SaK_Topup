import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import { hasValidMagicChessOdds, magicChessUnits, magicChessBasisPoints } from "@/lib/magicChessOdds";
import { MagicChessDrawCampaign } from "@/models/MagicChessDrawCampaign";
import { MagicChessDrawEntry } from "@/models/MagicChessDrawEntry";
import {
  ensureMagicChessDrawCampaign,
  getMagicChessPackages,
  isUsableMagicChessProduct,
  MAGIC_CHESS_CAMPAIGN_KEY,
  MAGIC_CHESS_REWARD_DEFINITIONS,
  refreshMagicChessDrawDelivery,
  submitMagicChessDrawDelivery,
} from "@/lib/services/magicChessDrawService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  try {
    const campaign = await ensureMagicChessDrawCampaign();
    const products = await getMagicChessPackages();
    const entries = await MagicChessDrawEntry.find({ $or: [
      { campaignId: campaign.campaignId },
      { campaignId: /^paid:RIEL-MC-/ },
    ] })
      .sort({ createdAt: -1 }).limit(100)
      .select("userId zoneId playerName rewardName deliveryStatus providerStatus deliveryError createdAt")
      .lean();
    return NextResponse.json({
      success: true,
      campaign: {
        campaignId: campaign.campaignId,
        paidBoxEnabled: campaign.paidBoxEnabled === true,
        maxEntries: campaign.maxEntries,
        entriesIssued: campaign.entriesIssued,
      },
      rewards: MAGIC_CHESS_REWARD_DEFINITIONS.map(definition => {
        const product = products.find(product => product.supplierProductCode === definition.productSku);
        const reward = campaign.rewards.find(reward => reward.rewardId === definition.rewardId);
        return {
          ...definition,
          productImage: product?.customImage || definition.productImage,
          probability: reward?.probability ?? 0,
          inventoryLimit: reward?.inventoryLimit ?? 0,
          awardedCount: reward?.awardedCount ?? 0,
          isActive: reward?.isActive === true,
          productAvailable: isUsableMagicChessProduct(product, magicChessUnits(definition.rewardId)),
          catalogName: product?.name || null,
        };
      }),
      entries: entries.map(entry => ({ ...entry, id: String(entry._id), _id: undefined })),
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to load Magic Chess: Go Go Draw settings." }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  if (typeof body?.paidBoxEnabled !== "boolean" ||
    !Number.isSafeInteger(body?.maxEntries) || body.maxEntries < 1 || body.maxEntries > 100_000 ||
    !Array.isArray(body?.rewards) || body.rewards.length === 0 || body.rewards.length > MAGIC_CHESS_REWARD_DEFINITIONS.length) {
    return NextResponse.json({ success: false, error: "Provide box settings, rewards and an entry limit of 1–100,000." }, { status: 400 });
  }
  try {
    const current = await ensureMagicChessDrawCampaign();
    const submitted = new Map<string, { isActive: boolean; probability: number; inventoryLimit: number }>();
    for (const input of body.rewards) {
      if (!input || typeof input.rewardId !== "string" || submitted.has(input.rewardId) ||
        !MAGIC_CHESS_REWARD_DEFINITIONS.some(definition => definition.rewardId === input.rewardId) ||
        typeof input.isActive !== "boolean" || typeof input.probability !== "number" ||
        magicChessBasisPoints(input.probability) === null ||
        !Number.isSafeInteger(input.inventoryLimit) || input.inventoryLimit < 0 || input.inventoryLimit > 1_000_000) {
        return NextResponse.json({ success: false, error: "Rewards must be unique Magic Chess packages with valid odds (up to two decimals) and inventory limits." }, { status: 400 });
      }
      submitted.set(input.rewardId, input);
    }
    const rewards = MAGIC_CHESS_REWARD_DEFINITIONS.map(definition => {
      const saved = current.rewards.find(reward => reward.rewardId === definition.rewardId);
      const input = submitted.get(definition.rewardId);
      return {
        ...definition, gameCategory: "magic-chess" as const,
        probability: input?.probability ?? saved?.probability ?? 0,
        inventoryLimit: input?.inventoryLimit ?? saved?.inventoryLimit ?? 0,
        awardedCount: saved?.awardedCount ?? 0,
        isActive: input?.isActive ?? false,
      };
    });
    if (rewards.some(reward => reward.inventoryLimit > 0 && reward.inventoryLimit < reward.awardedCount) || body.maxEntries < current.entriesIssued) {
      return NextResponse.json({ success: false, error: "Limits cannot be below reserved inventory or issued entries." }, { status: 409 });
    }
    if (body.paidBoxEnabled) {
      if (!hasValidMagicChessOdds(rewards)) return NextResponse.json({ success: false, error: "Active reward odds must total exactly 100% before enabling the box." }, { status: 400 });
      if (!process.env.WEBBUILDER_API_KEY?.trim()) return NextResponse.json({ success: false, error: "Configure WebBuilder delivery before enabling the box." }, { status: 409 });
      const products = await getMagicChessPackages();
      const unavailable = rewards.find(reward => reward.isActive && reward.probability > 0 && (
        !isUsableMagicChessProduct(products.find(product => product.supplierProductCode === reward.productSku), magicChessUnits(reward.rewardId)) ||
        (reward.inventoryLimit > 0 && reward.inventoryLimit <= reward.awardedCount)
      ));
      if (unavailable) {
        return NextResponse.json({ success: false, error: `${unavailable.rewardName} or its inventory is unavailable.` }, { status: 409 });
      }
    }
    // A concurrent reservation changes updatedAt, so stale counters cannot be saved.
    const campaign = await MagicChessDrawCampaign.findOneAndUpdate({
      key: MAGIC_CHESS_CAMPAIGN_KEY,
      updatedAt: current.updatedAt,
      entriesIssued: current.entriesIssued,
      $and: current.rewards.map(reward => ({ rewards: { $elemMatch: { rewardId: reward.rewardId, awardedCount: reward.awardedCount } } })),
    }, { $set: {
      paidBoxEnabled: body.paidBoxEnabled,
      maxEntries: body.maxEntries,
      rewards,
    } }, { returnDocument: "after", runValidators: true });
    if (!campaign) return NextResponse.json({ success: false, error: "Limits cannot be below reserved inventory or issued entries. Refresh and try again." }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to save Magic Chess: Go Go Draw settings." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  if (!/^[a-f\d]{24}$/i.test(entryId)) return NextResponse.json({ success: false, error: "Draw entry is invalid." }, { status: 400 });
  try {
    await ensureMagicChessDrawCampaign();
    if (body.retryFailed === true) {
      const result = await submitMagicChessDrawDelivery(entryId, true);
      return NextResponse.json({ success: result.success, deliveryStatus: result.entry?.deliveryStatus, error: result.error }, { status: result.success ? 200 : 503 });
    }
    const entry = await MagicChessDrawEntry.findById(entryId);
    if (!entry) return NextResponse.json({ success: false, error: "Draw entry not found." }, { status: 404 });
    const current = entry.providerOrderId
      ? await refreshMagicChessDrawDelivery(entry)
      : (await submitMagicChessDrawDelivery(entryId)).entry || entry;
    return NextResponse.json({ success: true, deliveryStatus: current.deliveryStatus });
  } catch {
    return NextResponse.json({ success: false, error: "Delivery reconciliation is temporarily unavailable." }, { status: 503 });
  }
}
