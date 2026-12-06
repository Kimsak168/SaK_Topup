import { NextRequest, NextResponse } from "next/server";
import { boxCheckoutResponse, checkFreeFireBox, FreeFireBoxError, normalizeCheckoutToken } from "@/lib/services/freeFireBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  if (!token) return NextResponse.json({ success: false, error: "A valid checkout token is required." }, { status: 400 });
  try {
    return NextResponse.json(await boxCheckoutResponse(await checkFreeFireBox(token)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof FreeFireBoxError ? error.message : "Unable to check payment. Retry the same purchase." }, { status: error instanceof FreeFireBoxError ? error.status : 503 });
  }
}
