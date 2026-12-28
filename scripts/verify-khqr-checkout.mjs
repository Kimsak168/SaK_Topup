// Run with node scripts/verify-khqr-checkout.mjs. No store credentials or external providers.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { promisify } from "node:util";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import provider from "../postman/mocks/box-payment-provider/default.js";
import { loadTestModules } from "./lib/load-test-module.mjs";

async function listen(server) {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${server.address().port}`;
}

const mongo = await MongoMemoryServer.create({
  binary: { downloadDir: resolve("node_modules/.cache/mongodb-memory-server") },
});
const app = createServer();
try {
  const providerUrl = await listen(provider);
  await mongoose.connect(mongo.getUri(), { dbName: "khqr_checkout_test" });
  const afterResponse = [];
  const alerts = [];
  const attempts = [];
  let failure;
  let expectedErrors = 0;
  const noop = async () => {};
  const load = loadTestModules({
    "next/server": { NextResponse: Response, after: callback => afterResponse.push(callback) },
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "@/lib/services/serverPaymentWatcher": { watchOrderPaymentUntilSettled: noop },
    "@/lib/services/cronPaymentWorker": { reconcilePendingPaymentsBatch: noop },
    "@/lib/services/cronSupplierWorker": { reconcileSupplierOrdersBatch: noop },
    "@/lib/services/telegramNotificationService": {
      dispatchOrderNotifications: noop, dispatchPendingTelegramNotifications: noop,
      sendTelegramSystemErrorAlert: async alert => alerts.push(alert),
    },
    "@/lib/services/telegramOutboxService": { dispatchOrderNotifications: noop },
  }, {
    console: {
      ...console,
      error(message, error, ...rest) {
        if (message === "[KHQRPay ABA] Error generating payment:" && (
          (failure === "timeout" && error?.code === "TIMEOUT" && error.status === 504) ||
          (failure === "reject" && error?.code === "PAYMENT_CREATION_FAILED" && error.status === 400)
        )) {
          expectedErrors++;
          return;
        }
        console.error(message, error, ...rest);
      },
    },
    fetch: async (url, options) => {
      if (String(url).endsWith("/api/v1/aba/create")) {
        attempts.push([options.headers["Idempotency-Key"], options.body]);
        if (failure === "reject") return Response.json({ success: false }, { status: 400 });
        if (failure === "timeout" || attempts.length === 1) throw new DOMException("Timed out", "TimeoutError");
      }
      return fetch(url, options);
    },
    process: { env: {
    NODE_ENV: "test",
    KHQRPAY_API_KEY: "sk_checkout_fixture", KHQRPAY_BASE_URL: providerUrl,
    WEBBUILDER_API_KEY: "fixture-key", WEBBUILDER_BASE_URL: providerUrl,
  } } });
  const { Game } = load("src/models/Game");
  const { GamePackage } = load("src/models/GamePackage");
  const { Order } = load("src/models/Order");
  const { Payment } = load("src/models/Payment");
  await Game.create({ slug: "fixture", name: "Game", supplierGameCode: "fixture", image: "/fixture.png" });
  await GamePackage.create({
    gameSlug: "fixture", gameCode: "fixture", supplier: "webbuilder", supplierProductCode: "fixture",
    name: "Fixture", sellingPrice: 1.25, isActive: true, supplierAvailable: true,
  });
  const routes = new Map(["create", "check"].map(action => [
    `/api/payment/khqrpay/${action}`, load(`src/app/api/payment/khqrpay/${action}/route`).POST,
  ]));
  routes.set("/api/webhooks/khqrpay", load("src/app/api/webhooks/khqrpay/route").POST);
  app.on("request", async (req, res) => {
    try {
      let body = "";
      for await (const chunk of req) body += chunk;
      const response = await routes.get(req.url)(new Request(`http://localhost${req.url}`, { method: "POST", headers: req.headers, body }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch (error) {
      console.error(error);
      res.writeHead(500).end("{}");
    }
  });
  const baseUrl = await listen(app);
  const { stdout } = await promisify(execFile)("postman", [
    "collection", "run", "postman/collections/Game KHQR checkout", "--no-report-events",
    "--env-var", `baseUrl=${baseUrl}`, "--env-var", `providerUrl=${providerUrl}`,
  ], { windowsHide: true, timeout: 45_000 }).catch(error => {
    process.stdout.write(error.stdout || "");
    throw error;
  });
  process.stdout.write(stdout);
  assert.ok(attempts[0][0]);
  assert.deepEqual(attempts[1], attempts[0]);
  assert.equal(alerts.length, 0);
  // Hold Next's after callbacks until payment and both database writes are visible.
  const order = await Order.findOne().lean();
  assert.equal(order.paymentStatus, "PAID");
  assert.equal(order.fulfillmentStatus, "NOT_STARTED");
  assert.equal((await Payment.findOne({ orderNumber: order.orderNumber })).status, "PAID");
  for (const callback of afterResponse) await callback();
  assert.equal((await Order.findById(order._id)).fulfillmentStatus, "completed");
  const state = await (await fetch(`${providerUrl}/test/state`)).json();
  assert.equal(state.requests.filter(request => request.path === "/orders").length, 1);
  for (failure of ["timeout", "reject"]) {
    expectedErrors = 0;
    attempts.length = 0;
    alerts.length = 0;
    const result = await fetch(baseUrl + "/api/payment/khqrpay/create", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameSlug: "fixture", supplier: "webbuilder", supplierProductCode: "fixture", playerId: "12345678", expectedPrice: 1.25 }),
    });
    assert.equal(result.status, 500);
    assert.equal(attempts.length, failure === "timeout" ? 2 : 1);
    assert.equal(alerts.length, 1);
    assert.equal(expectedErrors, 1, "Expected one simulated provider error");
    console.log(failure === "timeout"
      ? "PASS Simulated KHQRPay timeout (504) retried once and raised one test alert."
      : "PASS Simulated KHQRPay rejection (400) raised one test alert without retrying.");
  }
} finally {
  app.close();
  provider.close();
  await mongoose.disconnect();
  await mongo.stop();
}
