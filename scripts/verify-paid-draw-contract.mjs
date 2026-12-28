// Local contract checks only. Never contact production databases or providers.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { loadTestModules } from "./lib/load-test-module.mjs";

const load = loadTestModules({
  "@/lib/auth": { requireAdminAuth: async () => ({ authorized: false, response: Response.json({ success: false }, { status: 401 }) }) },
  "@/lib/mongodb": { connectDB: async () => { throw new Error("No database in this fixture"); } },
}, { process: { env: { NODE_ENV: "test" } } });
const routes = new Map();
for (const game of ["free-fire", "mlbb", "magic-chess"]) {
  for (const suffix of ["", "/draw", "/check"]) {
    const path = "/api/" + game + "-draw/checkout" + suffix;
    routes.set(path, load("src/app" + path + "/route"));
  }
}
routes.set("/api/admin/magic-chess-draw", load("src/app/api/admin/magic-chess-draw/route"));
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    let body = "";
    for await (const chunk of req) body += chunk;
    const result = await routes.get(url.pathname)[req.method](new Request(url, { method: req.method, body: body || undefined }));
    res.writeHead(result.status, { "content-type": "application/json" });
    res.end(await result.text());
  } catch {
    res.writeHead(500);
    res.end("{}");
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const child = spawn("postman", ["collection", "run", "postman/collections/Riel paid draws", "--env-var", "baseUrl=http://127.0.0.1:" + server.address().port, "--no-report-events"], { stdio: "inherit", windowsHide: true });
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} finally {
  server.close();
}
