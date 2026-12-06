import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function requestWith(fetch) {
  const loaded = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/components/public/drawRequest.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { module: loaded, exports: loaded.exports, fetch, AbortSignal, Error });
  return loaded.exports.fetchDrawJson;
}

test("draw requests preserve provider errors and apply a bounded deadline", async () => {
  const fetchDrawJson = requestWith(async (url, options) => {
    assert.equal(url, "/api/free-fire-draw/verify");
    assert.equal(options.method, "POST");
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify({ success: false, error: "Player not found" }), { status: 400 });
  });
  const result = await fetchDrawJson("/api/free-fire-draw/verify", { method: "POST" });
  assert.equal(result.response.status, 400);
  assert.equal(result.data.error, "Player not found");
});

test("failed draw requests can be retried without silently replaying a submission", async () => {
  let calls = 0;
  const fetchDrawJson = requestWith(async () => {
    if (++calls === 1) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ success: true }));
  });
  await assert.rejects(fetchDrawJson("/api/free-fire-draw", { method: "POST" }), /Could not connect to the server/);
  assert.equal(calls, 1);
  assert.equal((await fetchDrawJson("/api/free-fire-draw", { method: "POST" })).data.success, true);
  assert.equal(calls, 2);
});

test("draw requests report timeouts with a recoverable message", async () => {
  const fetchDrawJson = requestWith(async () => {
    const error = new Error("Request deadline exceeded");
    error.name = "TimeoutError";
    throw error;
  });
  await assert.rejects(fetchDrawJson("/api/mlbb-draw"), /request timed out.*try again/i);
});

test("HTML error pages do not escape as JSON parsing errors", async () => {
  const fetchDrawJson = requestWith(async () => new Response("<html>Service unavailable</html>", { status: 503 }));
  await assert.rejects(fetchDrawJson("/api/mlbb-draw"), /server returned an invalid response/i);
  const nullResponse = requestWith(async () => new Response("null"));
  await assert.rejects(nullResponse("/api/mlbb-draw"), /server returned an invalid response/i);
});
