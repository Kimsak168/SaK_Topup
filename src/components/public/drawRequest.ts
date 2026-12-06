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
