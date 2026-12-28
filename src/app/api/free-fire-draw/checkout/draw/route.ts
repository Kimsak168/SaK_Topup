import { NextRequest, NextResponse } from "next/server";
import { FreeFireBoxError, normalizeCheckoutToken, redeemFreeFireBox } from "@/lib/services/freeFireBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const rawRecoveryToken = req.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith("free_fire_box_recovery="))?.slice("free_fire_box_recovery=".length);
  const explicitToken = normalizeCheckoutToken(body?.checkoutToken);
  const token = explicitToken || normalizeCheckoutToken(rawRecoveryToken);
  const orderNumber = typeof body?.orderNumber === "string" && /^(?:FFBOX|VIPBOX)-[a-f0-9-]{36}$|^RIEL-(?:FF|VIP|LITE)-[A-F0-9]{8}$/i.test(body.orderNumber) ? body.orderNumber : null;
  if (!token) return NextResponse.json({ success: false, error: "A valid checkout token or order number is required." }, { status: 400 });
  // Older clients identify a box by its zero-based index. Keep retries stable.
  const index = body?.boxIndex ?? 0;
  const requestId = body?.requestId ?? (Number.isInteger(index) && index >= 0 && index < 5 ? "00000000-0000-0000-0000-00000000000" + index : null);
  if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) return NextResponse.json({ success: false, error: "A unique opening request ID is required. Retry with the same ID." }, { status: 400 });
  try {
    return NextResponse.json({ success: true, ...(await redeemFreeFireBox(token, requestId, undefined, orderNumber || undefined)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof FreeFireBoxError ? error.message : "Unable to open the box. Retry to recover the same paid reward." }, { status: error instanceof FreeFireBoxError ? error.status : 503 });
  }
}
