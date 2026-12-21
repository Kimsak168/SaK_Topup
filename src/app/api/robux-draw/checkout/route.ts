import { NextRequest, NextResponse } from "next/server";
import { isRobuxBoxType, normalizeRobloxUsername } from "@/lib/robuxBoxConfig";
import {
  createRobuxBox,
  getRobuxBoxPublicState,
  normalizeCheckoutToken,
  robuxBoxCheckoutResponse,
  RobuxBoxError,
} from "@/lib/services/robuxBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req?: NextRequest) {
  const boxType = req ? new URL(req.url).searchParams.get("boxType") ?? "standard" : "standard";
  if (!isRobuxBoxType(boxType)) {
    return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  }
  try {
    return NextResponse.json(
      { success: true, ...(await getRobuxBoxPublicState(boxType)) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Lucky Box availability could not be loaded. Please try again." },
      { status: 503 }
    );
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeRobloxUsername(body?.playerId);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  const boxType = body?.boxType ?? "standard";
  if (!isRobuxBoxType(boxType)) {
    return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  }
  const quantity = body?.quantity === undefined ? 1 : body.quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > (boxType === "vip" ? 1 : 5)) {
    return NextResponse.json({ success: false, error: "Invalid box quantity." }, { status: 400 });
  }
  if (!playerId || !token) {
    return NextResponse.json(
      { success: false, error: "A valid Roblox Username and checkout token are required." },
      { status: 400 }
    );
  }
  try {
    const { checkout, created } = await createRobuxBox(playerId, token, boxType, quantity);
    return NextResponse.json(await robuxBoxCheckoutResponse(checkout), {
      status: created ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof RobuxBoxError
            ? error.message
            : "Checkout is temporarily unavailable. Retry this purchase to resume safely.",
      },
      { status: error instanceof RobuxBoxError ? error.status : 503 }
    );
  }
}
