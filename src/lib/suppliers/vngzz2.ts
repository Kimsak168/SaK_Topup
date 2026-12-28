import "server-only";

// Provider contract: https://www.vngzz2game.site/api/document?format=json
// Catalogue requests also require X-API-Key, despite security: [] in the spec.
export interface VngzzGame {
  game_code: string;
  name: string;
  display_name?: string;
  description?: string;
  image_url?: string;
  thumb_url?: string;
  game_fields: string[];
}

export interface VngzzProduct {
  product_code: string;
  name: string;
  price: number;
  available: boolean;
  stock?: number | null;
  currency: string;
}

export class VngzzGameError extends Error {
  constructor(message: string, public status = 502, public code = "UPSTREAM_ERROR") {
    super(message);
    this.name = "VngzzGameError";
  }
}

export function getVngzzGameConfig(scope: "game" | "smm" = "game") {
  const baseUrl = (process.env.VNGZZ2_GAME_BASE_URL || process.env.VNGZZ2_PAYMENT_BASE_URL || "https://www.vngzz2game.site/api")
    .trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  const gameOnlyKey = scope === "game" ? process.env.VNGZZ2_GAME_ONLY_API_KEY?.trim() : undefined;
  const apiKey = gameOnlyKey || process.env.VNGZZ2_GAME_API_KEY?.trim() || process.env.VNGZZ2_PRIMARY_API_KEY?.trim() || process.env.VNGZZ2_PAYMENT_API_KEY?.trim();
  if (!apiKey) throw new VngzzGameError("VNGZZ2 game API key is not configured.", 503, "NOT_CONFIGURED");
  const configuredTimeout = Number(process.env.VNGZZ2_GAME_TIMEOUT_MS);
  const timeoutMs = Number.isInteger(configuredTimeout) && configuredTimeout >= 100 && configuredTimeout <= 30000 ? configuredTimeout : 15000;
  return { baseUrl, apiKey, timeoutMs };
}

export function isVngzzGameConfigured() {
  return Boolean(process.env.VNGZZ2_GAME_ONLY_API_KEY?.trim() || process.env.VNGZZ2_GAME_API_KEY?.trim() || process.env.VNGZZ2_PRIMARY_API_KEY?.trim() || process.env.VNGZZ2_PAYMENT_API_KEY?.trim());
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new VngzzGameError("VNGZZ2 returned an invalid response.", 502, "INVALID_RESPONSE");
  return value as JsonObject;
}

async function request(path: string, body?: JsonObject, singleAttempt = false): Promise<JsonObject> {
  const config = getVngzzGameConfig();
  const { baseUrl, apiKey } = config;
  const timeoutMs = singleAttempt ? Math.min(5000, config.timeoutMs) : config.timeoutMs;
  // Never replay a purchase automatically, even after a timeout or 5xx.
  const attempts = body || singleAttempt ? 1 : 3;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/v1/game${path}`, {
        method: body ? "POST" : "GET",
        headers: { Accept: "application/json", "X-API-Key": apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      if (attempt + 1 < attempts) {
        await new Promise(resolve => setTimeout(resolve, 300 * 2 ** attempt));
        continue;
      }
      throw new VngzzGameError("VNGZZ2 game API is temporarily unreachable.", 504, "UNREACHABLE");
    }
    if ((response.status === 429 || response.status >= 500) && attempt + 1 < attempts) {
      const retryAfter = response.headers.get("retry-after");
      const seconds = retryAfter && /^\d+(\.\d+)?$/.test(retryAfter) ? Number(retryAfter) : NaN;
      const delay = Number.isFinite(seconds) ? seconds * 1000 : retryAfter ? Date.parse(retryAfter) - Date.now() : 300 * 2 ** attempt;
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, Math.min(30000, Math.max(100, Number.isFinite(delay) ? delay : 1000))));
      continue;
    }
    const data = object(await response.json().catch(() => null));
    if (!response.ok || data.success === false || String(data.status).toLowerCase() === "error") {
      const detail = [data.message, data.error, data.error_text].find((value): value is string => typeof value === "string" && Boolean(value.trim()));
      const message = detail ? detail.split(apiKey).join("[redacted]").slice(0, 300) : `Game API request failed (HTTP ${response.status}).`;
      throw new VngzzGameError(`VNGZZ2: ${message}`, response.ok ? 502 : response.status, typeof data.code === "string" ? data.code : "UPSTREAM_ERROR");
    }
    return data;
  }
  throw new VngzzGameError("VNGZZ2 game API request failed.");
}

export function normalizeVngzzGames(payload: unknown, allowFilteredTotal = false): VngzzGame[] {
  const data = object(payload);
  if (!Array.isArray(data.categories)) throw new VngzzGameError("VNGZZ2 categories are missing.", 502, "INVALID_RESPONSE");
  const codes = new Set<string>();
  const games = data.categories.map(value => {
    const game = object(value);
    if (typeof game.game_code !== "string" || !/^[a-zA-Z0-9_-]+$/.test(game.game_code) || typeof game.name !== "string" || !game.name.trim() || codes.has(game.game_code)) {
      throw new VngzzGameError("VNGZZ2 returned an invalid or duplicate game.", 502, "INVALID_RESPONSE");
    }
    codes.add(game.game_code);
    return { ...game, game_fields: Array.isArray(game.game_fields) ? game.game_fields.filter((field): field is string => typeof field === "string") : [] } as unknown as VngzzGame;
  });
  if (typeof data.total === "number" && data.total !== games.length && (!allowFilteredTotal || !games.length || data.total < games.length)) throw new VngzzGameError("VNGZZ2 returned an incomplete catalogue.", 502, "INCOMPLETE_CATALOGUE");
  return games;
}

export function normalizeVngzzProducts(payload: unknown): VngzzProduct[] {
  const data = object(payload);
  if (!Array.isArray(data.products)) throw new VngzzGameError("VNGZZ2 products are missing.", 502, "INVALID_RESPONSE");
  const codes = new Set<string>();
  if (typeof data.total === "number" && data.total > 0 && data.products.length === 0) throw new VngzzGameError("VNGZZ2 returned incomplete products.", 502, "INCOMPLETE_CATALOGUE");
  return data.products.map(value => {
    const product = object(value);
    const code = product.product_code;
    // sell_price/price is what this reseller pays. cost_price is the provider's
    // own upstream cost and must never become our buying price.
    const rawPrice = product.sell_price ?? product.price;
    const price = typeof rawPrice === "number" ? rawPrice : typeof rawPrice === "string" && /^\d+(\.\d+)?$/.test(rawPrice.trim()) ? Number(rawPrice) : NaN;
    if (typeof code !== "string" || !code.trim() || codes.has(code) || typeof product.name !== "string" || !product.name.trim() || !Number.isFinite(price) || price < 0) {
      throw new VngzzGameError("VNGZZ2 returned an invalid product or price.", 502, "INVALID_RESPONSE");
    }
    codes.add(code);
    const rawStock = product.stock ?? product.stock_quantity ?? product.available_stock;
    const stock = typeof rawStock === "number" && Number.isSafeInteger(rawStock) && rawStock >= 0
      ? rawStock
      : typeof rawStock === "string" && /^\d+$/.test(rawStock.trim()) && Number.isSafeInteger(Number(rawStock))
        ? Number(rawStock)
        : null;
    const status = typeof product.status === "string" ? product.status.trim().toLowerCase() : "active";
    const isActive = ["active", "available", "in_stock", "instock"].includes(status);
    const explicitAvailability = typeof product.available === "boolean"
      ? product.available
      : typeof product.is_available === "boolean"
        ? product.is_available
        : true;
    return {
      product_code: code,
      name: product.name.trim(),
      price,
      available: price > 0 && isActive && product.orderable !== false && explicitAvailability && (stock === null || stock > 0),
      stock,
      currency: typeof product.currency === "string" ? product.currency : "USD",
    };
  });
}

export async function getVngzzGames() {
  // Live totals include categories hidden from this account. Stored snapshots must be complete.
  return normalizeVngzzGames(await request("/categories"), true);
}

export async function getVngzzProducts(gameCode: string, singleAttempt = false) {
  const result = await request(`/products?${new URLSearchParams({ game_code: gameCode })}`, undefined, singleAttempt);
  const game = object(result.game);
  if (game.game_code !== gameCode) throw new VngzzGameError("VNGZZ2 returned products for a different game.", 502, "GAME_MISMATCH");
  return normalizeVngzzProducts(result);
}

export function getVngzzImageUrl(image?: string) {
  if (!image) return "/images/hero-banner.webp";
  try {
    const url = new URL(image, new URL(getVngzzGameConfig().baseUrl).origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "/images/hero-banner.webp";
  } catch { return "/images/hero-banner.webp"; }
}

export function isVngzzCheckoutSupported(game: VngzzGame) {
  // The published create_order contract accepts only player and zone IDs.
  // Do not charge for games requiring character names or other unmapped fields.
  return game.game_fields.every(field => ["userid", "serverid"].includes(field));
}

export function getVngzzProfile() { return request("/profile"); }

/** Read the documented account profile without exposing API credentials to callers. */
export async function getVngzzAccountProfile(): Promise<JsonObject> {
  const { baseUrl, apiKey, timeoutMs } = getVngzzGameConfig();
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/v1/me`, {
      headers: { Accept: "application/json", "X-API-Key": apiKey },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new VngzzGameError("VNGZZ2 account profile is temporarily unreachable.", 504, "UNREACHABLE");
  }

  const payload = await response.json().catch(() => null);
  const data = object(payload);
  if (!response.ok || data.success === false || data.status === "error") {
    throw new VngzzGameError(`VNGZZ2 account profile request failed (HTTP ${response.status}).`, response.status);
  }

  // Enrich with verified game balances from /v1/game/profile
  try {
    const gameRes = await fetch(`${baseUrl}/v1/game/profile`, {
      headers: { Accept: "application/json", "X-API-Key": apiKey },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(Math.min(5000, timeoutMs)),
    });
    if (gameRes.ok) {
      const gameJson = (await gameRes.json().catch(() => null)) as Record<string, unknown> | null;
      const user = gameJson?.user as Record<string, unknown> | undefined;
      if (user && typeof user === "object") {
        const rootData = (data.data && typeof data.data === "object" ? data.data : {}) as Record<string, unknown>;
        data.data = {
          ...rootData,
          username: user.username || rootData.username,
          role: user.role,
          status: user.status,
          balance: user.balance ?? 0,
          game_balance: user.balance ?? 0,
          smm_balance: user.balance ?? 0,
        };
      }
    }
  } catch {
    // Non-fatal fallback
  }

  return data;
}

export interface VngzzOrderResult {
  id: string;
  status: "completed" | "failed" | "processing";
  supplierStatus: string;
  message: string;
}

function normalizeOrder(data: JsonObject, reference: string): VngzzOrderResult {
  const order = object(data.data ?? data.order ?? data);
  if (order.reference !== undefined && order.reference !== reference) throw new VngzzGameError("Supplier order reference mismatch.", 502, "ORDER_MISMATCH");
  const supplierStatus = String(order.order_status ?? order.status ?? "pending").toLowerCase();
  const isCompleted = ["completed", "complete", "delivered", "succeeded", "success", "successful", "done", "finished"].includes(supplierStatus);
  const isFailed = ["failed", "cancelled", "canceled", "refunded", "error", "rejected"].includes(supplierStatus);
  return {
    id: String(order.order_id ?? order.id ?? reference),
    status: isCompleted ? "completed" : isFailed ? "failed" : "processing",
    supplierStatus,
    message: typeof order.message === "string" ? order.message : `VNGZZ2 order status: ${supplierStatus}`,
  };
}

export async function createVngzzOrder(params: { productCode: string; playerId: string; serverId?: string; reference: string; gameCode?: string }) {
  if (![params.productCode, params.playerId, params.reference].every(value => typeof value === "string" && value.trim())) throw new VngzzGameError("Product, player ID and order reference are required.", 400, "INVALID_ORDER");
  return normalizeOrder(await request("/create_order", {
    ...(params.gameCode ? { game_code: params.gameCode } : {}),
    product_code: params.productCode,
    game_user_id: params.playerId,
    ...(params.serverId ? { game_zone_id: params.serverId } : {}),
    reference: params.reference,
  }), params.reference);
}

export async function checkVngzzOrder(reference: string) {
  return normalizeOrder(await request(`/check_order?${new URLSearchParams({ reference })}`, undefined, true), reference);
}

export interface VngzzPlayerCheckResult {
  valid: boolean;
  username?: string;
  region?: string;
  message?: string;
}

export async function checkVngzzPlayer(
  gameCode: string,
  userId: string,
  serverId?: string,
  signal?: AbortSignal
): Promise<VngzzPlayerCheckResult> {
  const { baseUrl, apiKey } = getVngzzGameConfig();
  const params = new URLSearchParams({
    game: String(gameCode).trim(),
    userid: String(userId).trim(),
  });
  if (serverId) params.append("serverid", String(serverId).trim());

  try {
    const res = await fetch(`${baseUrl}/v1/game/check_id?${params.toString()}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-API-Key": apiKey,
      },
      cache: "no-store",
      signal: signal || AbortSignal.timeout(8000),
    });

    const data = await res.json().catch(() => null);
    if (res.status === 400 && data?.valid === false && /not found|invalid/i.test(data.message)) {
      return { valid: false, message: "Player not found. Check the Player ID, server and game region." };
    }
    if (!res.ok) return { valid: false, message: `Supplier returned HTTP ${res.status}` };
    if (!data || typeof data !== "object") return { valid: false, message: "Verification check failed: invalid supplier response" };
    const payload = (data.data || data) as Record<string, unknown>;
    const isValid = data.success !== false && data.valid !== false && payload.valid !== false &&
      (payload.valid === true || payload.status === "APPROVED" || (payload.valid == null && data.success === true && Boolean(payload.username || payload.name || payload.nickname)));
    const username = String(payload.username || payload.name || payload.nickname || "").trim();

    return {
      valid: isValid,
      username: username || (isValid ? "Verified Player" : undefined),
      region: payload.region ? String(payload.region) : undefined,
      message: typeof data.message === "string" ? data.message : undefined,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { valid: false, message: `Verification check failed: ${msg}` };
  }
}

// ============================================================================
// SMM (Social Media Growth Services)
// ============================================================================

export interface VngzzSmmService {
  service: string;
  name: string;
  type?: string;
  category: string;
  platform?: string;
  refill?: boolean;
  rate: number; // Wholesale price per 1,000 units in USD
  min: number;
  max: number;
  description?: string;
}

export interface VngzzSmmOrderResult {
  orderId: string;
  status: "completed" | "processing" | "failed";
  supplierStatus: string;
  message: string;
}

export interface VngzzSmmServiceCandidate {
  service: string;
  name: string;
  type?: string;
  category: string;
  platform?: string;
  refill?: boolean;
  rate: number | null;
  min: number | null;
  max: number | null;
  description?: string;
  supplierAvailable: boolean;
  issues: string[];
}

export interface VngzzSmmCatalogSnapshot {
  total: number;
  services: VngzzSmmServiceCandidate[];
  fetchedAt: string;
}

function parseSmmFlag(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (["yes", "true", "1", "y", "enabled", "active"].includes(normalized)) return true;
  if (["no", "false", "0", "n", "disabled", "inactive", "none"].includes(normalized)) return false;
  return undefined;
}

function isActiveSmmRecord(item: unknown): boolean {
  if (!item || typeof item !== "object") return false;
  const record = item as Record<string, unknown>;
  const activeFlag = parseSmmFlag(record.active ?? record.is_active ?? record.enabled);
  if (activeFlag === false) return false;
  const status = String(record.status ?? record.state ?? "").trim().toLowerCase();
  if (parseSmmFlag(status) === false) return false;
  return !["inactive", "disabled", "paused", "unavailable", "deleted", "hidden"].includes(status);
}

let cachedSmmSnapshot: { data: VngzzSmmCatalogSnapshot; expiresAt: number } | null = null;

function parseSmmNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function parseSmmInteger(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export async function getVngzzSmmServiceSnapshot(forceRefresh = false): Promise<VngzzSmmCatalogSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedSmmSnapshot && cachedSmmSnapshot.expiresAt > now) {
    return cachedSmmSnapshot.data;
  }

  const { baseUrl, apiKey, timeoutMs } = getVngzzGameConfig("smm");
  try {
    const res = await fetch(`${baseUrl}/v1/smm/services`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-API-Key": apiKey,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
    });

    if (res.status === 404) {
      return { total: 0, services: [], fetchedAt: new Date().toISOString() };
    }

    if (!res.ok) {
      if (!forceRefresh && cachedSmmSnapshot?.data?.services.length) return cachedSmmSnapshot.data;
      throw new VngzzGameError(`VNGZZ2 SMM services HTTP ${res.status}`, res.status);
    }

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | unknown[];
    const rawList = Array.isArray(data)
      ? data
      : Array.isArray((data as Record<string, unknown>)?.services)
      ? ((data as Record<string, unknown>).services as unknown[])
      : Array.isArray((data as Record<string, unknown>)?.data)
      ? ((data as Record<string, unknown>).data as unknown[])
      : [];

    const services: VngzzSmmServiceCandidate[] = rawList.map((item) => {
      const obj = (item || {}) as Record<string, unknown>;
      const serviceValue = obj.service ?? obj.id ?? obj.service_id;
      const service = serviceValue === undefined || serviceValue === null ? "" : String(serviceValue);
      const name = typeof obj.name === "string" ? obj.name.replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim() : "";
      const category = typeof obj.category === "string" ? obj.category.replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim() : "";
      const description = typeof obj.description === "string" ? obj.description.replace(/<[^>]*>/g, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim() : "";
      const rate = parseSmmNumber(obj.rate ?? obj.rate_per_1k ?? obj.price);
      const min = parseSmmInteger(obj.min);
      const max = parseSmmInteger(obj.max);
      const platform = typeof obj.platform === "string" ? obj.platform.replace(/\s+/g, " ").trim() : undefined;
      const refill = parseSmmFlag(obj.refill);
      const supplierAvailable = isActiveSmmRecord(obj);
      const issues: string[] = [];
      if (!service.trim()) issues.push("missing_supplier_service_id");
      if (!name) issues.push("missing_name");
      if (rate === null || rate <= 0) issues.push("invalid_rate");
      if (min === null || min <= 0) issues.push("invalid_minimum");
      if (max === null || min === null || max < min) issues.push("invalid_maximum");
      if (!supplierAvailable) issues.push("inactive_or_unavailable");
      if (platform && !["tiktok", "telegram", "facebook", "instagram", "youtube", "other", "fb", "ig", "yt", "tg"].includes(platform.toLowerCase())) {
        issues.push("unrecognized_platform");
      }
      return {
        service,
        name,
        type: typeof obj.type === "string" ? obj.type.replace(/\s+/g, " ").trim() : undefined,
        category,
        platform,
        refill,
        rate,
        min,
        max,
        description: description || undefined,
        supplierAvailable,
        issues,
      };
    });
    const snapshot = { total: rawList.length, services, fetchedAt: new Date().toISOString() };
    cachedSmmSnapshot = { data: snapshot, expiresAt: now + 5 * 60 * 1000 };
    return snapshot;
  } catch (err: unknown) {
    if (!forceRefresh && cachedSmmSnapshot?.data?.services.length) {
      return cachedSmmSnapshot.data;
    }
    throw err;
  }
}

export async function getVngzzSmmServices(forceRefresh = false): Promise<VngzzSmmService[]> {
  const snapshot = await getVngzzSmmServiceSnapshot(forceRefresh);
  return snapshot.services
    .filter((service) => service.supplierAvailable && service.issues.length === 0)
    .map((service) => ({
      service: service.service,
      name: service.name,
      type: service.type,
      category: service.category,
      platform: service.platform?.toLowerCase(),
      refill: service.refill,
      rate: service.rate as number,
      min: service.min as number,
      max: service.max as number,
      description: service.description,
    }));
}

function normalizeVngzzSmmStatus(rawStatus: string): "completed" | "processing" | "failed" | "unknown" {
  const status = rawStatus.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["completed", "complete", "done", "delivered", "finished", "succeeded", "success"].includes(status)) {
    return "completed";
  }
  if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "refunded", "partial"].includes(status)) {
    return "failed";
  }
  if (["pending", "processing", "in_progress", "running", "queued", "active", "accepted"].includes(status)) {
    return "processing";
  }
  return "unknown";
}

function extractSmmRecord(payload: Record<string, unknown>) {
  if (payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)) {
    return payload.data as Record<string, unknown>;
  }
  if (payload.order && typeof payload.order === "object" && !Array.isArray(payload.order)) {
    return payload.order as Record<string, unknown>;
  }
  return payload;
}

export async function createVngzzSmmOrder(params: {
  serviceId: string | number;
  link: string;
  quantity: number;
  reference?: string;
}): Promise<VngzzSmmOrderResult> {
  const { baseUrl, apiKey, timeoutMs } = getVngzzGameConfig("smm");
  const cleanServiceId = String(params.serviceId).trim();
  const parsedServiceId = /^\d+$/.test(cleanServiceId) ? Number(cleanServiceId) : cleanServiceId;
  const payload = {
    service_id: parsedServiceId,
    link: String(params.link).trim(),
    quantity: Math.trunc(Number(params.quantity)),
    ...(params.reference ? { reference: String(params.reference).trim() } : {}),
  };

  const res = await fetch(`${baseUrl}/v1/smm/create_order`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });

  const data = ((await res.json().catch(() => ({}))) || {}) as Record<string, unknown>;
  const record = extractSmmRecord(data);
  const topStatus = String(data.status || "").trim().toLowerCase();
  const orderStatusRaw = String(record.order_status ?? record.fulfillment_status ?? record.state ?? record.status ?? "");
  const isFailureFlag =
    !res.ok ||
    data.success === false ||
    record.success === false ||
    ["failed", "failure", "error"].includes(topStatus) ||
    normalizeVngzzSmmStatus(orderStatusRaw) === "failed";

  if (isFailureFlag) {
    const errorMsg = String(
      data.message || data.error || record.message || record.error || `SMM order failed with HTTP ${res.status}`
    );
    return {
      orderId: "",
      status: "failed",
      supplierStatus: orderStatusRaw || "failed",
      message: errorMsg,
    };
  }

  const normalized = normalizeVngzzSmmStatus(orderStatusRaw);
  const status: VngzzSmmOrderResult["status"] =
    normalized === "completed" ? "completed" : normalized === "failed" ? "failed" : "processing";
  const orderId = String(
    record.order_id ?? record.order ?? record.id ?? data.order_id ?? data.order ?? data.id ?? params.reference ?? ""
  );
  return {
    orderId,
    status,
    supplierStatus: orderStatusRaw || status,
    message: String(record.message || data.message || "SMM order placed successfully"),
  };
}

export async function checkVngzzSmmOrder(orderId: string | number, reference?: string) {
  const { baseUrl, apiKey, timeoutMs } = getVngzzGameConfig("smm");
  const cleanOrderId = String(orderId ?? "").trim();
  const cleanReference = String(reference ?? "").trim();

  const lookups: Array<Record<string, string>> = [];
  if (cleanReference) lookups.push({ reference: cleanReference });
  if (cleanOrderId && cleanOrderId !== cleanReference) {
    lookups.push(/^\d+$/.test(cleanOrderId) ? { order: cleanOrderId } : { reference: cleanOrderId });
  }
  if (!lookups.length) {
    return {
      status: "unknown" as const,
      supplierStatus: "unknown",
      orderId: "",
      message: "SMM order identifier is required",
    };
  }

  let lastStatus = 0;
  let lastErrorMessage = "";

  for (const query of lookups) {
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/v1/smm/check_order?${new URLSearchParams(query)}`, {
        headers: {
          Accept: "application/json",
          "X-API-Key": apiKey,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return {
        status: "unknown" as const,
        supplierStatus: "unknown",
        orderId: cleanOrderId || cleanReference,
        message: "SMM status inquiry temporarily unreachable",
      };
    }

    lastStatus = res.status;
    const data = ((await res.json().catch(() => ({}))) || {}) as Record<string, unknown>;
    if (!res.ok) {
      lastErrorMessage = String(data.message || data.error || `Status inquiry HTTP ${res.status}`);
      if (res.status === 404) continue;
      return {
        ...data,
        status: "unknown" as const,
        supplierStatus: "unknown",
        orderId: cleanOrderId || cleanReference,
        message: lastErrorMessage,
      };
    }

    const record = extractSmmRecord(data);
    const rawOrderStatus = String(
      record.order_status ?? record.fulfillment_status ?? record.state ?? record.status ?? ""
    ).trim();
    const topFailed =
      data.success === false || ["failed", "failure", "error"].includes(String(data.status || "").toLowerCase());
    const normalized = topFailed
      ? "unknown"
      : normalizeVngzzSmmStatus(rawOrderStatus || (String(data.status || "").toLowerCase() === "success" ? "processing" : ""));
    const resolvedOrderId = String(
      record.order_id ?? record.order ?? record.id ?? cleanOrderId ?? cleanReference ?? ""
    );

    return {
      ...data,
      orderId: resolvedOrderId,
      supplierStatus: rawOrderStatus || String(data.status || "unknown"),
      status: normalized,
      message: String(record.message || data.message || data.error || `SMM order status: ${rawOrderStatus || normalized}`),
    };
  }

  return {
    status: "unknown" as const,
    supplierStatus: "unknown",
    orderId: cleanOrderId || cleanReference,
    message: lastErrorMessage || `Status inquiry HTTP ${lastStatus || 404}`,
  };
}

export async function getVngzzSmmOrders() {
  const { baseUrl, apiKey, timeoutMs } = getVngzzGameConfig("smm");
  const res = await fetch(`${baseUrl}/v1/smm/orders`, {
    headers: {
      Accept: "application/json",
      "X-API-Key": apiKey,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = ((await res.json().catch(() => null)) || {}) as Record<string, unknown>;
  if (!res.ok || data.success === false || ["failed", "error"].includes(String(data.status || "").toLowerCase())) {
    throw new VngzzGameError(
      String(data.message || data.error || `VNGZZ2 SMM orders HTTP ${res.status}`),
      res.status || 502
    );
  }
  return data;
}


