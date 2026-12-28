export function drawDeadline(ms: number, parent?: AbortSignal) {
  if (typeof AbortSignal.timeout === "function" && (!parent || typeof AbortSignal.any === "function")) {
    const timeout = AbortSignal.timeout(ms);
    return parent ? AbortSignal.any([parent, timeout]) : timeout;
  }
  const controller = new AbortController();
  const abort = () => {
    clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
    controller.abort();
  };
  const timer = setTimeout(abort, ms);
  if (parent?.aborted) abort();
  else parent?.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

export function newOpeningId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (byte, i) =>
    ([4, 6, 8, 10].includes(i) ? "-" : "") + byte.toString(16).padStart(2, "0")
  ).join("");
}

type DrawRequest = ReturnType<typeof fetchDrawJson>;
const previews = new Map<string, { request: DrawRequest; started: number }>();

export function preloadDraw(category: string) {
  const url = category === "mobile-legends" ? "/api/mlbb-draw/checkout?boxType=standard"
    : category === "magic-chess" ? "/api/magic-chess-draw/checkout"
    : "/api/free-fire-draw/checkout?boxType=" + (category === "vip" || category === "lite" ? category : "standard");
  const previous = previews.get(url);
  if (previous && Date.now() - previous.started < 5000) return;
  const request = fetchDrawJson(url, { cache: "no-store" });
  previews.set(url, { request, started: Date.now() });
  const discard = () => {
    if (previews.get(url)?.request === request) previews.delete(url);
  };
  request.then(({ response, data }) => {
    if (!response.ok || !data.success) discard();
  }, discard);
  setTimeout(discard, 5000);
}

export function loadDrawDetails(url: string) {
  const preview = previews.get(url);
  previews.delete(url);
  return preview && Date.now() - preview.started < 5000
    ? preview.request : fetchDrawJson(url, { cache: "no-store" });
}

const checks = new Map<string, DrawRequest>();

export function checkDrawPlayer(url: string, body: string) {
  const key = url + body;
  const existing = checks.get(key);
  if (existing) return existing;
  const request = fetchDrawJson(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body,
  });
  checks.set(key, request);
  const discard = () => checks.delete(key);
  request.then(({ response, data }) => {
    if (response.ok && data.success) setTimeout(discard, 120_000);
    else discard();
  }, discard);
  return request;
}

export async function fetchDrawJson(url: string, options?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, { ...options, signal: options?.signal ?? drawDeadline(12_000) });
  } catch (error) {
    if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
      throw new Error("The request timed out. Please try again.");
    }
    throw new Error("Could not connect to the server. Check your connection and try again.");
  }
  try {
    const data = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Invalid draw response");
    }
    return { response, data };
  } catch {
    throw new Error("The server returned an invalid response. Please try again.");
  }
}
