import { NextRequest, NextResponse } from "next/server";
import { MlbbBoxError, normalizeCheckoutToken, redeemMlbbBox } from "@/lib/services/mlbbBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  if (!token) return NextResponse.json({ success: false, error: "A valid checkout token is required." }, { status: 400 });
  try {
    return NextResponse.json({ success: true, entry: await redeemMlbbBox(token) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof MlbbBoxError ? error.message : "Unable to open the box. Retry to recover the same paid reward." }, { status: error instanceof MlbbBoxError ? error.status : 503 });
  }
}
