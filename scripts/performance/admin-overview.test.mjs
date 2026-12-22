import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadTestModules } from "../lib/load-test-module.mjs";

test("admin totals include all box history while search and paging restrict only displayed rows", async t => {
  const server = await MongoMemoryServer.create({
    binary: { downloadDir: resolve("node_modules/.cache/mongodb-memory-server") },
  });
  t.after(async () => {
    await mongoose.disconnect();
    await server.stop();
  });
  await mongoose.connect(server.getUri(), { dbName: "admin_analytics_test", autoIndex: false });
  const load = loadTestModules({
    "next/server": { NextResponse: Response },
    "@/lib/mongodb": { connectDB: async () => mongoose },
    "@/lib/auth": { requireAdminAuth: async () => ({ authorized: true }) },
    "@/lib/services/telegramOutboxService": {},
  });
  const { FreeFireBoxCheckout } = load("src/models/FreeFireBoxCheckout");
  const { FreeFireDrawEntry } = load("src/models/FreeFireDrawEntry");
  const { GamePackage } = load("src/models/GamePackage");
  const { Order } = load("src/models/Order");
  const now = new Date();
  const old = new Date(now.getTime() - 45 * 86400000);
  const entries = Array.from({ length: 40 }, () => ({
    _id: new mongoose.Types.ObjectId(), deliveryStatus: "delivered",
  }));
  await FreeFireDrawEntry.collection.insertMany(entries);
  await GamePackage.collection.insertOne({ supplier: "webbuilder", supplierProductCode: "pass-1", buyingPrice: 0.75 });
  await FreeFireBoxCheckout.collection.insertMany(entries.map((entry, i) => ({
    entryId: String(entry._id), orderNumber: "BOX-" + i, playerId: "john[" + i + "]",
    createdAt: i < 30 ? old : now, paidAt: i < 30 ? old : now,
    amount: 1, paymentStatus: "PAID", reward: { supplierProductCode: "pass_1", label: "Pass" },
  })));
  await Order.collection.insertOne({
    orderNumber: "STANDARD", createdAt: old, paymentStatus: "PAID",
    fulfillmentStatus: "completed", amount: 3, profit: 1,
  });
  const overview = load("src/app/api/admin/overview/route");
  const orders = load("src/app/api/admin/orders/route");
  const read = async (route, query) => {
    const url = "http://localhost/?" + query;
    const res = await route.GET({ url, nextUrl: new URL(url) });
    assert.equal(res.status, 200);
    return res.json();
  };
  const dashboard = await read(overview, "days=14");
  assert.equal(dashboard.stats.totalOrders, 41);
  assert.equal(dashboard.stats.totalRevenue, 43);
  assert.equal(dashboard.stats.totalProfit, 11);
  assert.equal(dashboard.stats.profitToday, 2.5);
  assert.equal(dashboard.recentOrders.length, 8);
  assert.equal(dashboard.salesChart.reduce((n, day) => n + day.orders, 0), 10);
  const page = await read(orders, "page=2&limit=25");
  assert.equal(page.orders.length, 16);
  assert.equal(page.pagination.total, 41);
  assert.equal(page.kpi.luckyDrawCountToday, 10);
  const filtered = await read(orders, "search=john%5B32%5D&status=completed&supplier=webbuilder");
  assert.equal(filtered.pagination.total, 1);
  assert.equal(filtered.orders[0].orderNumber, "BOX-32");
  assert.deepEqual(filtered.kpi, page.kpi);
  const pending = await read(orders, "status=pending");
  assert.equal(pending.pagination.total, 0);
  assert.deepEqual(pending.kpi, page.kpi);
});
