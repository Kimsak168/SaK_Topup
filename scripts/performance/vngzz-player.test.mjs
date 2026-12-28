import assert from "node:assert/strict";
import test from "node:test";
import { loadTestModules } from "../lib/load-test-module.mjs";

function fixture(status, body) {
  const calls = [];
  const { POST } = loadTestModules({
    "next/server": { NextResponse: Response },
    "@/models/GamePackage": {},
    "@/lib/suppliers/g2bulk": {},
    "@/lib/suppliers/webbuilder": {},
    "@/lib/services/verificationGameService": {
      getVerificationGame: async (supplier, code) => code === "Whiteout_Survival" || code === "mlbb"
        ? { supplier, supplierGameCode: code, requiresServer: code === "mlbb" } : null,
    },
  }, {
    performance, process: { env: { NODE_ENV: "test", VNGZZ2_GAME_API_KEY: "fixture" } },
    fetch: async url => {
      calls.push(new URL(url).searchParams);
      return Response.json(body, { status });
    },
  })("src/app/api/player/verify/route");
  const verify = (code, serverId) => POST(new Request("http://localhost/api/player/verify", {
    method: "POST", body: JSON.stringify({ supplier: "vngzz2", code, userId: "001234", serverId }),
  }));
  return { calls, verify };
}

test("VNGZz2 preserves catalogue capitalization and leading zeros", async () => {
  const { calls, verify } = fixture(200, { valid: true, username: "Fixture" });
  const response = await verify("Whiteout_Survival");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).playerName, "Fixture");
  assert.equal(calls[0].get("game"), "Whiteout_Survival");
  assert.equal(calls[0].get("userid"), "001234");
});

test("VNGZz2 rejects missing zones before calling the supplier", async () => {
  const { calls, verify } = fixture(200, { valid: true });
  assert.equal((await verify("mlbb")).status, 400);
  assert.equal(calls.length, 0);
});

test("VNGZz2 handles an explicit HTTP 400 player rejection", async () => {
  const { calls, verify } = fixture(400, { valid: false, message: "User not found or invalid." });
  const result = await verify("mlbb", "007");
  assert.equal(calls[0].get("serverid"), "007");
  assert.equal(result.status, 400);
  assert.match((await result.json()).message, /not found/i);
});

test("VNGZz2 never verifies a rejected nested lookup", async () => {
  const { verify } = fixture(200, { success: true, data: { valid: false } });
  assert.equal((await (await verify("mlbb", "007")).json()).success, false);
});
