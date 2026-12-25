type DrawRequest = ReturnType<typeof fetchDrawJson>;
const previews = new Map<string, { request: DrawRequest; started: number }>();

export function preloadDraw(category: string) {
  const url = category === "mobile-legends" ? "/api/mlbb-draw/checkout?boxType=standard"
    : "/api/free-fire-draw/checkout?boxType=" + (category === "vip" ? "vip" : "standard");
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

export async function fetchDrawJson(url: string, options?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, { ...options, signal: options?.signal ?? AbortSignal.timeout(12_000) });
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
