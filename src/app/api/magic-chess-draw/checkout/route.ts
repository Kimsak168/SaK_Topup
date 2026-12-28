import { NextRequest, NextResponse } from "next/server";
import { normalizeMagicChessDrawAccount } from "@/lib/services/magicChessDrawService";
import {
  magicChessBoxCheckoutResponse,
  createMagicChessBox,
  MagicChessBoxError,
  normalizeCheckoutToken,
  getMagicChessBoxPublicState,
} from "@/lib/services/magicChessBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 240;

export async function GET() {
  try {
    return NextResponse.json(
      { success: true, ...(await getMagicChessBoxPublicState()) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Lucky Box availability could not be loaded. Please try again." },
      { status: 503 },
    );
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const account = normalizeMagicChessDrawAccount(body?.userId, body?.zoneId);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  if (!account || !token) {
    return NextResponse.json(
      { success: false, error: "A valid User ID, Zone ID and checkout token are required." },
      { status: 400 },
    );
  }
  try {
    const quantity = body?.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      return NextResponse.json({ success: false, error: "Choose 1 to 10 boxes." }, { status: 400 });
    }
    const { checkout, created } = await createMagicChessBox(account.userId, token, account.zoneId, quantity);
    return NextResponse.json(await magicChessBoxCheckoutResponse(checkout), {
      status: created ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof MagicChessBoxError
          ? error.message
          : "Checkout is temporarily unavailable. Retry this purchase to resume safely.",
      },
      { status: error instanceof MagicChessBoxError ? error.status : 503 },
    );
  }
}
