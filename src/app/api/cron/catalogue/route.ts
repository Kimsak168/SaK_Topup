import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { fetchLarastockCatalogue } from "@/lib/larastock";
import { logCronEvent } from "@/lib/cronLogger";
import { syncPackagesFromSuppliers } from "@/lib/services/syncService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) {
    logCronEvent({
      tag: "CRON_AUTH",
      event: "permanent_error",
      error: "Unauthorized cron access attempt to /api/cron/catalogue",
    });
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  logCronEvent({ tag: "CRON_CATALOGUE", event: "start" });

  let products: { count: number; stale: boolean; fetchedAt: Date | null } | null = null;
  let packages: Awaited<ReturnType<typeof syncPackagesFromSuppliers>> | null = null;
  const errors: string[] = [];

  try {
    const catalogue = await fetchLarastockCatalogue();
    products = {
      count: catalogue.products.length,
      stale: catalogue.stale,
      fetchedAt: catalogue.fetchedAt,
    };
    if (catalogue.stale) errors.push("Digital products used the saved catalogue because the supplier could not be reached.");
  } catch (error) {
    errors.push(`Digital products: ${error instanceof Error ? error.message : "supplier refresh failed"}`);
  }

  try {
    packages = await syncPackagesFromSuppliers({ onlyActiveGames: true });
    if (!packages) errors.push("Game top-up sync did not return package statistics.");
    else if (packages.totalFailed > 0) errors.push(`${packages.totalFailed} game package sync operation(s) failed.`);
  } catch (error) {
    errors.push(`Game top-ups: ${error instanceof Error ? error.message : "supplier sync failed"}`);
  }

  const durationMs = Date.now() - started;
  const stats = { products, packages, errors };
  logCronEvent({
    tag: "CRON_CATALOGUE",
    event: errors.length ? "transient_error" : "summary",
    durationMs,
    stats,
    ...(errors.length ? { error: errors.join(" ") } : {}),
  });

  return NextResponse.json({
    success: errors.length === 0,
    job: "catalogue",
    timestamp: new Date().toISOString(),
    durationMs,
    ...stats,
  }, { status: errors.length ? 503 : 200 });
}

export const POST = GET;
