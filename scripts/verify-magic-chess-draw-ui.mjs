// Local browser fixtures: API calls are intercepted, so no real payments or deliveries occur.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import { createServer } from "node:net";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadTestModules } from "./lib/load-test-module.mjs";

const output = resolve(".local-backups/magic-chess-check");
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(output, "chrome-"));
const freePort = async () => {
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
};
const [port, debugPort] = await Promise.all([freePort(), freePort()]);
const origin = `http://127.0.0.1:${port}`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const mongo = await MongoMemoryServer.create({ binary: { version: "8.2.6", downloadDir: resolve("node_modules/.cache/mongodb-memory-server") } });
const secret = "magic-chess-local-browser-fixture-secret";
let log = "", ws, chrome, app;
const failures = [], hydrationWarnings = [];
let paid = false, entry = null, draws = 0, savedSettings = null;
const load = loadTestModules();
const { MAGIC_CHESS_DEFAULT_ODDS } = load("src/lib/magicChessOdds");
const { MAGIC_CHESS_REWARD_DEFINITIONS } = load("src/lib/services/magicChessDrawService");
const rewards = MAGIC_CHESS_REWARD_DEFINITIONS.filter(item => MAGIC_CHESS_DEFAULT_ODDS[item.rewardId]).map(item => ({
  ...item, probability: MAGIC_CHESS_DEFAULT_ODDS[item.rewardId], available: true, isActive: true, inventoryRemaining: null,
}));
const adminRewards = MAGIC_CHESS_REWARD_DEFINITIONS.map(item => ({ ...item,
  probability: MAGIC_CHESS_DEFAULT_ODDS[item.rewardId] || 0,
  isActive: Boolean(MAGIC_CHESS_DEFAULT_ODDS[item.rewardId]),
  inventoryLimit: 0, awardedCount: 0, productAvailable: true, catalogName: item.rewardName,
}));
// Begin with a valid custom distribution so restoring defaults enables Save.
[adminRewards[0].probability, adminRewards[1].probability] = [adminRewards[1].probability, adminRewards[0].probability];
const history = () => entry ? [{ boxId: "RIEL-MC-FIXTURE:1", entryId: entry.id, reward: entry.rewardName, rewardKey: entry.rewardId, openedAt: new Date().toISOString(), deliveryStatus: "delivered" }] : [];
const purchase = () => ({
  success: true, price: 1.29, orderNumber: "RIEL-MC-FIXTURE", userId: "12345678", zoneId: "1234", playerName: "Fixture Player",
  totalBoxes: 1, openedBoxes: entry ? 1 : 0, remainingBoxes: entry ? 0 : 1,
  paymentStatus: paid ? "PAID" : "PENDING", isPaid: paid, rewards, entry, openingHistory: history(),
  payment: { orderNumber: "RIEL-MC-FIXTURE", transactionId: "MC-UI-FIXTURE", amount: 1.29, currency: "USD", packageName: "Magic Chess: Go Go Lucky Box", gameName: "Magic Chess: Go Go", paymentStatus: paid ? "PAID" : "PENDING", qrString: "SIMULATION-NOT-A-PAYABLE-QR", expireInSec: 600 },
});

try {
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: {
      ...process.env, NEXT_TELEMETRY_DISABLED: "1", MONGODB_URI: mongo.getUri(), MONGODB_DB_NAME: "magic_chess_ui",
      AUTH_SECRET: secret, ADMIN_SECRET: secret, NEXTAUTH_SECRET: secret, NEXTAUTH_URL: origin,
      WEBBUILDER_API_KEY: "", TELEGRAM_BOT_TOKEN: "", VNGZZ2_PRIMARY_API_KEY: "",
    },
  });
  app.stdout.on("data", data => { log += data;  }); app.stderr.on("data", data => { log += data; });
  chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: "ignore" });
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === "page"); } catch {}
    if (!target) await pause(100);
  }
  assert.ok(target, "Chrome starts");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(resolve => ws.addEventListener("open", resolve, { once: true }));
  let nextId = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 30000);
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.id) { const task = pending.get(message.id); pending.delete(message.id); if (message.error) task?.reject(new Error(JSON.stringify(message.error))); else task?.resolve(message.result); }
    if (message.method === "Runtime.exceptionThrown") failures.push(message.params.exceptionDetails);
    if (message.method === "Runtime.consoleAPICalled") {
      const text = message.params.args.map(arg => arg.value || arg.description || "").join(" ");
      if (/hydration|a tree hydrated|server rendered html didn't match/i.test(text)) hydrationWarnings.push(text);
    }
    if (message.method !== "Fetch.requestPaused") return;
    const { requestId, request } = message.params;
    const path = new URL(request.url).pathname;
    let input = {}; try { input = JSON.parse(request.postData || "{}"); } catch {}
    let body = { success: true }, status = 200;
    if (path === "/api/auth/session") body = {};
    else if (path === "/api/player/verify") { assert.equal(input.code, "magic_chess"); body = { success: true, playerName: "Fixture Player" }; }
    else if (path === "/api/games/webbuilder/mlbb/packages") body = { packages: [55, 86, 165, 172, 257, 275, 343, 344, 429, 430].map(amount => ({ name: amount + " Diamonds", isAvailable: true, customImage: "/images/mlbb-diamond.webp" })) };
    else if (path === "/api/mlbb-draw/checkout" && request.method === "GET") body = { success: true, isOpen: true, entriesRemaining: 100, rewards: [{ rewardId: "55-diamonds", rewardName: "55 Diamonds", available: true, probability: 100 }], price: 1.29 };
    else if (path === "/api/magic-chess-draw/checkout" && request.method === "GET") body = { success: true, isOpen: true, entriesRemaining: 100, rewards, price: 1.29, notice: null };
    else if (path === "/api/magic-chess-draw/checkout/draw") {
      if (!paid) { status = 402; body = { success: false }; }
      else {
        assert.match(input.requestId, /^[a-f0-9-]{36}$/i);
        draws++;
        entry ||= { id: "0123456789abcdef01234567", campaignId: "paid:RIEL-MC-FIXTURE:1", userId: "12345678", zoneId: "1234", playerName: "Fixture Player", rewardId: "mcgg-weekly-card-5", rewardName: "Weekly Card \u00d75", probability: MAGIC_CHESS_DEFAULT_ODDS["mcgg-weekly-card-5"], deliveryStatus: "delivered" };
        body = { success: true, entry, remainingBoxes: 0, openingHistory: history() };
      }
    } else if (path.startsWith("/api/magic-chess-draw/checkout")) body = purchase();
    else if (path === "/api/admin/magic-chess-draw") {
      if (request.method === "PATCH") savedSettings = input;
      body = request.method === "GET" ? { success: true, campaign: { campaignId: "fixture", paidBoxEnabled: true, maxEntries: 100, entriesIssued: 0 }, rewards: adminRewards, entries: [] } : { success: true };
    } else if (path === "/api/admin/auth/me") body = { success: true, authenticated: true, user: { username: "fixture", name: "Fixture Admin", role: "Admin" } };
    void send("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") }).catch(error => failures.push(String(error)));
  });
  const evaluate = async expression => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let i = 0; i < 200; i++) { if (await evaluate(`Boolean(${expression})`)) return; await pause(100); }
    throw new Error(`Timed out: ${expression}; ${await evaluate('document.body.innerText.slice(-800)')}`);
  };
  const assertNoCustomerOdds = async () => {
    assert.equal(await evaluate(`document.querySelector('[aria-label="Magic Chess winning odds"]')`), null);
    assert.equal(await evaluate('/winning chance|winning odds|odds not configured|loading odds|(?:10|90)%|50(?:\\.00)?%|33\\.34%|33\\.33%|ឱកាសឈ្នះ/i.test(document.body.innerText)'), false, "Customer view has no odds text");
  };
  const shot = async name => { const image = await send("Page.captureScreenshot", { format: "png" }); await writeFile(join(output, name), Buffer.from(image.data, "base64")); };
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await send("Fetch.enable", { patterns: [{ urlPattern: origin + "/api/*", requestStage: "Request" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  let ready = false;
  for (let i = 0; i < 200 && !ready; i++) { try { ready = (await fetch(origin + "/magic-chess-lucky-draw")).ok; } catch {} if (!ready) await pause(200); }
  assert.ok(ready, log.slice(-1000));
  await send("Page.navigate", { url: origin + "/magic-chess-lucky-draw" });
  await waitFor('document.querySelector("#magic-chess-user-id") && Object.keys(document.querySelector("#magic-chess-user-id")).some(key=>key.startsWith("__reactProps"))');
  await assertNoCustomerOdds();
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, "No mobile horizontal overflow");
  assert.equal(await evaluate('document.querySelectorAll("[data-package-rarity]").length'), 17);
  assert.equal(await evaluate('document.body?.innerText.includes("Each box contains 55 Diamonds or Weekly Card.")'), false);
  assert.equal(await evaluate('/battle (for )?discounts|lukas/i.test(document.body.innerText)'), false);
  await shot("mobile-draw.png");
  await evaluate(`for (const [id,value] of [["magic-chess-user-id","12345678"],["magic-chess-zone-id","1234"]]) { const input=document.getElementById(id); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value); input.dispatchEvent(new Event("input",{bubbles:true})); }`);
  await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Verify account").click()');
  await waitFor('document.body?.innerText.includes("Fixture Player")');
  await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Buy boxes").click()');
  await waitFor('document.querySelector("[aria-label^=ABA]")');
  assert.equal(draws, 0, "Unpaid purchase cannot reveal a prize");
  await send("Page.reload", { ignoreCache: true });
  await pause(600);
  await waitFor('document.body?.innerText.includes("Resume your existing payment for Fixture Player")');
  assert.equal(draws, 0, "Reload keeps an unpaid purchase locked");
  paid = true;
  await waitFor('!document.querySelector("[aria-label^=ABA]") && document.querySelector("[data-paid-reveal]")');
  await evaluate('(() => { const open = [...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Open box"); open.click(); open.click(); })()');
  await waitFor('document.querySelector("[data-draw-result]")');
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("Weekly Card \u00d75")'), true);
  assert.equal(draws, 1);
  await assertNoCustomerOdds();
  await shot("mobile-result.png");
  await evaluate('document.querySelector("[aria-label=\\"Close result\\"]").click()');
  await waitFor('!document.querySelector("[data-draw-result]")');
  for (const [path, inputId] of [
    ["/lucky-draw?category=magic-chess", "magic-chess-user-id"],
    ["/lucky-draw?category=mobile-legends", "mlbb-user-id"],
    ["/lucky-draw?category=free-fire", "free-fire-player-id"],
    ["/lucky-draw?category=vip", "free-fire-player-id"],
  ]) {
    console.log("Checking", path);
    await send("Page.navigate", { url: origin + path });
    await pause(700);
    if (inputId === "mlbb-user-id") {
      await waitFor('document.querySelectorAll("[data-catalogue] [data-package-rarity]").length === 10');
      assert.equal(await evaluate('document.querySelector("[data-guaranteed]").textContent'), "55 Diamonds");
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
      await shot("mlbb-packages.png");
    }
    await waitFor(`location.search === "${new URL(path, origin).search}" && document.getElementById(${JSON.stringify(inputId)})`);
    await assertNoCustomerOdds();
  }
  await send("Page.navigate", { url: origin + "/magic-chess-lucky-draw" });
  await waitFor('[...document.querySelectorAll("button")].some(button=>Object.keys(button).some(key=>key.startsWith("__reactProps")))');
  await evaluate('window.dispatchEvent(new CustomEvent("open-lucky-draw", { detail: { category: "magic-chess" } }))');
  await waitFor('document.querySelector("[data-lucky-draw-modal]")');
  await assertNoCustomerOdds();
  await shot("mobile-popup.png");
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ username: "fixture", role: "Admin", name: "Fixture Admin", iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+600 })).toString("base64url");
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  await send("Network.setCookie", { name: "saksuuu_admin_token", value: `${header}.${payload}.${signature}`, url: origin });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/admin/magic-chess-draw" });
  await waitFor('document.body?.innerText.includes("Active odds: 100.00% / 100%")');
  await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Default odds")).click()');
  await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Save changes").click()');
  for (let i = 0; i < 50 && !savedSettings; i++) await pause(100);
  assert.ok(savedSettings, "Admin settings save");
  assert.deepEqual(Object.fromEntries(savedSettings.rewards.filter(reward=>reward.isActive).map(reward=>[reward.rewardId,reward.probability])), { ...MAGIC_CHESS_DEFAULT_ODDS });
  assert.ok(!savedSettings.rewards.some(reward => ["mcgg-battle-discounts", "mcgg-lukas-bounty"].includes(reward.rewardId)));
  await shot("admin-odds.png");
  assert.equal(failures.length, 0, JSON.stringify(failures));
  assert.equal(hydrationWarnings.length, 0, hydrationWarnings.join("\n"));
  console.log("Magic Chess browser checks passed: mobile layout, account verification, unpaid lock, payment confirmation, prize receipt, and admin preset/save. Screenshots: .local-backups/magic-chess-check");
} finally {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id: 999999, method: "Browser.close" }));
  ws?.close();
  await pause(200);
  for (const child of [chrome, app]) if (child?.pid) child.kill();
  app?.stdout?.destroy(); app?.stderr?.destroy();
  await mongo.stop();
  if (resolve(profile).startsWith(output + sep)) await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
