import { NextRequest, NextResponse } from "next/server";
import { boxCheckoutResponse, checkFreeFireBox, FreeFireBoxError, normalizeCheckoutToken } from "@/lib/services/freeFireBoxService";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
function guestTokenFromRequest(req: NextRequest) {
  return req.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith("free_fire_box_recovery="))?.slice("free_fire_box_recovery=".length) || null;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const explicitToken = normalizeCheckoutToken(body?.checkoutToken);
  const token = explicitToken || normalizeCheckoutToken(guestTokenFromRequest(req));
  const orderNumber = typeof body?.orderNumber === "string" && /^(?:FFBOX|VIPBOX)-[a-f0-9-]{36}$|^RIEL-(?:FF|VIP|LITE)-[A-F0-9]{8}$/i.test(body.orderNumber) ? body.orderNumber : null;
  if (!token) return NextResponse.json({ success: false, error: "A valid checkout token or order number is required." }, { status: 400 });
  try {
    const checkout = await checkFreeFireBox(token);
    if (orderNumber && orderNumber !== checkout.orderNumber) throw new FreeFireBoxError("Order not found for this checkout.", 404);
    if (checkout.accountId) return NextResponse.json({ success: false, error: "This order belongs to another customer account." }, { status: 403 });
    const entryId = typeof body?.entryId === "string" ? body.entryId : undefined;
    return NextResponse.json(await boxCheckoutResponse(checkout, entryId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof FreeFireBoxError ? error.message : "Unable to check payment. Retry the same purchase." }, { status: error instanceof FreeFireBoxError ? error.status : 503 });
  }
}
