import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { MlbbDrawEntry } from "@/models/MlbbDrawEntry";
import {
  createMlbbDrawEntry,
  getMlbbDrawPublicState,
  normalizeMlbbDrawAccount,
  publicMlbbDrawEntry,
  refreshMlbbDrawDelivery,
  submitMlbbDrawDelivery,
  verifyMlbbDrawAccount,
} from "@/lib/services/mlbbDrawService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json({ success: true, ...(await getMlbbDrawPublicState()) }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Mobile Legends draw information is temporarily unavailable." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const account = normalizeMlbbDrawAccount(body?.userId, body?.zoneId);
  if (!account) return NextResponse.json({ success: false, error: "Enter a valid Mobile Legends User ID and 4–5 digit Zone ID." }, { status: 400 });

  try {
    const state = await getMlbbDrawPublicState();
    if (!state.isOpen) return NextResponse.json({ success: false, error: state.notice || "The Mobile Legends draw is closed." }, { status: 503 });

    const verification = await verifyMlbbDrawAccount(account.userId, account.zoneId);
    if (!verification.success) {
      return NextResponse.json({
        success: false,
        error: verification.message,
        unavailable: verification.unavailable,
      }, { status: verification.unavailable ? 503 : 400 });
    }

    const result = await createMlbbDrawEntry(account.userId, account.zoneId, verification.playerName);
    if (!result.entry) return NextResponse.json({ success: false, error: result.error || "Unable to create a Mobile Legends draw entry." }, { status: 409 });
    const delivery = result.created || ["selected", "processing"].includes(result.entry.deliveryStatus)
      ? await submitMlbbDrawDelivery(String(result.entry._id))
      : { success: result.entry.deliveryStatus === "delivered", entry: result.entry };
    const currentEntry = delivery.entry || result.entry;
    return NextResponse.json({
      success: true,
      created: result.created,
      entry: publicMlbbDrawEntry(currentEntry),
    }, { status: result.created ? 201 : 200 });
  } catch (error) {
    console.error("[MLBB Draw] Entry request failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ success: false, error: "The Mobile Legends draw is temporarily unavailable." }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const account = normalizeMlbbDrawAccount(body?.userId, body?.zoneId);
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  if (!account || !/^[a-f\d]{24}$/i.test(entryId)) {
    return NextResponse.json({ success: false, error: "Invalid Mobile Legends entry status request." }, { status: 400 });
  }

  try {
    const verification = await verifyMlbbDrawAccount(account.userId, account.zoneId);
    if (!verification.success) return NextResponse.json({ success: false, error: verification.message }, { status: 403 });
    await connectDB();
    const entry = await MlbbDrawEntry.findOne({ _id: entryId, userId: account.userId, zoneId: account.zoneId });
    if (!entry) return NextResponse.json({ success: false, error: "Mobile Legends draw entry not found." }, { status: 404 });

    const current = !entry.providerOrderId && entry.deliveryStatus === "processing"
      ? (await submitMlbbDrawDelivery(String(entry._id))).entry || entry
      : await refreshMlbbDrawDelivery(entry);
    return NextResponse.json({ success: true, entry: publicMlbbDrawEntry(current) }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Delivery status is temporarily unavailable." }, { status: 503 });
  }
}
