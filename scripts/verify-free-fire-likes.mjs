// Exercise the player route locally with fixture IDs and no supplier credentials.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { loadTestModules } from "./lib/load-test-module.mjs";

const products = [];
const fallbacks = [];
const unavailable = { success: false, isUnavailable: true };
const { POST } = loadTestModules({
  "next/server": { NextResponse: Response },
  "@/lib/services/verificationGameService": {
    getVerificationGame: async (supplier, supplierGameCode) => ({ supplier, supplierGameCode }),
  },
  "@/lib/suppliers/vngzz2": { checkVngzzPlayer: assert.fail },
  "@/lib/suppliers/webbuilder": {
    async checkWebBuilderPlayer(product, id) {
      products.push(product);
      if (id === "123456789") return { success: true, username: "Fixture" };
      if (id === "111111111") return { success: false, isInvalidId: true };
      return unavailable;
    },
  },
  "@/lib/suppliers/g2bulk": {
    async checkG2BulkPlayer(game, id) {
      fallbacks.push([game, id]);
      return id === "222222222" ? { success: true, playerName: "Backup" } : unavailable;
    },
  },
}, { performance, process: { env: { NODE_ENV: "test" } } })("src/app/api/player/verify/route");

const app = createServer(async (req, res) => {
  if (req.url !== "/api/player/verify" || req.method !== "POST") return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  const result = await POST(new Request(`http://localhost${req.url}`, { method: "POST", body }));
  res.writeHead(result.status, Object.fromEntries(result.headers));
  res.end(await result.text());
});

try {
  await new Promise(done => app.listen(0, "127.0.0.1", done));
  const { stdout } = await promisify(execFile)("postman", [
    "collection", "run", "postman/collections/Free Fire Likes verification", "--no-report-events",
    "--env-var", `baseUrl=http://127.0.0.1:${app.address().port}`,
  ], { windowsHide: true, timeout: 30_000 }).catch(error => {
    process.stdout.write(error.stdout || "");
    throw error;
  });
  process.stdout.write(stdout);
  assert.deepEqual(products, Array(5).fill("web_product_9c49381bdfe8553e36e8e506"));
  assert.deepEqual(fallbacks, [["freefire_sgmy", "222222222"], ["freefire_sgmy", "333333333"]]);
} finally {
  app.close();
}
