import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { isCronAuthorized } from "@/lib/cronAuth";
import { logCronEvent } from "@/lib/cronLogger";
import { pollLarastockDeliveries } from "@/lib/services/larastockDeliveryWorker";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  try {
    await connectDB();
    const result = await pollLarastockDeliveries(1);
    const durationMs = Date.now() - startedAt;
    logCronEvent({ tag: "CRON_LARASTOCK", event: "summary", durationMs, stats: { ...result } });
    return NextResponse.json({ success: true, job: "larastock-orders", durationMs, ...result });
  } catch (error) {
    logCronEvent({
      tag: "CRON_LARASTOCK",
      event: "permanent_error",
      error: error instanceof Error ? error.message : "LaraStock delivery worker unavailable",
    });
    return NextResponse.json({ success: false, error: "LaraStock delivery worker unavailable" }, { status: 503 });
  }
}

export const POST = GET;
