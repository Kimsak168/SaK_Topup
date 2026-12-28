import { NextRequest, NextResponse } from "next/server";
import { relayTikTokBrowserEvent } from "@/lib/tiktokEvents";

export const dynamic = "force-dynamic";

const allowedEvents = new Set(["ViewContent", "Search", "InitiateCheckout"]);

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ success: false, error: "Invalid event payload" }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const allowedFields = new Set(["event", "event_id", "page_path", "content_id", "content_name", "content_type", "search_string", "value", "currency", "quantity"]);
  if (Object.keys(input).some((key) => !allowedFields.has(key))) {
    return NextResponse.json({ success: false, error: "Invalid event payload" }, { status: 400 });
  }
  if (typeof input.event !== "string" || !allowedEvents.has(input.event)) {
    return NextResponse.json({ success: false, error: "Unsupported event" }, { status: 400 });
  }
  if (typeof input.event_id !== "string" || input.event_id.length < 8 || input.event_id.length > 128 ||
    typeof input.page_path !== "string" || !input.page_path.startsWith("/") || input.page_path.startsWith("//") || /[?#\\]/.test(input.page_path) || input.page_path.length > 2048 ||
    (input.event !== "Search" && (typeof input.content_id !== "string" || !input.content_id.trim() || input.content_id.length > 256 ||
      typeof input.content_name !== "string" || !input.content_name.trim() || input.content_name.length > 256 ||
      !["product", "product_group"].includes(String(input.content_type)))) ||
    (input.event === "Search" && (typeof input.search_string !== "string" || !input.search_string.trim() || input.search_string.length > 256)) ||
    (input.value !== undefined && (typeof input.value !== "number" || !Number.isFinite(input.value) || input.value < 0)) ||
    (input.currency !== undefined && (typeof input.currency !== "string" || !/^[A-Z]{3}$/.test(input.currency))) ||
    (input.quantity !== undefined && (typeof input.quantity !== "number" || !Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 1000))) {
    return NextResponse.json({ success: false, error: "Invalid event properties" }, { status: 400 });
  }

  if (!process.env.TIKTOK_ACCESS_TOKEN) {
    console.error("[TikTok Events] Browser event relay is not configured.");
    return NextResponse.json({ success: false, error: "Event service unavailable" }, { status: 503 });
  }

  try {
    await relayTikTokBrowserEvent({
      event: input.event as "ViewContent" | "Search" | "InitiateCheckout",
      eventId: input.event_id,
      pagePath: input.page_path,
      ...(typeof input.content_id === "string" ? { contentId: input.content_id.trim() } : {}),
      ...(typeof input.content_name === "string" ? { contentName: input.content_name.trim() } : {}),
      ...(input.content_type === "product" || input.content_type === "product_group" ? { contentType: input.content_type } : {}),
      ...(typeof input.search_string === "string" ? { searchString: input.search_string.trim() } : {}),
      ...(typeof input.value === "number" ? { value: input.value } : {}),
      ...(typeof input.currency === "string" ? { currency: input.currency } : {}),
      ...(typeof input.quantity === "number" ? { quantity: input.quantity } : {}),
    });
    return NextResponse.json({ success: true }, { status: 202 });
  } catch (error) {
    console.error("[TikTok Events] Browser event delivery failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ success: false, error: "Event service unavailable" }, { status: 503 });
  }
}
