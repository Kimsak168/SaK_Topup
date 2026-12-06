import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { FreeFireDrawEntry } from "@/models/FreeFireDrawEntry";
import {
  createFreeFireDrawEntry,
  getFreeFireDrawPublicState,
  normalizeFreeFirePlayerId,
  submitFreeFireDrawDelivery,
  verifyFreeFirePlayer,
} from "@/lib/services/freeFireDrawService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await connectDB();
    return NextResponse.json({ success: true, ...(await getFreeFireDrawPublicState()) }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Free Draw information is temporarily unavailable." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeFreeFirePlayerId(body?.playerId);
  if (!playerId) return NextResponse.json({ success: false, error: "Enter a valid Free Fire Player ID." }, { status: 400 });

  try {
    const campaign = await getFreeFireDrawPublicState();
    if (!campaign.isOpen) return NextResponse.json({ success: false, error: campaign.notice }, { status: 503 });

    const verification = await verifyFreeFirePlayer(playerId);
    if (!verification.success) {
      return NextResponse.json({ success: false, error: verification.message, unavailable: verification.unavailable }, {
        status: verification.unavailable ? 503 : 400,
      });
    }

    const result = await createFreeFireDrawEntry(playerId, verification.playerName);
    if (!result.entry) return NextResponse.json({ success: false, error: result.error || "Unable to create a draw entry." }, { status: 409 });
    const entry = result.created || result.entry.deliveryStatus === "selected"
      ? await submitFreeFireDrawDelivery(String(result.entry._id))
      : { success: result.entry.deliveryStatus !== "failed", entry: result.entry };

    return NextResponse.json({
      success: true,
      existingEntry: !result.created,
      entry: {
        id: String(entry.entry?._id || result.entry._id),
        campaignId: result.entry.campaignId,
        playerId: result.entry.playerId,
        playerName: result.entry.playerName,
        rewardKey: result.entry.rewardKey,
        rewardLabel: result.entry.rewardLabel,
        probability: result.entry.probability,
        deliveryStatus: entry.entry?.deliveryStatus || result.entry.deliveryStatus,
        providerStatus: entry.entry?.providerStatus || result.entry.providerStatus || null,
        deliveryNotice: ("error" in entry ? entry.error : undefined) || entry.entry?.deliveryError || null,
      },
    }, { status: result.created ? 201 : 200 });
  } catch (error) {
    console.error("[Free Fire Draw] Entry error:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ success: false, error: "The draw is temporarily unavailable. Please try again." }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeFreeFirePlayerId(body?.playerId);
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  if (!playerId || !/^[a-f\d]{24}$/i.test(entryId)) {
    return NextResponse.json({ success: false, error: "Invalid entry status request." }, { status: 400 });
  }

  try {
    await connectDB();
    const entry = await FreeFireDrawEntry.findOne({ _id: entryId, playerId });
    if (!entry) return NextResponse.json({ success: false, error: "Draw entry not found." }, { status: 404 });
    const { refreshFreeFireDrawDelivery } = await import("@/lib/services/freeFireDrawService");
    const current = !entry.providerOrderId && entry.deliveryStatus === "processing"
      ? (await submitFreeFireDrawDelivery(String(entry._id))).entry || entry
      : await refreshFreeFireDrawDelivery(entry);
    return NextResponse.json({
      success: true,
      entry: {
        id: String(current._id),
        playerId: current.playerId,
        playerName: current.playerName,
        rewardKey: current.rewardKey,
        rewardLabel: current.rewardLabel,
        probability: current.probability,
        deliveryStatus: current.deliveryStatus,
        providerStatus: current.providerStatus || null,
        deliveryNotice: current.deliveryError || null,
      },
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return NextResponse.json({ success: false, error: "Delivery status is temporarily unavailable." }, { status: 503 });
  }
}
