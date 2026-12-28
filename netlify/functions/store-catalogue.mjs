import { runCron } from "../lib/run-cron.mjs";

export default async function handler() {
  return runCron("catalogue");
}
