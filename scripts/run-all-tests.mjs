import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Keep temporary MongoDB files on the project drive, including on Windows.
const temp = resolve(".local-backups", "test-tmp");
mkdirSync(temp, { recursive: true });
const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };
for (const args of [
  ["--test", "--test-concurrency=3", "scripts/*.test.mjs", "scripts/performance/*.test.mjs"],
  ["scripts/verify-khqr-checkout.mjs"],
]) {
  const result = spawnSync(process.execPath, args, { env, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
