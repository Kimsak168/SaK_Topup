import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { loadTestModules } from "../lib/load-test-module.mjs";

test("ABA uses the selected key and keeps provider identity across switches", async () => {
  const env = { VNGZZ2_PRIMARY_API_KEY: "old", KHQRPAY_API_KEY: "sk_fixture" };
  const id = 847291036184;
  const requests = [];
  let payment = { id, status: "Pending", amount: "1.25" };
  const load = loadTestModules({}, { process: { env }, fetch: async (url, options) => {
    requests.push({ url, ...options });
    if (url.endsWith("/api/v1/aba/create")) return Response.json({ ok: true, id, qr: "fixture", amount: 1.25 });
    if (url.endsWith("/v1/check_transaction")) return Response.json({ success: true, data: { transaction_id: "old123", state: "PENDING" } });
    assert.equal(url, "https://khqrpay.site/api/v1/payment?id=" + id);
    return Response.json({ ok: true, payment });
  } });
  const api = load("src/lib/services/vngzzPayWayService");
  const order = { amount: 1.25, orderNumber: "fixture-123" };
  const qr = await api.generateVngZz2Qr(order);
  assert.equal(qr.transactionId, "khqrpay-" + id);
  assert.equal(requests[0].headers.Authorization, "Bearer sk_fixture");
  assert.equal(requests[0].body, '{"amount":1.25}');
  env.KHQRPAY_WEBHOOK_SECRET = "fixture";
  env.NEXT_PUBLIC_APP_URL = "https://store.example";
  await api.generateVngZz2Qr(order);
  assert.equal(JSON.parse(requests[1].body).webhook, "https://store.example/api/webhooks/khqrpay");
  assert.equal(JSON.parse(requests[1].body).webhook_secret, "fixture");
  assert.ok(requests[0].headers["Idempotency-Key"]);
  assert.equal(requests[0].headers["Idempotency-Key"], requests[1].headers["Idempotency-Key"]);
  await api.checkVngZz2Transaction("old123");
  assert.match(requests.at(-1).url, /v1\/check_transaction$/);
  env.ABA_PAYMENT_PROVIDER = "vngzz2";
  for (const status of ["Pending", "UnderPaid", "Expired", "Failed", "Paid"]) {
    payment.status = status;
    const result = await api.checkVngZz2Transaction(qr.transactionId);
    assert.equal(result.isPaid, status === "Paid");
    assert.equal(result.transactionId, qr.transactionId);
    assert.equal(result.amount, 1.25);
  }
  payment.id++;
  await assert.rejects(api.checkVngZz2Transaction(qr.transactionId), { code: "INVALID_RESPONSE" });
  await api.generateVngZz2Qr(order);
  assert.match(requests.at(-1).url, /aba\/create$/);
  delete env.KHQRPAY_API_KEY;
  assert.equal(api.isVngZz2Configured(), false);
  await assert.rejects(api.generateVngZz2Qr(order));
});

test("signed box updates reconcile by provider ID and retry until verified", async () => {
  const env = { KHQRPAY_WEBHOOK_SECRET: "test-only" };
  let result = null;
  let checks = 0;
  const { POST } = loadTestModules({
    "@/lib/mongodb": { connectDB: async () => {} },
    "@/models/Order": { Order: { findOne: async () => null } },
    "@/lib/services/paymentReconciliationService": {},
    "@/lib/services/telegramNotificationService": {},
    "@/lib/services/boxPaymentReconciler": { reconcileAnyBoxByRef: async ref => {
      assert.equal(ref.transactionId, "khqrpay-847291036184");
      checks++;
      return result;
    } },
  }, { process: { env } })("src/app/api/webhooks/khqrpay/route");
  const body = JSON.stringify({ event: "payment.update", id: 847291036184, status: "Paid" });
  const signature = "sha256=" + createHmac("sha256", env.KHQRPAY_WEBHOOK_SECRET).update(body).digest("hex");
  const send = (value = signature) => POST(new Request("https://store.example/api/webhooks/khqrpay", {
    method: "POST", headers: { "x-webhook-signature": value }, body,
  }));
  assert.equal((await send("wrong")).status, 401);
  assert.equal(checks, 0);
  assert.equal((await send()).status, 503);
  result = { isPaid: false, paymentStatus: "PENDING" };
  assert.equal((await send()).status, 503);
  result = { isPaid: true, paymentStatus: "PAID", orderNumber: "fixture" };
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  assert.equal(checks, 4);
});

test("KHQRPay webhooks require the configured secret and original body", () => {
  const env = { NODE_ENV: "production" };
  const api = loadTestModules({}, { process: { env } })("src/lib/services/khqrPayService");
  assert.equal(api.isKhqrPayConfigured(), false);
  const rawBody = '{"event":"payment.update"}';
  const signature = "sha256=" + createHmac("sha256", "fixture").update(rawBody).digest("hex");
  assert.equal(api.verifyKhqrPayWebhookSignature({ rawBody, signature }), false);
  env.KHQRPAY_WEBHOOK_SECRET = "fixture";
  assert.equal(api.verifyKhqrPayWebhookSignature({ rawBody, signature }), true);
  assert.equal(api.verifyKhqrPayWebhookSignature({ rawBody: rawBody + " ", signature }), false);
});
