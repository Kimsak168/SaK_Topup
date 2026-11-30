import { spawn } from "node:child_process";
import { resolve } from "node:path";

const port = process.env.PORT || "3000";
const cronSecret = process.env.CRON_SECRET?.trim();
const orderCronEnabled = process.env.RAILWAY_ENABLE_ORDER_CRON === "true";
const cronIntervalMs = 60 * 1000;
const nextBin = resolve("node_modules", "next", "dist", "bin", "next");

if (orderCronEnabled && !cronSecret) {
  throw new Error("CRON_SECRET must be configured for the Railway backend.");
}

const server = spawn(
  process.execPath,
  [nextBin, "start", "--hostname", "0.0.0.0", "--port", port],
  { stdio: "inherit", env: process.env }
);

let pollTimer;
let pollInProgress = false;
let shuttingDown = false;

async function pollLarastockOrders() {
  if (!orderCronEnabled || shuttingDown || pollInProgress) return;
  pollInProgress = true;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/cron/larastock-orders`, {
      headers: { Authorization: `Bearer ${cronSecret}` },
      signal: AbortSignal.timeout(55_000),
    });
    if (!response.ok) {
      console.error(`[Railway order worker] Request failed with HTTP ${response.status}.`);
    }
  } catch (error) {
    console.error(
      "[Railway order worker] Request failed:",
      error instanceof Error ? error.name : "UnknownError"
    );
  } finally {
    pollInProgress = false;
    if (!shuttingDown) pollTimer = setTimeout(pollLarastockOrders, cronIntervalMs);
  }
}

server.once("error", (error) => {
  console.error("[Railway backend] Failed to start Next.js:", error.name);
  process.exit(1);
});

server.once("exit", (code, signal) => {
  shuttingDown = true;
  clearTimeout(pollTimer);
  process.exitCode = code ?? (signal ? 1 : 0);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    shuttingDown = true;
    clearTimeout(pollTimer);
    server.kill(signal);
  });
}

if (orderCronEnabled) pollTimer = setTimeout(pollLarastockOrders, 30_000);
