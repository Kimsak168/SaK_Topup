import { NextRequest, NextResponse } from "next/server";
import { normalizeFreeFirePlayerId } from "@/lib/services/freeFireDrawService";
import { boxCheckoutResponse, createFreeFireBox, findFreeFireBox, FreeFireBoxError, normalizeCheckoutToken, getFreeFireBoxPublicState, reconcileFreeFireBoxCheckout } from "@/lib/services/freeFireBoxService";
import { isFreeFireBoxType } from "@/lib/freeFireBoxConfig";

export const dynamic = "force-dynamic";
export const maxDuration = 240;
const GUEST_RECOVERY_COOKIE = "free_fire_box_recovery";
function readGuestRecoveryToken(req: NextRequest) {
  return req.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${GUEST_RECOVERY_COOKIE}=`))?.slice(GUEST_RECOVERY_COOKIE.length + 1) || null;
}

export async function GET(req?: NextRequest) {
  const boxType = req ? new URL(req.url).searchParams.get("boxType") ?? "standard" : "standard";
  if (!isFreeFireBoxType(boxType)) return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  try {
    // Only the server can read the HttpOnly recovery cookie.
    const hasGuestRecovery = Boolean(req && normalizeCheckoutToken(readGuestRecoveryToken(req)));
    return NextResponse.json(
      { success: true, ...(await getFreeFireBoxPublicState(boxType)), hasGuestRecovery },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ success: false, error: "Lucky Box availability could not be loaded. Please try again." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const playerId = normalizeFreeFirePlayerId(body?.playerId);
  const token = normalizeCheckoutToken(body?.checkoutToken);
  const boxType = body?.boxType ?? "standard";
  const quantity = body?.quantity === undefined ? 1 : body.quantity;
  if (!isFreeFireBoxType(boxType)) return NextResponse.json({ success: false, error: "Invalid box type." }, { status: 400 });
  if (!playerId || !token) return NextResponse.json({ success: false, error: "A valid Player ID and checkout token are required." }, { status: 400 });
  try {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      return NextResponse.json({ success: false, error: "Choose 1 to 10 boxes." }, { status: 400 });
    }
    const recoveryToken = normalizeCheckoutToken(readGuestRecoveryToken(req));
    if (recoveryToken && recoveryToken !== token) {
      const previous = await findFreeFireBox(recoveryToken).catch((error) => {
        if (error instanceof FreeFireBoxError && error.status === 404) return null;
        throw error;
      });
      if (previous && !previous.accountId) {
        const current = previous.paymentStatus === "PENDING"
          ? await reconcileFreeFireBoxCheckout(previous).catch(() => previous)
          : previous;
        const pending = current.paymentStatus === "PENDING" && current.expiresAt.getTime() > Date.now();
        const unopened = current.paymentStatus === "PAID" && (current.remainingBoxes ?? (current.entryId ? 0 : 1)) > 0;
        if (pending || unopened || current.paymentStatus === "REVIEW") {
          return NextResponse.json({ success: false, error: "Resume the existing guest box before starting another purchase." }, { status: 409 });
        }
      }
    }
    const { checkout, created } = await createFreeFireBox(playerId, token, boxType, quantity);
    const response = NextResponse.json(await boxCheckoutResponse(checkout), { status: created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
    response.cookies.set(GUEST_RECOVERY_COOKIE, token, {
      path: "/api/free-fire-draw/checkout", maxAge: 31536000, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
    });
    return response;
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof FreeFireBoxError ? error.message : "Checkout is temporarily unavailable. Retry this purchase to resume safely." }, { status: error instanceof FreeFireBoxError ? error.status : 503 });
  }
}
