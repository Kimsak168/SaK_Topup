const VERIFY_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry<T> {
  payload: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<Record<string, unknown>>>();

export function buildVerifyCacheKey(
  supplier: string,
  gameIdentifier: string,
  userId: string,
  serverId?: string
): string {
  return [
    supplier.trim().toLowerCase(),
    gameIdentifier.trim().toLowerCase(),
    userId.trim(),
    (serverId || "").trim(),
  ].join(":");
}

export function getCachedVerifyResult<T extends Record<string, unknown>>(key: string): T | null {
  if (process.env.NODE_ENV === "test") return null;
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.payload as T;
}

export function setCachedVerifyResult(key: string, payload: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "test") return;
  if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
  cache.set(key, { payload, expiresAt: Date.now() + VERIFY_CACHE_TTL_MS });
}
