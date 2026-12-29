import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import { FreeFireBoxError, openFreeFireBoxForCustomer } from "@/lib/services/freeFireBoxService";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  if (typeof body?.orderNumber !== "string" || !body.orderNumber || body.orderNumber.length > 80 ||
      !Number.isInteger(body.remainingBoxes) || body.remainingBoxes < 1 || body.remainingBoxes > 20) {
    return NextResponse.json({ success: false, error: "Provide the order number and unopened box count." }, { status: 400 });
  }
  try {
    const { entry, remainingBoxes } = await openFreeFireBoxForCustomer(body.orderNumber, body.remainingBoxes);
    return NextResponse.json({ success: true, reward: entry.rewardLabel, deliveryStatus: entry.deliveryStatus, remainingBoxes });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof FreeFireBoxError ? error.message : "Could not confirm the opening. Refresh the order to check its status." },
      { status: error instanceof FreeFireBoxError ? error.status : 503 });
  }
}
