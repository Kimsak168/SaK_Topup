import { NextRequest, NextResponse } from "next/server";
import { normalizeFreeFirePlayerId, verifyFreeFirePlayer } from "@/lib/services/freeFireDrawService";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeFreeFirePlayerId(body?.playerId);
  if (!playerId) return NextResponse.json({ success: false, error: "Enter a valid Free Fire Player ID." }, { status: 400 });
  try {
    const result = await verifyFreeFirePlayer(playerId);
    return NextResponse.json(result.success
      ? { success: true, playerId, playerName: result.playerName }
      : { success: false, error: result.message, unavailable: result.unavailable },
    { status: result.success ? 200 : result.unavailable ? 503 : 400 });
  } catch {
    return NextResponse.json({ success: false, error: "Account verification is temporarily unavailable." }, { status: 503 });
  }
}
