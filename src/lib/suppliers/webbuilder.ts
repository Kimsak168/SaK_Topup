import "server-only";
import crypto from "crypto";

/**
 * WebBuilder Reseller API Client for Honor of Kings
 * Server-to-server integration only.
 * Money values are integer USD cents. Timestamps are Unix seconds.
 */

// Configuration constants
const DEFAULT_BASE_URL = "https://webbuilderservice.dev/v1";
const MAX_BODY_BYTES = 32 * 1024; // 32 KiB limit
const DEFAULT_TIMEOUT_MS = 10000; // 10s connection/read timeout
const MAX_RETRIES = 3;

// Hourly in-memory cache for products
interface ProductCacheEntry {
  data: WebBuilderProduct[];
  expiresAt: number; // Unix timestamp in seconds
}
let productCache: ProductCacheEntry | null = null;

// ==========================================
// Types
// ==========================================

export interface WebBuilderBalance {
  available_cents: number;
  reserved_cents: number;
}

export interface WebBuilderProduct {
  id: string; // Used unchanged as supplierProductCode
  name: string;
  game?: string;
  region?: string;
  regions?: string[];
  price_cents: number; // Reseller price in integer USD cents
  currency: string; // e.g. "USD"
  orderable: boolean;
  status?: string;
  metadata?: Record<string, unknown>;
}

/** Reject incomplete or malformed snapshots before any availability cleanup. */
export function normalizeWebBuilderProducts(payload: unknown): WebBuilderProduct[] {
  const envelope = payload && typeof payload === "object" && !Array.isArray(payload)
    ? payload as Record<string, unknown> : null;
  if (envelope?.success === false || envelope?.status === "error") {
    throw new WebBuilderProtocolError("WebBuilder returned an unsuccessful catalogue response.");
  }
  const list = Array.isArray(payload) ? payload : envelope?.products ?? envelope?.data;
  if (!Array.isArray(list)) throw new WebBuilderProtocolError("WebBuilder products are missing.");
  if (envelope?.has_more === true || (typeof envelope?.total === "number" && envelope.total !== list.length)) {
    throw new WebBuilderProtocolError("WebBuilder returned an incomplete catalogue.");
  }
  const ids = new Set<string>();
  return list.map(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new WebBuilderProtocolError("WebBuilder returned an invalid product.");
    const product = value as WebBuilderProduct;
    if (typeof product.id !== "string" || !product.id.trim() || ids.has(product.id.trim()) ||
      typeof product.name !== "string" || !product.name.trim() ||
      !Number.isSafeInteger(product.price_cents) || product.price_cents < 0 ||
      typeof product.currency !== "string" || !/^[A-Z]{3}$/.test(product.currency) ||
      typeof product.orderable !== "boolean" ||
      (product.game !== undefined && typeof product.game !== "string") ||
      (product.regions !== undefined && (!Array.isArray(product.regions) || product.regions.some(region => typeof region !== "string")))) {
      throw new WebBuilderProtocolError("WebBuilder returned an invalid product, price or duplicate ID.");
    }
    ids.add(product.id.trim());
    return { ...product, id: product.id.trim(), name: product.name.trim() };
  });
}

export function isWebBuilderProductAvailable(product: WebBuilderProduct): boolean {
  return product.orderable === true && product.currency === "USD" && product.price_cents > 0 &&
    !["inactive", "disabled", "unavailable", "paused", "deleted"].includes(String(product.status || "").toLowerCase());
}

export interface WebBuilderPlayerCheckRequest {
  product_id: string;
  player_id: string;
  zone_id?: string;
}

export interface WebBuilderPlayerCheckResponse {
  success: boolean;
  username: string;
  region?: string;
  zone_name?: string;
  isInvalidId?: boolean;
  isUnavailable?: boolean;
  message?: string;
}

export type WebBuilderOrderStatus =
  | "queued"
  | "submitting"
  | "pending"
  | "succeeded"
  | "failed"
  | "manual_review";

export interface WebBuilderOrderPayload {
  product_id: string;
  player_id: string;
  zone_id?: string;
  reference?: string;
}

export interface WebBuilderOrderResponse {
  id: string;
  status: WebBuilderOrderStatus;
  product_id: string;
  player_id: string;
  zone_id?: string;
  reference?: string;
  price_cents?: number;
  created_at?: number;
  updated_at?: number;
  failure_reason?: string;
  is_duplicate?: boolean; // true if HTTP 200 was returned for existing order
}

export interface WebBuilderWebhookEvent {
  event_id: string;
  event: "order.succeeded" | "order.failed" | "order.manual_review" | string;
  timestamp: number;
  data: {
    order_id: string;
    reference?: string;
    status: WebBuilderOrderStatus;
    product_id?: string;
    player_id?: string;
    price_cents?: number;
    failure_reason?: string;
  };
}

// ==========================================
// Custom Error Hierarchy
// ==========================================

export class WebBuilderError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: string;

  constructor(message: string, status: number, code: string, detail?: string) {
    super(message);
    this.name = "WebBuilderError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

/** 401: Unauthorized - Stop and replace the API key */
export class WebBuilderAuthError extends WebBuilderError {
  constructor(detail?: string) {
    super("WebBuilder API authentication failed. Verify WEBBUILDER_API_KEY.", 401, "UNAUTHORIZED", detail);
    this.name = "WebBuilderAuthError";
  }
}

/** 403: Forbidden - Missing scope, suspended account, or spending limit */
export class WebBuilderForbiddenError extends WebBuilderError {
  constructor(detail?: string) {
    super("WebBuilder access forbidden: check permissions, account status, or spending limit.", 403, "FORBIDDEN", detail);
    this.name = "WebBuilderForbiddenError";
  }
}

/** 404: Not Found - Refresh products or verify player details */
export class WebBuilderNotFoundError extends WebBuilderError {
  constructor(detail?: string) {
    super("WebBuilder resource not found: product or player does not exist.", 404, "NOT_FOUND", detail);
    this.name = "WebBuilderNotFoundError";
  }
}

/** 400 / 422: Bad Request - Fix request; do not retry unchanged */
export class WebBuilderBadRequestError extends WebBuilderError {
  constructor(message: string, status = 400, detail?: string) {
    super(message, status, "BAD_REQUEST", detail);
    this.name = "WebBuilderBadRequestError";
  }
}

/** 409: Conflict - Insufficient balance, mapping error, or idempotency payload conflict */
export class WebBuilderConflictError extends WebBuilderError {
  constructor(detail?: string) {
    super("WebBuilder conflict: inspect detail for insufficient balance or idempotency collision.", 409, "CONFLICT", detail);
    this.name = "WebBuilderConflictError";
  }
}

/** 429: Rate Limit Exceeded - Respect Retry-After */
export class WebBuilderRateLimitError extends WebBuilderError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds = 1, detail?: string) {
    super(`WebBuilder rate limit exceeded. Retry after ${retryAfterSeconds}s.`, 429, "RATE_LIMITED", detail);
    this.name = "WebBuilderRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** 500, 502, 503, 504: Server Error - Safe to retry with backoff */
export class WebBuilderServerError extends WebBuilderError {
  constructor(status: number, detail?: string) {
    super(`WebBuilder server error (HTTP ${status}).`, status, "SERVER_ERROR", detail);
    this.name = "WebBuilderServerError";
  }
}

/** Connection or read timeout */
export class WebBuilderTimeoutError extends WebBuilderError {
  constructor(detail?: string) {
    super("WebBuilder request timed out.", 504, "TIMEOUT", detail);
    this.name = "WebBuilderTimeoutError";
  }
}

export class WebBuilderProtocolError extends WebBuilderError {
  constructor(message: string) {
    super(message, 502, "INVALID_RESPONSE");
    this.name = "WebBuilderProtocolError";
  }
}

// ==========================================
// Redacted Logging Helper
// ==========================================

function getApiKey(): string {
  const key = process.env.WEBBUILDER_API_KEY?.trim();
  if (!key) {
    throw new WebBuilderAuthError("Missing WEBBUILDER_API_KEY environment variable on server.");
  }
  return key;
}

function getBaseUrl(): string {
  return (process.env.WEBBUILDER_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function getTimeoutMs(): number {
  const configured = Number(process.env.WEBBUILDER_TIMEOUT_MS);
  return Number.isInteger(configured) && configured >= 100 && configured <= 60000
    ? configured
    : DEFAULT_TIMEOUT_MS;
}

function getRetryBaseDelayMs(): number {
  const configured = Number(process.env.WEBBUILDER_RETRY_BASE_DELAY_MS);
  return Number.isInteger(configured) && configured >= 0 && configured <= 10000
    ? configured
    : 1000;
}

function sanitizeSensitiveText(value: unknown): string {
  let text = String(value ?? "");
  for (const secret of [process.env.WEBBUILDER_API_KEY, process.env.WEBBUILDER_WEBHOOK_SECRET]) {
    if (secret) text = text.replaceAll(secret, "[REDACTED]");
  }
  return text.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]");
}

/**
 * Mask sensitive string for safe logging (never print full keys or secrets)
 */
export function maskSecret(str?: string): string {
  if (!str) return "[EMPTY]";
  if (str.length <= 6) return "***";
  return `${str.slice(0, 3)}***${str.slice(-3)}`;
}

/**
 * Mask player UID for audit logs
 */
export function maskPlayerUid(uid?: string): string {
  if (!uid) return "[EMPTY]";
  if (uid.length <= 4) return "***";
  return `${uid.slice(0, 2)}***${uid.slice(-2)}`;
}

/**
 * Redacted logging helper to guarantee sensitive credentials are never logged
 */
function logRedacted(level: "log" | "warn" | "error", message: string, meta?: Record<string, unknown>): void {
  const sanitizedMeta: Record<string, unknown> = {};
  if (meta) {
    for (const [k, v] of Object.entries(meta)) {
      const lower = k.toLowerCase();
      if (lower.includes("key") || lower.includes("secret") || lower.includes("token") || lower.includes("authorization") || lower.includes("bearer")) {
        sanitizedMeta[k] = "[REDACTED]";
      } else if (lower.includes("player") || lower.includes("userid") || lower.includes("uid")) {
        sanitizedMeta[k] = typeof v === "string" ? maskPlayerUid(sanitizeSensitiveText(v)) : v;
      } else {
        sanitizedMeta[k] = typeof v === "string" ? sanitizeSensitiveText(v) : v;
      }
    }
  }

  // Redact any accidental leakage of the actual API key string if present in message
  const cleanMessage = sanitizeSensitiveText(message);

  if (level === "error") {
    console.error(`[WebBuilder] ${cleanMessage}`, sanitizedMeta);
  } else if (level === "warn") {
    console.warn(`[WebBuilder] ${cleanMessage}`, sanitizedMeta);
  } else {
    console.log(`[WebBuilder] ${cleanMessage}`, sanitizedMeta);
  }
}

// ==========================================
// Idempotency Key Generator & Validation
// ==========================================

/**
 * Derives a stable Idempotency-Key from immutable local order ID.
 * Requirements: 8-100 ASCII letters, numbers, dot, underscore, colon, or hyphen.
 * Pattern: ^[A-Za-z0-9._:-]{8,100}$
 */
export function generateWebBuilderIdempotencyKey(localOrderId: string, prefix = "wb:"): string {
  const sanitized = String(localOrderId || "").trim().replace(/[^A-Za-z0-9._:-]/g, "-");
  let key = `${prefix.endsWith(":") ? prefix : prefix + ":"}${sanitized}`;
  if (key.length < 8) {
    key = `${key}-pad12345`.slice(0, 8);
  }
  if (key.length > 100) {
    key = key.slice(0, 100);
  }
  return key;
}

/**
 * Computes deterministic SHA-256 hash of order request payload for audit trail
 */
export function computeOrderRequestHash(payload: WebBuilderOrderPayload): string {
  const normalized = JSON.stringify({
    product_id: String(payload.product_id),
    player_id: String(payload.player_id),
    zone_id: payload.zone_id ? String(payload.zone_id) : undefined,
    reference: payload.reference ? String(payload.reference) : undefined,
  });
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

// ==========================================
// HTTP Client with Timeouts & Backoff
// ==========================================

interface RequestOptions {
  method?: string;
  path: string;
  body?: unknown;
  idempotencyKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
}

async function executeRequest<T>(options: RequestOptions): Promise<{ data: T; status: number }> {
  const apiKey = getApiKey();
  const baseUrl = getBaseUrl();
  const url = `${baseUrl}${options.path.startsWith("/") ? options.path : "/" + options.path}`;
  const method = options.method || "GET";

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    serializedBody = JSON.stringify(options.body);
    const bodyBytes = Buffer.byteLength(serializedBody, "utf8");
    if (bodyBytes > MAX_BODY_BYTES) {
      throw new WebBuilderBadRequestError(
        `Request payload exceeds 32 KiB limit (${bodyBytes} bytes).`,
        400
      );
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
  };
  if (serializedBody !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }

  let attempt = 0;
  const timeoutMs = options.timeoutMs ?? getTimeoutMs();
  const maxRetries = options.maxRetries ?? MAX_RETRIES;

  while (attempt <= maxRetries) {
    attempt++;

    // Compose abort signal with timeout
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: serializedBody,
        signal: combinedSignal,
        cache: "no-store",
      });
    } catch (err: unknown) {
      const isTimeout =
        (err instanceof Error && err.name === "TimeoutError") ||
        combinedSignal.aborted;

      if (attempt <= maxRetries && isTimeout) {
        // Backoff with jitter for timeouts
        const jitter = Math.floor(Math.random() * 200);
        const backoff = Math.min(getRetryBaseDelayMs() * Math.pow(2, attempt - 1), 4000) + jitter;
        logRedacted("warn", `Timeout connecting to ${options.path}, retrying in ${backoff}ms (attempt ${attempt}/${maxRetries})`);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        continue;
      }

      if (isTimeout) {
        throw new WebBuilderTimeoutError(`Request to ${options.path} timed out after ${timeoutMs}ms.`);
      }

      const msg = err instanceof Error ? err.message : String(err);
      if (attempt <= maxRetries) {
        const jitter = Math.floor(Math.random() * 200);
        const backoff = getRetryBaseDelayMs() + jitter;
        logRedacted("warn", `Network error connecting to ${options.path}: ${msg}. Retrying in ${backoff}ms`);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        continue;
      }
      throw new WebBuilderServerError(503, `Network error communicating with WebBuilder: ${msg}`);
    }

    // Success response handling
    if (response.ok) {
      const json = (await response.json().catch(() => ({}))) as T;
      return { data: json, status: response.status };
    }

    // Parse error response payload
    const errorBody = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const detail = (errorBody.detail || errorBody.message || errorBody.error || "") as string;

    // Error status code routing
    if (response.status === 401) {
      logRedacted("error", "401 Unauthorized from WebBuilder API. Replace WEBBUILDER_API_KEY.");
      throw new WebBuilderAuthError(detail);
    }

    if (response.status === 403) {
      logRedacted("error", "403 Forbidden from WebBuilder API. Check scopes or account spending limit.", { detail });
      throw new WebBuilderForbiddenError(detail);
    }

    if (response.status === 404) {
      logRedacted("warn", "404 Not Found from WebBuilder API.", { path: options.path, detail });
      throw new WebBuilderNotFoundError(detail);
    }

    if (response.status === 409) {
      logRedacted("warn", "409 Conflict from WebBuilder API.", { path: options.path, detail });
      throw new WebBuilderConflictError(detail);
    }

    if (response.status === 400 || response.status === 422) {
      logRedacted("warn", `HTTP ${response.status} Bad Request from WebBuilder API.`, { path: options.path, detail });
      throw new WebBuilderBadRequestError(detail || `Validation error (${response.status})`, response.status, detail);
    }

    if (response.status === 429) {
      // Respect Retry-After header with exponential backoff and jitter
      const retryAfterHeader = response.headers.get("retry-after");
      const retryAfterSeconds = retryAfterHeader ? Math.max(1, parseInt(retryAfterHeader, 10) || 1) : Math.pow(2, attempt);
      const jitterMs = Math.floor(Math.random() * 300);
      const waitMs = retryAfterSeconds * 1000 + jitterMs;

      logRedacted("warn", `429 Rate limited. Respecting Retry-After: ${retryAfterSeconds}s (waiting ${waitMs}ms)...`);
      if (attempt <= maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      throw new WebBuilderRateLimitError(retryAfterSeconds, detail);
    }

    if (response.status >= 500) {
      if (attempt <= maxRetries) {
        const jitter = Math.floor(Math.random() * 250);
        const backoff = Math.min(1000 * Math.pow(2, attempt - 1), 4000) + jitter;
        logRedacted("warn", `HTTP ${response.status} from WebBuilder. Retrying in ${backoff}ms (attempt ${attempt}/${maxRetries})...`);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        continue;
      }
      throw new WebBuilderServerError(response.status, detail);
    }

    throw new WebBuilderError(
      detail || `Unexpected HTTP error ${response.status} from WebBuilder`,
      response.status,
      "UNKNOWN_ERROR",
      detail
    );
  }

  throw new WebBuilderServerError(503, "Max retries exceeded communicating with WebBuilder.");
}

// ==========================================
// API Operations
// ==========================================

/**
 * Filter products specifically for Honor of Kings only.
 * Checks name, game, or tags matching "Honor of Kings" or "HoK".
 */
export function isHonorOfKingsProduct(prod: WebBuilderProduct): boolean {
  const name = (prod.name || "").toLowerCase();
  const game = (prod.game || "").toLowerCase();
  const id = (prod.id || "").toLowerCase();
  return (
    name.includes("honor of king") ||
    name.includes("hok") ||
    game.includes("honor of king") ||
    game.includes("hok") ||
    id.includes("hok") ||
    id.includes("honor-of-kings") ||
    id.includes("honor_of_kings")
  );
}

/** Keep only Free Fire products explicitly identified for KHSGMY/Cambodia. */
export function isFreeFireKhsgmyProduct(prod: WebBuilderProduct): boolean {
  const metadataLabels = Object.entries(prod.metadata || {}).flatMap(([key, value]) => {
    if (!/region|country|market|game/i.test(key)) return [];
    if (typeof value === "string") return [value];
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  });
  const sourceRegions = [prod.region, ...(Array.isArray(prod.regions) ? prod.regions : []), ...metadataLabels];
  const regionLabels = sourceRegions.filter(Boolean).map(value => String(value).toLowerCase());
  const identity = [prod.game, prod.name, prod.id, ...metadataLabels].filter(Boolean).join(" ").toLowerCase();
  const allLabels = [identity, ...regionLabels].join(" ");
  const isFreeFire = /free[\s_-]*fire|freefire/.test(identity);
  const isKhsgmy = /khsgmy/.test(allLabels);
  const isCambodia = [prod.game, ...regionLabels].some(region =>
    /cambodia|cambodian|khmer|(?:^|[^a-z])kh(?:$|[^a-z])/.test(String(region || ""))
  );
  const hasOtherRegion = [prod.game, prod.name, prod.id, ...sourceRegions]
    .filter(Boolean)
    .some(value => /\b(?:sgmy|global|thailand|indonesia|philippines|vietnam)\b/i.test(String(value)));

  return isFreeFire && (isKhsgmy || isCambodia) && !hasOtherRegion;
}

/**
 * Filter products specifically for Mobile Legends (MLBB).
 */
export function isMobileLegendsProduct(prod: WebBuilderProduct): boolean {
  const name = (prod.name || "").toLowerCase();
  const game = (prod.game || "").toLowerCase();
  const id = (prod.id || "").toLowerCase();
  return (
    game.includes("mobile legends") ||
    game.includes("mlbb") ||
    name.includes("mobile legends") ||
    name.includes("mlbb") ||
    id.includes("mlbb")
  );
}

/**
 * Synchronize published products from WebBuilder.
 * Refresh at least hourly. Caches in-memory to prevent rate limit violations.
 */
export async function getWebBuilderProducts(options?: {
  forceRefresh?: boolean;
  honorOfKingsOnly?: boolean;
  gameCode?: string;
}): Promise<WebBuilderProduct[]> {
  const now = Math.floor(Date.now() / 1000);

  // Fetch or use cached products
  let rawList: WebBuilderProduct[] = [];
  if (!options?.forceRefresh && productCache && productCache.expiresAt > now) {
    rawList = productCache.data;
  } else {
    const res = await executeRequest<WebBuilderProduct[] | { products: WebBuilderProduct[]; data?: WebBuilderProduct[] }>({
      method: "GET",
      path: "/products",
    });

    rawList = normalizeWebBuilderProducts(res.data);

    // Update in-memory hourly cache (3600s TTL)
    productCache = {
      data: rawList,
      expiresAt: now + 3600,
    };

    logRedacted("log", `Fetched ${rawList.length} total products from WebBuilder /products (cached for 1h).`);
  }

  // Use the same regional mapping as sync; verification must not select a
  // cheaper package belonging to a different region.
  const targetCode = options?.gameCode?.toLowerCase().trim();
  if (targetCode) {
    const { WEBBUILDER_GAMES } = await import("./webbuilderCatalogue");
    const aliases: Record<string, string> = {
      "free-fire": "freefire_khsgmy", freefire: "freefire_khsgmy", ff: "freefire_khsgmy", khsgmy: "freefire_khsgmy",
      "mobile-legends": "mlbb", "honor-of-kings": "hok", "pubg-mobile": "pubgm", pubg: "pubgm",
      "blood-strike": "bloodstrike", "magic-chess-gogo": "magic_chess", "8-ball-pool": "8ballpool", tg: "telegram",
    };
    const code = aliases[targetCode] || targetCode;
    const game = WEBBUILDER_GAMES.find(game => game.code === code || game.slug === code);
    return game ? rawList.filter(game.filter) : [];
  }

  if (options?.honorOfKingsOnly === false) {
    return rawList;
  }

  if (options?.honorOfKingsOnly === true) {
    return rawList.filter(isHonorOfKingsProduct);
  }

  return rawList;
}

/**
 * Read balance: available_cents and reserved_cents
 */
export async function getWebBuilderBalance(): Promise<WebBuilderBalance> {
  const res = await executeRequest<WebBuilderBalance | { data: WebBuilderBalance }>({
    method: "GET",
    path: "/balance",
  });

  const outer = res.data as Record<string, unknown>;
  const payload = outer && typeof outer.data === "object" && outer.data !== null
    ? outer.data as Record<string, unknown>
    : outer;
  const available = payload?.available_cents;
  const reserved = payload?.reserved_cents;
  if (
    !Number.isSafeInteger(available) || (available as number) < 0 ||
    !Number.isSafeInteger(reserved) || (reserved as number) < 0
  ) {
    throw new Error("WebBuilder returned an invalid balance response.");
  }
  return { available_cents: available as number, reserved_cents: reserved as number };
}

/**
 * Check Free Fire, MLBB, or Honor of Kings player info before payment
 * Sends product_id, player_id, and zone_id when required.
 * Returns verified username, detected_region, and status.
 */
export async function checkWebBuilderPlayer(
  productId: string,
  playerId: string,
  zoneId?: string,
  signal?: AbortSignal
): Promise<WebBuilderPlayerCheckResponse> {
  try {
    const res = await executeRequest<{
      found?: boolean;
      username?: string;
      player_name?: string;
      region?: string;
      detected_region?: string;
      zone_name?: string;
      valid?: boolean;
      message?: string;
    }>({
      method: "POST",
      path: "/players/check",
      body: {
        product_id: productId,
        player_id: playerId,
        zone_id: zoneId || undefined,
      },
      maxRetries: 0,
      signal,
    });

    const envelope = res.data as typeof res.data & { data?: typeof res.data; success?: boolean };
    const player = envelope.data ?? envelope;
    const username = player.username || player.player_name || "";
    const region = player.detected_region || player.region || player.zone_name;

    if (envelope.success === false || player.found === false || (!username && player.valid === false)) {
      return {
        success: false,
        isInvalidId: true,
        username: "",
        message: player.message || "Player account not found. Please verify your Player ID.",
      };
    }

    return {
      success: true,
      username,
      region,
      zone_name: region,
      message: res.data.message,
    };
  } catch (err: unknown) {
    if (err instanceof WebBuilderNotFoundError || err instanceof WebBuilderBadRequestError) {
      return {
        success: false,
        isInvalidId: true,
        username: "",
        message: err.detail || err.message || "Invalid Player ID or Zone ID.",
      };
    }

    if (err instanceof WebBuilderTimeoutError || (err instanceof Error && err.name === "AbortError")) {
      return {
        success: false,
        isUnavailable: true,
        username: "",
        message: "Live player verification timed out. You may still proceed if your ID is correct.",
      };
    }

    const msg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      isUnavailable: true,
      username: "",
      message: msg || "Player verification service is temporarily busy.",
    };
  }
}

/**
 * Place an order with WebBuilder using exactly-once rules.
 * Uses a stable Idempotency-Key derived from immutable local order ID.
 * HTTP 201 means created; HTTP 200 means identical earlier order was returned.
 */
export async function createWebBuilderOrder(params: {
  localOrderId: string;
  productId: string;
  playerId: string;
  zoneId?: string;
  reference?: string;
}): Promise<WebBuilderOrderResponse> {
  const idempotencyKey = generateWebBuilderIdempotencyKey(params.localOrderId);
  const payload: WebBuilderOrderPayload = {
    product_id: params.productId,
    player_id: params.playerId,
    zone_id: params.zoneId || undefined,
    reference: params.reference || params.localOrderId,
  };

  logRedacted("log", `Submitting WebBuilder order with key ${idempotencyKey}`, {
    reference: payload.reference,
    productId: payload.product_id,
    playerId: payload.player_id,
  });

  const res = await executeRequest<WebBuilderOrderResponse | { order: WebBuilderOrderResponse; data?: WebBuilderOrderResponse }>({
    method: "POST",
    path: "/orders",
    body: payload,
    idempotencyKey,
  });

  const isDuplicate = res.status === 200;
  let orderData: WebBuilderOrderResponse;

  if ("id" in res.data && "status" in res.data) {
    orderData = res.data;
  } else if ("order" in res.data && typeof res.data.order === "object") {
    orderData = res.data.order;
  } else if ("data" in res.data && typeof res.data.data === "object" && res.data.data !== null) {
    orderData = res.data.data as WebBuilderOrderResponse;
  } else {
    throw new WebBuilderServerError(500, "Unexpected order response format from WebBuilder.");
  }

  return {
    ...orderData,
    is_duplicate: isDuplicate,
  };
}

/**
 * Get order by ID
 */
export async function getWebBuilderOrder(
  orderId: string,
  options?: Pick<RequestOptions, "timeoutMs" | "maxRetries">,
): Promise<WebBuilderOrderResponse> {
  const res = await executeRequest<WebBuilderOrderResponse | { order: WebBuilderOrderResponse; data?: WebBuilderOrderResponse }>({
    method: "GET",
    path: `/orders/${encodeURIComponent(orderId)}`,
    ...options,
  });

  if ("id" in res.data && "status" in res.data) {
    return res.data;
  }
  if ("order" in res.data && typeof res.data.order === "object") {
    return res.data.order;
  }
  if ("data" in res.data && typeof res.data.data === "object" && res.data.data !== null) {
    return res.data.data as WebBuilderOrderResponse;
  }

  throw new WebBuilderServerError(500, `Unexpected order response format for order ID ${orderId}`);
}

/**
 * Poll order status with exponential backoff: 2s, 4s, 8s, 15s until final.
 * Final statuses: 'succeeded', 'failed', 'manual_review'.
 * Intermediate: 'queued', 'submitting', 'pending'.
 */
export async function pollWebBuilderOrderUntilFinal(
  orderId: string,
  backoffScheduleMs = [2000, 4000, 8000, 15000]
): Promise<WebBuilderOrderResponse> {
  let currentOrder: WebBuilderOrderResponse | null = null;

  for (let i = 0; i < backoffScheduleMs.length; i++) {
    const delay = backoffScheduleMs[i];
    await new Promise((resolve) => setTimeout(resolve, delay));

    try {
      currentOrder = await getWebBuilderOrder(orderId);
      logRedacted("log", `Poll attempt ${i + 1}/${backoffScheduleMs.length} for ${orderId}: status is '${currentOrder.status}'`);

      if (
        currentOrder.status === "succeeded" ||
        currentOrder.status === "failed" ||
        currentOrder.status === "manual_review"
      ) {
        return currentOrder;
      }
    } catch (pollErr: unknown) {
      logRedacted("warn", `Polling check error on attempt ${i + 1}: ${pollErr instanceof Error ? pollErr.message : String(pollErr)}`);
    }
  }

  if (currentOrder) {
    return currentOrder;
  }

  // Final fetch attempt
  return getWebBuilderOrder(orderId);
}

// ==========================================
// Webhook Signature Verification
// ==========================================

export interface WebhookVerificationParams {
  rawBody: string | Buffer;
  signature: string;
  timestamp: string | number;
  signingSecret?: string;
  toleranceSeconds?: number;
}

/**
 * Verifies X-WebBuilder-Signature as HMAC-SHA256(signing_secret, timestamp + "." + raw_request_body)
 * Uses raw bytes and constant-time comparison (crypto.timingSafeEqual).
 * Validates timestamp freshness (default: 300 seconds / 5 minutes).
 */
export function verifyWebBuilderWebhookSignature(params: WebhookVerificationParams): boolean {
  const secret = params.signingSecret || process.env.WEBBUILDER_WEBHOOK_SECRET;
  if (!secret) {
    logRedacted("error", "Webhook verification failed: Missing WEBBUILDER_WEBHOOK_SECRET on server.");
    return false;
  }

  if (!params.signature || !params.timestamp || params.rawBody === undefined) {
    return false;
  }

  // 1. Freshness check: reject stale or future timestamps (Unix seconds)
  const timestampNum = typeof params.timestamp === "number" ? params.timestamp : parseInt(params.timestamp, 10);
  if (!Number.isFinite(timestampNum) || timestampNum <= 0) {
    return false;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? 300;
  if (Math.abs(nowSeconds - timestampNum) > tolerance) {
    logRedacted("warn", `Webhook signature rejected: timestamp difference (${Math.abs(nowSeconds - timestampNum)}s) exceeds ${tolerance}s tolerance.`);
    return false;
  }

  // 2. Compute expected HMAC-SHA256 over raw bytes: timestamp + "." + raw_body
  const rawBodyBytes = Buffer.isBuffer(params.rawBody)
    ? params.rawBody
    : Buffer.from(params.rawBody, "utf8");

  const prefixBytes = Buffer.from(`${timestampNum}.`, "utf8");
  const payloadToSign = Buffer.concat([prefixBytes, rawBodyBytes]);

  const expectedHmacHex = crypto
    .createHmac("sha256", secret)
    .update(payloadToSign)
    .digest("hex");

  // Clean incoming signature
  const cleanSignature = params.signature.trim().replace(/^sha256=/i, "");

  // 3. Constant-time comparison
  const expectedBuffer = Buffer.from(expectedHmacHex, "hex");
  let receivedBuffer: Buffer;
  try {
    receivedBuffer = Buffer.from(cleanSignature, "hex");
  } catch {
    return false;
  }

  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}
