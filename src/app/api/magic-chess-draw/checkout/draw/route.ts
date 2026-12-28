import { NextRequest, NextResponse } from "next/server";
import {
  checkMagicChessBox,
  MagicChessBoxError,
  normalizeCheckoutToken,
  redeemMagicChessBox,
  getMagicChessOpeningHistory,
} from "@/lib/services/magicChessBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  if (!token) {
    return NextResponse.json({ success: false, error: "A valid checkout token is required." }, { status: 400 });
  }
  const requestId = typeof body?.requestId === "string" && /^[a-f0-9-]{36}$/i.test(body.requestId) ? body.requestId : null;
  if (!requestId) return NextResponse.json({ success: false, error: "A unique opening request ID is required. Retry with the same ID." }, { status: 400 });
  try {
    const entry = await redeemMagicChessBox(token, requestId);
    const checkout = await checkMagicChessBox(token);
    return NextResponse.json(
      { success: true, entry, remainingBoxes: checkout.remainingBoxes ?? 0, openingHistory: await getMagicChessOpeningHistory(checkout) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof MagicChessBoxError ? error.message : "Unable to open the box. Retry to recover the same paid reward.",
      },
      { status: error instanceof MagicChessBoxError ? error.status : 503 },
    );
  }
}
