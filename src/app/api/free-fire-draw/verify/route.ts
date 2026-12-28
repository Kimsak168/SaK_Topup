import { after, NextRequest, NextResponse } from "next/server";
import { normalizeFreeFirePlayerId, verifyFreeFirePlayer } from "@/lib/services/freeFireDrawService";
import { lookupG2BulkPlayer, VERIFICATION_DEADLINE_MS } from "@/lib/services/playerLookup";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeFreeFirePlayerId(body?.playerId);
  if (!playerId) return NextResponse.json({ success: false, error: "Enter a valid Free Fire Player ID." }, { status: 400 });
  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(VERIFICATION_DEADLINE_MS)]);
    const lookup = await lookupG2BulkPlayer("freefire_khsgmy", playerId, undefined, signal);
    if (lookup?.success) {
      // Warm the supplier check only. No inventory or payment is created here.
      after(async () => {
        await verifyFreeFirePlayer(playerId).catch(() => undefined);
      });
    }
    const result = lookup ?? await verifyFreeFirePlayer(playerId, signal);
    return NextResponse.json(result.success
      ? { success: true, playerId, playerName: result.playerName }
      : { success: false, error: result.message, unavailable: result.unavailable },
    { status: result.success ? 200 : result.unavailable ? 503 : 400, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ success: false, error: "Account verification is temporarily unavailable." }, { status: 503 });
  }
}
