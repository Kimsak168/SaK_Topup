import { NextRequest, NextResponse } from "next/server";
import { normalizeFreeFirePlayerId } from "@/lib/services/freeFireDrawService";
import { boxCheckoutResponse, createFreeFireBox, FreeFireBoxError, normalizeCheckoutToken, getFreeFireBoxPublicState } from "@/lib/services/freeFireBoxService";
import { isFreeFireBoxType } from "@/lib/freeFireBoxConfig";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req?: NextRequest) {
  const boxType = req ? new URL(req.url).searchParams.get("boxType") ?? "standard" : "standard";
  if (!isFreeFireBoxType(boxType)) return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  try {
    return NextResponse.json({ success: true, ...(await getFreeFireBoxPublicState(boxType)) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ success: false, error: "Lucky Box availability could not be loaded. Please try again." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeFreeFirePlayerId(body?.playerId);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  const boxType = body?.boxType ?? "standard";
  if (!isFreeFireBoxType(boxType)) return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  const quantity = body?.quantity === undefined ? 1 : body.quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > (boxType === "vip" ? 1 : 5)) {
    return NextResponse.json({ success: false, error: "Invalid box quantity." }, { status: 400 });
  }
  if (!playerId || !token) return NextResponse.json({ success: false, error: "A valid Player ID and checkout token are required." }, { status: 400 });
  try {
    const { checkout, created } = await createFreeFireBox(playerId, token, boxType, quantity);
    return NextResponse.json(await boxCheckoutResponse(checkout), { status: created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof FreeFireBoxError ? error.message : "Checkout is temporarily unavailable. Retry this purchase to resume safely." }, { status: error instanceof FreeFireBoxError ? error.status : 503 });
  }
}
