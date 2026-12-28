import { NextRequest, NextResponse } from "next/server";
import { mlbbOpeningHistory, checkMlbbBox, MlbbBoxError, normalizeCheckoutToken, redeemMlbbBox } from "@/lib/services/mlbbBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  if (!token) return NextResponse.json({ success: false, error: "A valid checkout token is required." }, { status: 400 });
  // Older clients identify a box by its zero-based index. Keep retries stable.
  const index = body?.boxIndex ?? 0;
  const requestId = body?.requestId ?? (Number.isInteger(index) && index >= 0 && index < 5 ? "00000000-0000-0000-0000-00000000000" + index : null);
  if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) return NextResponse.json({ success: false, error: "Retry with the same opening request ID." }, { status: 400 });
  try {
    const entry = await redeemMlbbBox(token, requestId);
    const checkout = await checkMlbbBox(token);
    return NextResponse.json({ success: true, entry, remainingBoxes: checkout.remainingBoxes ?? 0, openingHistory: await mlbbOpeningHistory(checkout) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof MlbbBoxError ? error.message : "Unable to open the box. Retry to recover the same paid reward." }, { status: error instanceof MlbbBoxError ? error.status : 503 });
  }
}
