/* eslint @typescript-eslint/no-require-imports: off */
// Local fixtures based on docs/providers/vngzz2.openapi.json and the existing
// WebBuilder adapter. No real QR, payment, membership, or provider account.
const http = require("node:http");
const payments = new Map();
const keys = new Map();
const deliveries = new Map();
const requests = [];
const deliveryRules = new Map();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://fixture.local");
  const path = url.pathname;
  let raw = "";
  for await (const chunk of req) raw += chunk;
  let body;
  try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
  const reply = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  requests.push({ path, body });
  if (path === "/test/reset") { payments.clear(); keys.clear(); deliveries.clear(); deliveryRules.clear(); requests.length = 0; return reply(200, {}); }
  if (path === "/test/state") return reply(200, { payments: [...payments.values()], deliveries: [...deliveries.values()], requests });
  if (path === "/test/payment") {
    const payment = payments.get(body.transactionId);
    if (!payment) return reply(404, {});
    Object.assign(payment, body);
    return reply(200, { success: true });
  }
  if (path === "/test/delivery") {
    if (!body.reference || !["succeeded", "processing", "failed", "manual_review"].includes(body.status)) return reply(400, {});
    deliveryRules.set(body.reference, { status: body.status, html: body.html === true });
    if (deliveries.has(body.reference)) deliveries.get(body.reference).status = body.status;
    return reply(200, { success: true });
  }
  if (path === "/api/v1/aba/create" && req.headers.authorization === "Bearer sk_checkout_fixture") {
    const key = req.headers["idempotency-key"];
    if (!keys.has(key)) {
      const id = 847291036184 + payments.size;
      keys.set(key, id);
      payments.set("khqrpay-" + id, { id, transactionId: "khqrpay-" + id, amount: body.amount, state: "PENDING", currency: "USD" });
    }
    const id = keys.get(key);
    return reply(200, { ok: true, id, amount: body.amount, qr: "SIMULATION-NOT-A-PAYABLE-QR" });
  }
  if (path === "/api/v1/payment") {
    const payment = payments.get("khqrpay-" + url.searchParams.get("id"));
    if (!payment) return reply(404, { ok: false });
    if (payment.unavailable) return reply(503, { ok: false });
    if (payment.html) { res.writeHead(502); return res.end("<html>Provider unavailable</html>"); }
    return reply(200, { ok: true, payment: { ...payment, id: payment.mismatch ? 1 : payment.id, status: payment.state } });
  }
  if (path === "/api/v1/aba/create") return reply(503, { ok: false, error: "Simulated uncertain QR creation" });
  if (path === "/v1/generate_qr") {
    const key = req.headers["idempotency-key"] || body.idempotency_key;
    if (!keys.has(key)) {
      const id = `PAYBOX-${payments.size + 1}`;
      keys.set(key, id);
      payments.set(id, { transactionId: id, state: "PENDING", amount: Number(body.amount), currency: body.currency });
    }
    const id = keys.get(key);
    return reply(201, { success: true, data: { transaction_id: id, state: "PENDING", amount: String(payments.get(id).amount), currency: "USD", qr_string: "SIMULATION-NOT-A-PAYABLE-QR", expire_in_sec: 180 } });
  }
  if (path === "/v1/check_transaction") {
    const payment = payments.get(body.transaction_id);
    if (!payment) return reply(404, { success: false });
    if (payment.unavailable) return reply(503, { success: false, message: "Fixture outage" });
    if (payment.html) { res.writeHead(502, { "Content-Type": "text/html" }); return res.end("<html>Provider unavailable</html>"); }
    return reply(200, { success: true, data: { transaction_id: payment.mismatch ? "wrong-transaction" : payment.transactionId, state: payment.state, is_paid: payment.state === "PAID", amount: payment.amount, currency: payment.currency } });
  }
  if (path === "/players/check") return reply(200, { success: true, data: { found: body.player_id !== "00000000", username: "Fixture Player", valid: body.player_id !== "00000000" } });
  if (path === "/v1/game/check_id") return reply(200, { success: true, data: { valid: url.searchParams.get("userid") !== "00000000", username: "Fixture MLBB Player" } });
  if (path === "/v1/game/create_order") {
    const rule = deliveryRules.get(body.reference);
    if (!deliveries.has(body.reference)) deliveries.set(body.reference, { id: `MLBB-ORDER-${deliveries.size + 1}`, reference: body.reference, product_code: body.product_code, game_user_id: body.game_user_id, game_zone_id: body.game_zone_id, status: rule?.status || "succeeded" });
    if (rule?.html) { res.writeHead(502, { "Content-Type": "text/html" }); return res.end("<html>Simulated response lost after order acceptance</html>"); }
    return reply(200, { success: true, data: deliveries.get(body.reference) });
  }
  if (path === "/v1/game/check_order") {
    const order = deliveries.get(url.searchParams.get("reference"));
    return reply(order ? 200 : 404, { success: Boolean(order), data: order });
  }
  if (path === "/orders") {
    const rule = deliveryRules.get(body.reference);
    if (!deliveries.has(body.reference)) deliveries.set(body.reference, { id: `ORDER-${deliveries.size + 1}`, reference: body.reference, product_id: body.product_id, player_id: body.player_id, status: rule?.status || "succeeded" });
    if (rule?.html) { res.writeHead(502, { "Content-Type": "text/html" }); return res.end("<html>Simulated response lost after order acceptance</html>"); }
    return reply(200, { success: true, data: deliveries.get(body.reference) });
  }
  if (path.startsWith("/orders/")) {
    const order = [...deliveries.values()].find((item) => item.id === path.split("/").at(-1));
    return reply(order ? 200 : 404, { success: Boolean(order), data: order });
  }
  return reply(501, { success: false, error: "Outside this simulation's contract" });
});
if (require.main === module) server.listen(Number(process.env.PORT || 4500), "127.0.0.1");
module.exports = server;
