import { NextRequest, NextResponse } from "next/server";
import { normalizeCheckoutToken, redeemRobuxBox, RobuxBoxError } from "@/lib/services/robuxBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  if (!token) {
    return NextResponse.json({ success: false, error: "A valid checkout token is required." }, { status: 400 });
  }
  try {
    const entries = await redeemRobuxBox(token, body.boxIndex);
    return NextResponse.json(
      { success: true, entry: entries.at(-1), entries },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof RobuxBoxError
            ? error.message
            : "Unable to open the box. Retry to recover the same paid reward.",
      },
      { status: error instanceof RobuxBoxError ? error.status : 503 }
    );
  }
}
