// Browser-only contract fixture. All API requests are intercepted; no provider
// payments or orders are created. Server behavior is checked separately by
// scripts/performance/free-fire-box.test.mjs.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createServer } from "node:net";

const origin = process.argv[2] || "http://127.0.0.1:3132";
assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const output = ".local-backups/free-fire-box";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const temporaryRoot = resolve(output, "temporary");
await mkdir(temporaryRoot, { recursive: true });
let log = "";
let dbPath, mongo, app;
if (!process.argv[2]) {
  dbPath = await mkdtemp(join(temporaryRoot, "mongo-"));
  mongo = await MongoMemoryServer.create({ binary: { downloadDir: resolve("node_modules/.cache/mongodb-memory-server") }, instance: { dbPath } });
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3132"], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, MONGODB_URI: mongo.getUri(), MONGODB_DB_NAME: "free_fire_box_ui",
      VNGZZ2_PRIMARY_API_KEY: "fixture-only", VNGZZ2_PAYMENT_API_KEY: "fixture-only", WEBBUILDER_API_KEY: "fixture-only",
      VNGZZ2_PAYMENT_BASE_URL: "http://127.0.0.1:1", WEBBUILDER_BASE_URL: "http://127.0.0.1:1", KHQRPAY_BASE_URL: "http://127.0.0.1:1",
      VNGZZ2_GAME_API_KEY: "fixture-only", VNGZZ2_GAME_BASE_URL: "http://127.0.0.1:1",
    },
  });
  app.stdout.on("data", (data) => { log += data; }); app.stderr.on("data", (data) => { log += data; });
}
const profile = await mkdtemp(join(temporaryRoot, "chrome-"));
const debugSocket = createServer();
await new Promise((resolve) => debugSocket.listen(0, "127.0.0.1", resolve));
const debugPort = debugSocket.address().port;
await new Promise((resolve) => debugSocket.close(resolve));
const chrome = spawn(process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: "ignore" });
const rewards = ["weekly-lite", "weekly", "monthly", "3-in-1"].map((key, index) => ({ key, label: ["Weekly Lite", "Weekly", "Monthly", "3 in 1"][index], image: `/images/packages/freefire-${index < 2 ? "weekly" : "monthly"}-transparent.webp`, probability: 25, available: true, inventoryRemaining: null }));
const vipRewards = rewards.map(reward => reward.key === "weekly-lite" ? { ...reward, key: "diamonds-11500", label: "11,500 Diamonds", image: "/images/mlbb-diamond.webp" } : reward);
const purchaseTypes = new Map();
let paid = false, savedEntry = null, ws;
let vipPaid = false, vipEntry = null;
let mlbbPaid = false, mlbbEntry = null;
const mlbbRewards = ["weekly-diamond-pass", "55-diamonds", "343-diamonds", "2987-diamonds"].map((rewardId, index) => ({ rewardId, rewardName: ["Weekly Diamond Pass", "55 Diamonds", "343 Diamonds", "2,987 Diamonds"][index], productImage: index === 0 ? "/images/lucky-draw/mlbb-diamond-pass.webp" : "/images/mlbb-diamond.webp", probability: [0.34, 99, 0.33, 0.33][index], available: true, isActive: true, inventoryRemaining: null }));
let failCampaignOnce = true;
let freeDrawOpen = false;
let freeEntry = null;
const errors = [];
const hydrationWarnings = [];
try {
  let target;
  for (let i = 0; i < 100; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((entry) => entry.type === "page"); } catch {}
    if (target) break;
    await delay(100);
  }
  assert.ok(target, "Chrome starts");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (process.env.BOX_UI_DEBUG) console.log('CDP send', method);
    const command = ++id;
    const timer = setTimeout(() => { pending.delete(command); reject(new Error(`CDP timeout: ${method}`)); }, 30000);
    pending.set(command, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject });
    ws.send(JSON.stringify({ id: command, method, params }));
  });
  const payload = (boxType = "standard") => {
    const isVip = boxType === "vip", isPaid = isVip ? vipPaid : paid;
    const price = isVip ? 1.99 : 0.68, orderNumber = isVip ? "VIPBOX-UI-FIXTURE" : "FFBOX-UI-FIXTURE";
    return { success: true, boxType, price, orderNumber, playerId: "12345678", playerName: "Fixture Player", paymentStatus: isPaid ? "PAID" : "PENDING", isPaid, notice: null, rewards: isVip ? vipRewards : rewards, entry: isVip ? vipEntry : savedEntry, payment: { orderNumber, transactionId: isVip ? "VIP-PAYBOX-UI" : "PAYBOX-UI", amount: price, currency: "USD", packageName: isVip ? "Free Fire VIP Lucky Box" : "Free Fire Lucky Box", gameName: "Free Fire", paymentStatus: isPaid ? "PAID" : "PENDING", qrString: "SIMULATION-NOT-A-PAYABLE-QR", expireInSec: 180 } };
  };
  const mlbbPayload = () => ({ success: true, price: 1.29, orderNumber: "MLBBBOX-UI-FIXTURE", userId: "12345678", zoneId: "1234", playerName: "Fixture Player", paymentStatus: mlbbPaid ? "PAID" : "PENDING", isPaid: mlbbPaid, notice: null, rewards: mlbbRewards, entry: mlbbEntry, payment: { orderNumber: "MLBBBOX-UI-FIXTURE", transactionId: "MLBB-PAYBOX-UI", amount: 1.29, currency: "USD", packageName: "Mobile Legends Lucky Box", gameName: "Mobile Legends", paymentStatus: mlbbPaid ? "PAID" : "PENDING", qrString: "SIMULATION-NOT-A-PAYABLE-QR", expireInSec: 180 } });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (process.env.BOX_UI_DEBUG && message.id) console.log('CDP response', message.id);
    if (message.id) { const task = pending.get(message.id); pending.delete(message.id); if (message.error) task?.reject(new Error(JSON.stringify(message.error))); else task?.resolve(message.result); }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails);
    if (message.method === "Runtime.consoleAPICalled") {
      const text = message.params.args.map((arg) => arg.value || arg.description || "").join(" ");
      if (/hydration|a tree hydrated|server rendered html didn't match/i.test(text)) hydrationWarnings.push(text);
    }
    if (message.method === "Fetch.requestPaused") {
      const { request, requestId } = message.params;
      const url = new URL(request.url), path = url.pathname;
      let input = {};
      try { input = JSON.parse(request.postData || "{}"); } catch {}
      if (path === "/api/free-fire-draw/checkout" && request.method === "POST") purchaseTypes.set(input.checkoutToken, input.boxType || "standard");
      const boxType = url.searchParams.get("boxType") || input.boxType || purchaseTypes.get(input.checkoutToken) || "standard";
      let body = { success: false }, status = 200;
      if (path === "/api/free-fire-draw") {
        if (request.method === "GET") {
          if (failCampaignOnce) { failCampaignOnce = false; status = 503; body = { success: false }; }
          else body = { success: true, isOpen: freeDrawOpen, entriesRemaining: 100, rewards, notice: freeDrawOpen ? null : "The free draw is not open yet." };
        } else if (request.method === "POST") {
          freeEntry ||= { id: "free-ui-entry-0123456789abcdef", campaignId: "free:fixture", playerId: "12345678", playerName: "Fixture Player", rewardKey: "weekly", rewardLabel: "Weekly", probability: 25, deliveryStatus: "processing" };
          body = { success: true, entry: freeEntry };
        } else body = { success: true, entry: { ...(freeEntry || savedEntry), deliveryStatus: "delivered" } };
      }
      else if (path === "/api/mlbb-draw") body = { success: true, isOpen: false, campaignStatus: "Disabled", entriesRemaining: 100, rewards: [], notice: "The free draw is not open yet." };
      else if (path === "/api/free-fire-draw/checkout" && request.method === "GET") body = { success: true, boxType, isOpen: true, entriesRemaining: 100, rewards: boxType === "vip" ? vipRewards : rewards, notice: null, price: boxType === "vip" ? 1.99 : 0.68, currency: "USD" };
      else if (path.endsWith("/verify")) body = { success: true, playerName: "Fixture Player" };
      else if (path === "/api/mlbb-draw/checkout" && request.method === "GET") body = { success: true, isOpen: true, entriesRemaining: 100, rewards: mlbbRewards, notice: null, price: 1.29, currency: "USD" };
      else if (path === "/api/mlbb-draw/checkout" || path === "/api/mlbb-draw/checkout/check") body = mlbbPayload();
      else if (path === "/api/mlbb-draw/checkout/draw") {
        if (!mlbbPaid) { status = 402; body = { success: false }; }
        else { mlbbEntry ||= { id: "1234567890abcdef01234567", campaignId: "paid:mlbb-fixture", userId: "12345678", zoneId: "1234", playerName: "Fixture Player", rewardId: "55-diamonds", rewardName: "55 Diamonds", probability: 99, deliveryStatus: "delivered" }; body = { success: true, entry: mlbbEntry }; }
      }
      else if (path.endsWith("/checkout") || path.endsWith("/checkout/check")) body = payload(boxType);
      else if (path.endsWith("/checkout/draw")) {
        if (!(boxType === "vip" ? vipPaid : paid)) { status = 402; body = { success: false }; }
        else if (boxType === "vip") {
          vipEntry ||= { id: "abcdef012345678901234567", campaignId: "paid:vip-fixture", playerId: "12345678", playerName: "Fixture Player", rewardKey: "diamonds-11500", rewardLabel: "11,500 Diamonds", probability: 25, deliveryStatus: "delivered" };
          body = { success: true, entry: vipEntry };
        }
        else { savedEntry ||= { id: "0123456789abcdef01234567", campaignId: "paid:fixture", playerId: "12345678", playerName: "Fixture Player", rewardKey: "weekly-lite", rewardLabel: "Weekly Lite", probability: 25, deliveryStatus: "delivered" }; body = { success: true, entry: savedEntry }; }
      }
      void send("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") }).catch((error) => errors.push(String(error)));
    }
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression) => {
    for (let i = 0; i < 300; i++) { if (await evaluate(`Boolean(${expression})`)) return; await delay(100); }
    const page = await evaluate('({url:location.href,title:document.title,text:document.body.innerText.slice(0,500)})');
    throw new Error(`Timed out: ${expression}; page: ${JSON.stringify(page)}`);
  };
  const shot = async (name) => { const result = await send("Page.captureScreenshot", { format: "png" }); await writeFile(join(output, name), Buffer.from(result.data, "base64")); };
  await mkdir(output, { recursive: true });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__extensionMarkersInjected = 0;
    const mark = (node) => {
      if (node.nodeType !== 1) return;
      const elements = [...node.querySelectorAll('div')];
      if (node.tagName === 'DIV') elements.push(node);
      for (const element of elements) {
        element.setAttribute('bis_skin_checked', '1');
        window.__extensionMarkersInjected++;
      }
    };
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) mark(node);
    });
    observer.observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => observer.disconnect(), { once: true });
  ` });
  await send("Page.bringToFront");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Fetch.enable", { patterns: [{ urlPattern: origin + "/api/*", requestStage: "Request" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, mobile: false, deviceScaleFactor: 1 });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  let ready = false;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/free-fire-lucky-draw")).ok) { ready = true; break; } } catch {} await delay(200); }
  assert.ok(ready, log.slice(-1500));
  await send("Page.navigate", { url: origin + "/free-fire-lucky-draw" });
  await waitFor('document.querySelector("#free-fire-player-id") && Object.keys(document.querySelector("#free-fire-player-id")).some(k=>k.startsWith("__reactProps"))');
  await waitFor('[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="Try again")');
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Try again").click()');
  await waitFor('document.body.innerText.includes("The free draw is not open yet.")');
  await send("Page.navigate", { url: origin + "/lucky-draw?category=free-fire" });
  for (const category of ["free-fire", "mobile-legends", "vip"]) {
    await waitFor('document.querySelector("main input") && Object.keys(document.querySelector("main input")).some(k=>k.startsWith("__reactProps"))');
    await evaluate(`document.querySelector('nav[aria-label="Lucky draw categories"] a[href="/lucky-draw?category=${category}"]').click()`);
    await waitFor(`document.querySelector('nav[aria-label="Lucky draw categories"] a[aria-current="page"]')?.getAttribute('href') === '/lucky-draw?category=${category}'`);
    await waitFor('document.querySelector("main input") && Object.keys(document.querySelector("main input")).some(k=>k.startsWith("__reactProps"))');
    assert.equal(await evaluate('document.querySelector("main input").value'), "", `${category} starts without another category's account state`);
    {
      assert.equal(await evaluate('document.querySelectorAll("details").length'), 5);
      await evaluate('document.querySelector("details summary").click()');
      assert.equal(await evaluate('document.querySelector("details").open'), true);
      assert.ok(await evaluate(`Boolean(document.querySelector('ol[aria-label="Your draw progress"]'))`));
    }
    for (const width of [1280, 390, 320]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: width < 600, deviceScaleFactor: 1 });
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `${category} fits ${width}px`);
      await shot(`draw-page-${category}-${width}.png`);
    }
  }
  freeDrawOpen = true;
  await send("Page.navigate", { url: origin + "/free-fire-lucky-draw" });
  await waitFor('document.querySelector("#free-fire-player-id") && Object.keys(document.querySelector("#free-fire-player-id")).some(k=>k.startsWith("__reactProps"))');
  await evaluate('document.querySelector("#free-fire-player-id").focus()');
  await send("Input.insertText", { text: "12345678" });
  await evaluate('[...document.querySelectorAll("main button")].find(b=>b.textContent.trim()==="Verify account").click()');
  await waitFor('document.body.innerText.includes("Verified: Fixture Player")');
  await waitFor('[...document.querySelectorAll("main button")].some(b=>b.textContent.trim()==="Draw Now"&&!b.disabled)');
  await evaluate(`window.__drawStorageSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function(key, value) { if (key === "riel-free-fire-draw-entry") throw new DOMException("Storage disabled", "SecurityError"); return window.__drawStorageSetItem.call(this, key, value); }`);
  await evaluate('[...document.querySelectorAll("main button")].find(b=>b.textContent.trim()==="Draw Now").click()');
  await waitFor('document.querySelector("[data-draw-result]")');
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("free-ui-entry-0123456789abcdef")'), true, "Full receipt survives blocked browser storage");
  await evaluate('[...document.querySelectorAll("[data-draw-result] button")].find(b=>b.textContent.trim()==="Check delivery").click()');
  await waitFor('document.querySelector("[data-draw-result] [data-status=delivered]")');
  await evaluate('Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.__copiedDrawReference = text; } } })');
  await evaluate('[...document.querySelectorAll("[data-draw-result] button")].find(b=>b.textContent.trim()==="Copy reference").click()');
  await waitFor('window.__copiedDrawReference === "free-ui-entry-0123456789abcdef"');
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await waitFor('!document.querySelector("[data-draw-result]")');
  freeDrawOpen = false;
  await evaluate('Storage.prototype.setItem = window.__drawStorageSetItem');
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, mobile: false, deviceScaleFactor: 1 });
  await evaluate('window.dispatchEvent(new CustomEvent("open-lucky-draw",{detail:{category:"free-fire"}}))');
  await waitFor('document.querySelector("#free-fire-modal-player-id") && !document.querySelector("#free-fire-modal-player-id").disabled');
  await evaluate('document.querySelector("#free-fire-modal-player-id").focus()');
  await send("Input.insertText", { text: "12345678" });
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="Verify").click()');
  await waitFor('[...document.querySelectorAll("[role=dialog] button")].some(b=>b.textContent.trim()==="បើកប្រអប់"&&!b.disabled)');
  assert.equal(await evaluate('document.querySelector("[role=dialog]").textContent.includes("Open preview")'), false);
  await waitFor('[...document.querySelectorAll("[role=dialog] img")].filter(img=>img.getBoundingClientRect().height>0).every(img=>img.complete&&img.naturalWidth>0)');
  const dialogStyle = () => evaluate('(() => {const d=document.querySelector("[role=dialog]");return {background:getComputedStyle(d).backgroundColor,heading:getComputedStyle(d.querySelector("h1")).color,width:Math.round(d.getBoundingClientRect().width)};})()');
  assert.equal(await evaluate('document.querySelector("[data-gift-stage]") !== null'), true, "Gift artwork appears before payment");
  const freeFireStyle = await dialogStyle();
  await shot("checkout-desktop.png");
  for (const [width, height] of [[647, 854], [390, 667], [320, 480], [844, 390]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 600, deviceScaleFactor: 1 });
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await waitFor('(() => {const r=document.querySelector("[role=dialog]").getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1;})()');
    const fit = await evaluate('(() => { const dialog = document.querySelector("[role=dialog]"), rect = dialog.getBoundingClientRect(); const buttons = [...dialog.querySelectorAll("button")].filter(b=>b.getBoundingClientRect().width>0); return { inside: rect.left>=-1&&rect.right<=innerWidth+1&&rect.top>=-1&&rect.bottom<=innerHeight+1, bounds: {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,viewportWidth:innerWidth,viewportHeight:innerHeight}, overflow: dialog.scrollWidth>dialog.clientWidth, buttons: buttons.every(b=>{const r=b.getBoundingClientRect();return r.left>=rect.left&&r.right<=rect.right;}) }; })()');
    if (!fit.inside) await shot("failed-layout.png");
    assert.equal(fit.inside, true, `Popup fits ${width}x${height}: ${JSON.stringify(fit.bounds)}`);
    assert.equal(fit.overflow, false, `No horizontal scrolling at ${width}x${height}`);
    assert.equal(fit.buttons, true, `Buttons fit ${width}x${height}`);
    await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").scrollIntoView({block:"nearest"})');
    assert.equal(await evaluate('(() => {const r=[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;})()'), true);
    await shot(`checkout-${width}x${height}.png`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, mobile: false, deviceScaleFactor: 1 });
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").click()');
  await waitFor('document.querySelector("[data-box-payment]")');
  const downloadButton = '[...document.querySelectorAll("[data-box-payment] button")].find(b=>b.textContent.includes("Download QR")&&!b.disabled)';
  await waitFor(downloadButton);
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: profile });
  await evaluate(`Object.defineProperty(navigator,"maxTouchPoints",{configurable:true,value:0}) && true`);
  await evaluate(`${downloadButton}.click()`);
  let png;
  for (let attempt = 0; attempt < 50 && !png; attempt++) {
    await delay(100);
    png = await readFile(join(profile, "KHQR-PAYBOX-UI.png")).catch(() => null);
  }
  assert.ok(png, "Browser saved the checkout QR file");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), 768);
  await evaluate(`Object.defineProperty(navigator,"maxTouchPoints",{configurable:true,value:5});
    navigator.canShare = ({files}) => files[0].type === "image/png";
    navigator.share = async ({files}) => { window.sharedQr = files[0]; };`);
  await evaluate(`${downloadButton}.click()`);
  assert.equal(await evaluate("window.sharedQr?.name"), "KHQR-PAYBOX-UI.png");
  assert.equal(await evaluate("window.sharedQr?.size"), png.length);
  await evaluate("delete navigator.maxTouchPoints; delete navigator.canShare; delete navigator.share; delete window.sharedQr");
  console.log("Desktop PNG download and simulated mobile file sharing passed.");
  assert.equal(await evaluate('document.querySelector("[role=dialog]").innerText.includes("Payment confirmed")'), false);
  paid = true;
  await waitFor('!document.querySelector("[data-box-payment]") && document.querySelector("[data-paid-reveal]") && !document.querySelector("[data-gift-stage]")');
  assert.equal(await evaluate('document.querySelector("[data-paid-reveal]").querySelectorAll("[aria-label][data-highlighted], [aria-label]").length >= 4'), true, "Payment unlocks artwork-only rewards and draw action");
  await waitFor('[...document.querySelectorAll("[data-card-back] img")].every(img=>img.complete&&img.naturalWidth>0)');
  const visibleRewards = await evaluate('[...document.querySelectorAll("[role=dialog] [data-reward]")].filter(e=>e.getBoundingClientRect().height>0).map(e=>e.dataset.reward)');
  assert.deepEqual(visibleRewards, [], "Individual rewards stay hidden until the draw starts");
  assert.equal(await evaluate('document.querySelectorAll("[data-single-draw]").length'), 1, "Paid checkout shows one tall draw window");
  assert.equal(await evaluate('document.querySelector("#free-fire-modal-player-id").getBoundingClientRect().height'), 0);
  await shot("rewards-desktop.png");
  assert.deepEqual(await evaluate('Object.keys(JSON.parse(localStorage.getItem("riel-free-fire-box-checkout")))'), ["token"]);
  for (const width of [390, 320]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: true, deviceScaleFactor: 1 });
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await evaluate('document.querySelector("[role=dialog]").scrollWidth<=innerWidth'), true);
    await shot(`rewards-${width}.png`);
  }
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").click()');
  await waitFor('document.querySelector("[data-highlighted=true]")');
  await shot("random-card-animation.png");
  await waitFor('document.querySelector("[data-draw-result]")');
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("Weekly Lite")'), true);
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("Entry fee")'), false, "Result popup omits receipt details");
  await evaluate('[...document.querySelectorAll("[data-draw-result] button")].find(b=>b.getAttribute("aria-label")==="Close result").click()');
  assert.equal(await evaluate('document.querySelector("[data-single-draw] [data-reward]")?.dataset.reward'), "weekly-lite", "Only the saved winning reward is displayed");
  await shot("revealed-winning-card.png");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Close Lucky Draw").click()');
  await waitFor('!document.querySelector("[role=dialog]")');
  await evaluate('window.dispatchEvent(new CustomEvent("open-lucky-draw",{detail:{category:"free-fire"}}))');
  await waitFor('document.querySelector("#free-fire-modal-player-id:enabled")?.value === ""');
  assert.equal(await evaluate('localStorage.getItem("riel-free-fire-box-checkout")'), null);
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Close Lucky Draw").click()');
  if (!process.env.FREE_FIRE_ONLY) {
  await waitFor('!document.querySelector("[role=dialog]")');
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, mobile: false, deviceScaleFactor: 1 });
  await send("Page.navigate", { url: origin + "/" });
  await waitFor('[...document.querySelectorAll("img")].filter(img=>img.getAttribute("src")==="/images/lucky-draw/free-fire-gift-box.webp").length===2');
  await evaluate('[...document.querySelectorAll("img")].find(img=>img.getAttribute("src")==="/images/lucky-draw/free-fire-gift-box.webp").scrollIntoView({block:"center"})');
  await waitFor('[...document.querySelectorAll("img")].filter(img=>img.getAttribute("src")==="/images/lucky-draw/free-fire-gift-box.webp").every(img=>img.complete&&img.naturalWidth>0)');
  const giftCards = await evaluate('[...document.querySelectorAll("img")].filter(img=>img.getAttribute("src")==="/images/lucky-draw/free-fire-gift-box.webp").map(img=>({fullImage:getComputedStyle(img).objectFit==="contain", label:img.closest("button").textContent}))');
  assert.equal(giftCards.every((card) => card.fullImage), true);
  assert.equal(giftCards.some((card) => card.label.includes("$0.68")), true);
  assert.equal(giftCards.some((card) => card.label.includes("VIP") && card.label.includes("$1.99")), true);
  await waitFor('[...document.querySelectorAll("img")].some(img=>img.getAttribute("src")==="/images/lucky-draw/mobile-legends-gift-box-black.webp"&&img.complete&&img.naturalWidth>0)');
  const mobileLegendsCard = await evaluate('(() => {const img=[...document.querySelectorAll("img")].find(img=>img.getAttribute("src")==="/images/lucky-draw/mobile-legends-gift-box-black.webp");return {fullImage:getComputedStyle(img).objectFit==="contain",label:img.closest("button").textContent};})()');
  assert.equal(mobileLegendsCard.fullImage, true);
  assert.equal(mobileLegendsCard.label.includes("$1.29"), true);
  await shot("gift-cards-desktop.png");
  for (const width of [390, 320]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: true, deviceScaleFactor: 1 });
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const framesFit = await evaluate('[...document.querySelectorAll("img")].filter(img=>/\\/(free-fire|mobile-legends)-gift-box(?:-black)?\\.webp$/.test(img.getAttribute("src")||"")).every(img=>{const card=img.closest("button"),r=card.getBoundingClientRect(),s=getComputedStyle(card),ring=parseFloat(s.outlineWidth)+parseFloat(s.outlineOffset);return r.left-ring>=-1&&r.right+ring<=innerWidth+1;})');
    assert.equal(framesFit, true, `Card outlines fit ${width}px`);
    await evaluate('[...document.querySelectorAll("img")].find(img=>img.getAttribute("src")==="/images/lucky-draw/mobile-legends-gift-box-black.webp").scrollIntoView({block:"start"})');
    await shot(`gift-cards-${width}.png`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, mobile: false, deviceScaleFactor: 1 });
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await evaluate('[...document.querySelectorAll("img")].find(img=>img.getAttribute("src")==="/images/lucky-draw/mobile-legends-gift-box-black.webp").closest("button").click()');
  await waitFor('document.querySelector("[data-gift-stage] img")?.naturalWidth > 0');
  const mlbbStyle = await dialogStyle();
  assert.equal(mlbbStyle.background, freeFireStyle.background, "Mobile Legends shares the Free Fire popup theme");
  assert.equal(mlbbStyle.heading, freeFireStyle.heading);
  assert.equal(await evaluate('document.querySelector("[role=dialog]").textContent.includes("$1.29")'), true);
  assert.equal(await evaluate('[...document.querySelectorAll("[data-reward]")].find(e=>e.dataset.reward==="55-diamonds").textContent.includes("99.00%")'), true);
  await shot("mobile-legends-gift-popup.png");
  for (const width of [390, 320]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: true, deviceScaleFactor: 1 });
    await waitFor('(() => {const d=document.querySelector("[role=dialog]"),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth;})()');
    await shot(`mobile-legends-popup-${width}.png`);
  }
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="Verify").click()');
  await waitFor('document.querySelector("[role=dialog]").textContent.includes("Enter a valid User ID")');
  await evaluate('document.querySelector("#mlbb-modal-user-id").focus()');
  await send("Input.insertText", { text: "12345678" });
  await evaluate('document.querySelector("#mlbb-modal-zone-id").focus()');
  await send("Input.insertText", { text: "1234" });
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="Verify").click()');
  await waitFor('[...document.querySelectorAll("[role=dialog] button")].some(b=>b.textContent.trim()==="បើកប្រអប់"&&!b.disabled)');
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").click()');
  await waitFor('document.querySelector("[data-box-payment]")');
  assert.equal(await evaluate('document.querySelector("[data-box-payment]").textContent.includes("1.29")'), true);
  assert.equal(await evaluate('document.querySelector("[data-paid-reveal]") !== null'), false, "MLBB draw stays locked before settlement");
  mlbbPaid = true;
  await waitFor('!document.querySelector("[data-box-payment]") && document.querySelector("[data-paid-reveal]") && !document.querySelector("[data-gift-stage]")');
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").click()');
  await waitFor('document.querySelector("[data-draw-result]")');
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("Delivery status")'), false, "Result popup omits delivery details");
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("55 Diamonds")'), true);
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("Copy reference")'), false);
  await shot("mlbb-paid-result.png");
  await evaluate('[...document.querySelectorAll("[data-draw-result] button")].find(b=>b.getAttribute("aria-label")==="Close result").click()');
  assert.equal(await evaluate('Boolean(localStorage.getItem("riel-mlbb-box-checkout")) && !localStorage.getItem("riel-free-fire-box-checkout")'), true);
  console.log("Mobile Legends: ID validation, USD 1.29 payment lock, 99% displayed odds, paid reveal and delivery receipt passed.");
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Close Lucky Draw").click()');
  await waitFor('!document.querySelector("[role=dialog]")');
  await evaluate('window.dispatchEvent(new CustomEvent("open-lucky-draw",{detail:{category:"mobile-legends"}}))');
  await waitFor('document.querySelector("[data-single-draw] [data-reward]")?.dataset.reward === "55-diamonds"');
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Close Lucky Draw").click()');
  await waitFor('!document.querySelector("[role=dialog]")');
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, mobile: false, deviceScaleFactor: 1 });
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await evaluate('window.dispatchEvent(new CustomEvent("open-lucky-draw",{detail:{category:"vip"}}))');
  await waitFor('[...document.querySelectorAll("[role=dialog] img")].some(img=>img.complete&&img.naturalWidth>0)');
  const vipStyle = await dialogStyle();
  assert.equal(vipStyle.background, freeFireStyle.background, "VIP shares the Free Fire popup theme");
  assert.equal(vipStyle.heading, freeFireStyle.heading);
  assert.equal(await evaluate('document.querySelector("[role=dialog]").textContent.includes("$1.99")'), true);
  assert.equal(await evaluate('document.querySelector("[role=dialog]").textContent.includes("11,500 Diamonds")'), true);
  await shot("vip-gift-popup.png");
  for (const width of [390, 320]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: true, deviceScaleFactor: 1 });
    await waitFor('(() => {const d=document.querySelector("[role=dialog]"),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth;})()');
    await shot(`vip-popup-${width}.png`);
  }
  await evaluate('document.querySelector("#free-fire-modal-player-id").focus()');
  await send("Input.insertText", { text: "12345678" });
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="Verify").click()');
  await waitFor('[...document.querySelectorAll("[role=dialog] button")].some(b=>b.textContent.trim()==="បើកប្រអប់"&&!b.disabled)');
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").click()');
  await waitFor('document.querySelector("[data-box-payment]")');
  assert.equal(await evaluate('document.querySelector("[data-box-payment]").textContent.includes("1.99")'), true);
  assert.equal(await evaluate('document.querySelector("[data-paid-reveal]") !== null'), false, "VIP draw stays locked before settlement");
  vipPaid = true;
  await waitFor('!document.querySelector("[data-box-payment]") && document.querySelector("[data-paid-reveal]") && !document.querySelector("[data-gift-stage]")');
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.trim()==="បើកប្រអប់").click()');
  await waitFor('document.querySelector("[data-draw-result]")');
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("11,500 Diamonds")'), true);
  assert.equal(await evaluate('document.querySelector("[data-draw-result]").textContent.includes("Entry fee")'), false);
  await shot("vip-paid-result.png");
  await evaluate('[...document.querySelectorAll("[data-draw-result] button")].find(b=>b.getAttribute("aria-label")==="Close result").click()');
  assert.equal(await evaluate('document.querySelector("[data-single-draw] [data-reward]")?.dataset.reward'), "diamonds-11500");
  assert.equal(await evaluate('localStorage.getItem("riel-free-fire-vip-box-checkout")'), null);
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="ទិញប្រអប់មួយទៀត").click()');
  await waitFor('document.querySelector("#free-fire-modal-player-id:enabled")?.value === ""');
  console.log("VIP: USD 1.99 payment, unpaid lock, confirmed reveal, 11,500 Diamonds receipt and purchase isolation passed.");
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Close Lucky Draw").click()');
  await waitFor('!document.querySelector("[role=dialog]")');
  if (!process.env.FREE_FIRE_ONLY && !process.argv.includes("--draw-only")) {
  await send("Page.navigate", { url: origin + "/game" });
  await waitFor('location.pathname==="/games" && document.body?.innerText.includes("All Games")');
  assert.ok(await evaluate("window.__extensionMarkersInjected > 0"), "Extension markers were injected before hydration");
  await send("Page.navigate", { url: origin + "/__hydration-check-not-found" });
  await waitFor('/404 page not found/i.test(document.body?.innerText || "") && [...document.querySelectorAll("a")].some(a=>a.textContent.includes("Browse All Games")&&Object.keys(a).some(k=>k.startsWith("__reactProps")))');
  }
  assert.equal(hydrationWarnings.length, 0, hydrationWarnings.join("\n"));
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log(process.env.FREE_FIRE_ONLY ? "Free Fire standard and VIP checkout reset passed." : "Browser checks passed: Lucky Box checkout and draw, responsive layouts, gift artwork, /game redirect, and hydration with injected browser-extension markers. Screenshots: " + output);
} finally {
  if (ws?.readyState === WebSocket.OPEN) { ws.send(JSON.stringify({ id: 999999, method: "Browser.close" })); await delay(300); }
  ws?.close();
  await new Promise((resolve) => execFile("taskkill", ["/PID", String(chrome.pid), "/T", "/F"], { windowsHide: true }, () => resolve()));
  if (app) await new Promise((resolve) => execFile("taskkill", ["/PID", String(app.pid), "/T", "/F"], { windowsHide: true }, () => resolve()));
  await mongo?.stop();
  for (const path of [dbPath, profile]) {
    if (path && resolve(path).startsWith(temporaryRoot + sep)) await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  }
}
