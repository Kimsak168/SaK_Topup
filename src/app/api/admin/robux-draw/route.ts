import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { RobuxDrawCampaign } from "@/models/RobuxDrawCampaign";
import { RobuxDrawEntry } from "@/models/RobuxDrawEntry";
import { isVngzzGameConfigured } from "@/lib/suppliers/vngzz2";
import {
  isRobuxBoxType,
  ROBUX_BOX_CONFIG,
  ROBUX_BOX_REWARD_LABELS,
  ROBUX_REWARD_SKUS,
  type RobuxRewardKey,
} from "@/lib/robuxBoxConfig";
import {
  ensureRobuxDrawCampaign,
  getRobuxPackages,
  refreshRobuxDrawDelivery,
  submitRobuxDrawDelivery,
} from "@/lib/services/robuxBoxService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const boxType = new URL(req.url).searchParams.get("boxType") ?? "standard";
  if (!isRobuxBoxType(boxType)) {
    return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  }
  const config = ROBUX_BOX_CONFIG[boxType];

  try {
    await connectDB();
    const campaign = await ensureRobuxDrawCampaign(boxType);
    const packages = await getRobuxPackages();
    const packagesBySku = new Map(packages.map((p) => [p.supplierProductCode, p]));

    const rewards = config.rewardKeys.map((key) => {
      const saved = campaign.rewards.find((r) => r.key === key);
      const sku = saved?.supplierProductCode || ROBUX_REWARD_SKUS[key as RobuxRewardKey];
      const pkg = packagesBySku.get(sku);
      return {
        key,
        label: ROBUX_BOX_REWARD_LABELS[key as RobuxRewardKey],
        productCode: sku,
        catalogName: pkg?.name || `${ROBUX_BOX_REWARD_LABELS[key as RobuxRewardKey]} (${sku})`,
        buyingPrice: typeof pkg?.buyingPrice === "number" ? pkg.buyingPrice : null,
        sellingPrice: typeof pkg?.sellingPrice === "number" ? pkg.sellingPrice : null,
        productAvailable: pkg ? pkg.isActive !== false && pkg.supplierAvailable !== false : true,
        probability: saved?.probability ?? 0,
        inventoryLimit: saved?.inventoryLimit ?? 0,
        awardedCount: saved?.awardedCount ?? 0,
        isEnabled: saved ? saved.isEnabled : true,
        image: saved?.image || pkg?.customImage || "/images/roblox-official.webp",
      };
    });

    const entries = await RobuxDrawEntry.find({ campaignId: campaign.campaignId })
      .sort({ createdAt: -1 })
      .limit(100)
      .select(
        "playerId playerName rewardKey rewardLabel supplierProductCode probability deliveryStatus providerOrderId providerStatus providerReference deliveryError createdAt"
      )
      .lean();

    return NextResponse.json(
      {
        success: true,
        campaign: {
          campaignId: campaign.campaignId,
          paidBoxEnabled: campaign.paidBoxEnabled !== false,
          maxEntries: campaign.maxEntries,
          entriesIssued: campaign.entriesIssued,
          rewards,
        },
        entries: entries.map((entry) => ({ ...entry, id: String(entry._id), _id: undefined })),
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch {
    return NextResponse.json({ success: false, error: "Unable to load Robux Draw settings." }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  const boxType = body?.boxType ?? "standard";
  if (!isRobuxBoxType(boxType)) {
    return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  }
  const config = ROBUX_BOX_CONFIG[boxType];
  const rewardKeys: readonly string[] = config.rewardKeys;

  if (
    !body ||
    typeof body !== "object" ||
    typeof body.paidBoxEnabled !== "boolean" ||
    !Array.isArray(body.rewards) ||
    body.rewards.length !== 4
  ) {
    return NextResponse.json({ success: false, error: "Provide all four rewards and box status." }, { status: 400 });
  }

  const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim().toLowerCase() : "";
  const maxEntries = Number(body.maxEntries);
  if (
    !/^[a-z0-9][a-z0-9-]{2,59}$/.test(campaignId) ||
    !Number.isInteger(maxEntries) ||
    maxEntries < 1 ||
    maxEntries > 100_000
  ) {
    return NextResponse.json({ success: false, error: "Campaign ID or entry limit is invalid." }, { status: 400 });
  }

  try {
    await connectDB();
    const current = await ensureRobuxDrawCampaign(boxType);
    const rewardByKey = new Map<string, Record<string, unknown>>();
    for (const reward of body.rewards) {
      if (!reward || typeof reward !== "object" || !rewardKeys.includes(String(reward.key))) {
        return NextResponse.json({ success: false, error: "Reward category is invalid." }, { status: 400 });
      }
      if (rewardByKey.has(String(reward.key))) {
        return NextResponse.json({ success: false, error: "Reward categories must be unique." }, { status: 400 });
      }
      rewardByKey.set(String(reward.key), reward as Record<string, unknown>);
    }
    if (rewardKeys.some((key) => !rewardByKey.has(key))) {
      return NextResponse.json({ success: false, error: "All four reward categories are required." }, { status: 400 });
    }

    const mappedRewards = config.rewardKeys.map((key) => {
      const input = rewardByKey.get(key)!;
      const probability = Number(input.probability);
      const rawInv = Number(input.inventoryLimit ?? 0);
      const isEnabled = input.isEnabled;
      const image = typeof input.image === "string" ? input.image.trim() : "";
      const imageIsSafe =
        !image ||
        ((image.startsWith("/images/") || image.startsWith("/api/packages/")) && !image.includes("..")) ||
        (() => {
          try {
            return new URL(image).protocol === "https:";
          } catch {
            return false;
          }
        })();
      if (
        typeof isEnabled !== "boolean" ||
        !Number.isFinite(probability) ||
        probability < 0 ||
        probability > 100 ||
        !Number.isInteger(rawInv) ||
        rawInv < 0 ||
        rawInv > 1_000_000 ||
        !imageIsSafe ||
        image.length > 500
      ) {
        return null;
      }
      const prevAwarded =
        campaignId === current.campaignId ? current.rewards.find((r) => r.key === key)?.awardedCount || 0 : 0;
      return {
        key,
        label: ROBUX_BOX_REWARD_LABELS[key as RobuxRewardKey],
        supplierProductCode: ROBUX_REWARD_SKUS[key as RobuxRewardKey],
        probability,
        inventoryLimit: rawInv === 0 ? null : rawInv,
        awardedCount: prevAwarded,
        isEnabled,
        image: image || "/images/roblox-official.webp",
      };
    });

    if (mappedRewards.some((r) => !r)) {
      return NextResponse.json({ success: false, error: "Invalid reward probability or inventory values." }, { status: 400 });
    }
    const validRewards = mappedRewards as NonNullable<(typeof mappedRewards)[number]>[];
    const enabledRewards = validRewards.filter((r) => r.isEnabled);
    const probabilityTotal = enabledRewards.reduce((sum, r) => sum + r.probability, 0);

    if (body.paidBoxEnabled && enabledRewards.length !== 4) {
      return NextResponse.json(
        { success: false, error: "All four rewards must remain enabled for the Lucky Box UI (set probability to 0% for inactive tiers)." },
        { status: 400 }
      );
    }
    if (
      !enabledRewards.some((r) => r.probability > 0) ||
      Math.abs(probabilityTotal - 100) > 0.001
    ) {
      return NextResponse.json(
        { success: false, error: "Enabled reward probabilities must total exactly 100%." },
        { status: 400 }
      );
    }
    if (body.paidBoxEnabled && !isVngzzGameConfigured()) {
      return NextResponse.json(
        { success: false, error: "The campaign cannot be enabled until VNGZZ2 delivery is configured." },
        { status: 409 }
      );
    }
    if (campaignId === current.campaignId && maxEntries < current.entriesIssued) {
      return NextResponse.json(
        { success: false, error: "The entry limit cannot be lower than entries already issued." },
        { status: 409 }
      );
    }

    const changedCampaign = campaignId !== current.campaignId;
    const campaign = await RobuxDrawCampaign.findOneAndUpdate(
      { key: config.campaignKey },
      {
        $set: {
          campaignId,
          paidBoxEnabled: body.paidBoxEnabled,
          maxEntries,
          ...(changedCampaign ? { entriesIssued: 0 } : {}),
          rewards: validRewards,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after", runValidators: true }
    );
    return NextResponse.json({
      success: true,
      campaign: {
        campaignId: campaign?.campaignId,
        paidBoxEnabled: campaign?.paidBoxEnabled !== false,
        maxEntries: campaign?.maxEntries,
        entriesIssued: campaign?.entriesIssued,
      },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Unable to save Robux Draw settings." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  if (!/^[a-f\d]{24}$/i.test(entryId)) {
    return NextResponse.json({ success: false, error: "Draw entry is invalid." }, { status: 400 });
  }
  try {
    if (body?.retryFailed === true) {
      const result = await submitRobuxDrawDelivery(entryId, true);
      return NextResponse.json(
        { success: result.success, deliveryStatus: result.entry?.deliveryStatus, error: result.error },
        { status: result.success ? 200 : 503 }
      );
    }
    const entry = await RobuxDrawEntry.findById(entryId);
    if (!entry) return NextResponse.json({ success: false, error: "Draw entry not found." }, { status: 404 });
    const current = entry.providerOrderId
      ? await refreshRobuxDrawDelivery(entry)
      : (await submitRobuxDrawDelivery(entryId)).entry || entry;
    return NextResponse.json({
      success: true,
      deliveryStatus: current.deliveryStatus,
      providerStatus: current.providerStatus || null,
    });
  } catch {
    return NextResponse.json({ success: false, error: "Delivery reconciliation is temporarily unavailable." }, { status: 503 });
  }
}
