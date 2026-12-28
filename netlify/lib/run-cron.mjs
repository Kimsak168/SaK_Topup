export async function runCron(job) {
  if (process.env.NETLIFY_CRON_ENABLED !== "true") return;
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) throw new Error("Missing CRON_SECRET");
  const url = new URL(`/api/cron/${job}`, process.env.URL);
  if (url.protocol !== "https:") throw new Error("Expected HTTPS site URL");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${secret}` },
    redirect: "error",
  });
  if (!response.ok || !(await response.json()).success) {
    throw new Error(`Scheduled ${job} job failed (HTTP ${response.status})`);
  }
}
