/**
 * LaraStock API client
 * Connection code is read from LARASTOCK_CONNECTION_CODE env variable.
 * The key is NEVER hardcoded — always decoded at runtime.
 */

import { connectDB } from "@/lib/mongodb";
import { LarastockCatalogSnapshot } from "@/models/LarastockCatalogSnapshot";
import { LarastockPriceOverride } from "@/models/LarastockPriceOverride";
import { Setting } from "@/models/Setting";
import { productBrandImageUrl } from "@/lib/productBrandImage";

export interface LarastockProduct {
  id: string;
  name_en: string;
  name_ar: string;
  desc_en: string;
  desc_ar: string;
  your_price: number | null;
  store_price: number | null;
  image_url?: string;
  image?: string;
  thumbnail_url?: string;
  imageUrl?: string;
  supplier_price?: number;
  selling_price?: number | null;
  has_price_override?: boolean;
  stock: number | "unlimited";
  is_manual: boolean;
}

export interface PurchaseResult {
  success: boolean;
  status: "completed" | "pending_manual";
  codes?: string[];
  order_id?: string;
  total_price?: number;
  new_balance?: number;
  error?: string;
}

export interface LarastockOrder {
  id: string;
  product_id: string;
  status: string;
  codes?: string[];
  created_at?: string;
}

class LarastockNotModifiedError extends Error {
  constructor() {
    super("LaraStock returned HTTP 304 without catalogue data");
    this.name = "LarastockNotModifiedError";
  }
}

export interface LarastockCatalogueResult {
  products: LarastockProduct[];
  stale: boolean;
  fetchedAt: Date | null;
  defaultMarginPercent: number;
}

function retailPriceWithMarkup(cost: number, marginPercent: number): number {
  return Math.ceil((cost * (1 + marginPercent / 100) - 1e-9) * 100) / 100;
}

function decodeConnectionCode(raw: string): { apiKey: string; apiUrl: string } {
  const encoded = raw.startsWith("conn_") ? raw.slice(5) : raw;
  // Add padding
  const padded = encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
  let decoded: string;
  try {
    decoded = Buffer.from(padded, "base64").toString("utf-8");
  } catch {
    throw new Error("Invalid base64 in LARASTOCK_CONNECTION_CODE");
  }
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(decoded);
  } catch {
    throw new Error("Invalid JSON in LARASTOCK_CONNECTION_CODE");
  }
  if (!data.k || !data.u || typeof data.k !== "string" || typeof data.u !== "string") {
    throw new Error("LARASTOCK_CONNECTION_CODE missing 'k' or 'u' fields");
  }
  return {
    apiKey: data.k.trim(),
    apiUrl: (data.u as string).replace(/\/+$/, ""),
  };
}

function getCredentials(): { apiKey: string; apiUrl: string } {
  const code = process.env.LARASTOCK_CONNECTION_CODE?.trim();
  if (!code) throw new Error("LARASTOCK_CONNECTION_CODE is not configured");
  return decodeConnectionCode(code);
}

async function larastockRequest<T = Record<string, unknown>>(
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  timeoutMs = 15000
): Promise<T> {
  const { apiKey, apiUrl } = getCredentials();
  const url = `${apiUrl}${path.startsWith("/") ? path : `/${path}`}`;

  const requestInit: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "X-API-Key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
      // Ask the supplier and any intermediary caches for a fresh response.
      "Cache-Control": "no-cache, no-store",
      Pragma: "no-cache",
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  };

  const res = await fetch(url, requestInit);
  if (res.status === 304) {
    throw new LarastockNotModifiedError();
  }

  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error(`LaraStock API returned non-JSON (HTTP ${res.status})`);
  }

  if (data.error) throw new Error(String(data.error));
  if (!res.ok) throw new Error(`LaraStock API error: HTTP ${res.status}`);
  return data as T;
}

/** Fetch products and use the last saved catalogue when LaraStock cannot be reached. */
export async function fetchLarastockCatalogue(): Promise<LarastockCatalogueResult> {
  await connectDB();

  let valid: LarastockProduct[];
  let stale = false;
  let fetchedAt: Date | null = null;
  try {
    const data = await larastockRequest<{ products: LarastockProduct[] }>("GET", "/products");
    const list: LarastockProduct[] = Array.isArray(data.products) ? data.products : [];
    valid = list.filter((product) => supplierProductPrice(product) > 0);
    if (valid.length) {
      fetchedAt = new Date();
      await LarastockCatalogSnapshot.findOneAndUpdate(
        { _id: "current" },
        { $set: { products: valid, fetchedAt } },
        { upsert: true, returnDocument: "after" }
      );
    }
  } catch (error) {
    const snapshot = await LarastockCatalogSnapshot.findById("current")
      .select("products fetchedAt")
      .lean();
    if (!snapshot || !Array.isArray(snapshot.products) || snapshot.products.length === 0) {
      throw error;
    }
    valid = snapshot.products as LarastockProduct[];
    stale = true;
    fetchedAt = snapshot.fetchedAt;
    console.warn(
      `[LaraStock] Using the saved catalogue after a supplier refresh failure (${error instanceof Error ? error.name : "UnknownError"}).`,
    );
  }

  const defaultMarginPercent = await getLarastockDefaultMarginPercent();
  return {
    products: await applyCurrentLarastockOverrides(valid, defaultMarginPercent),
    stale,
    fetchedAt,
    defaultMarginPercent,
  };
}

/** Re-read admin overrides without making another supplier request. */
export async function applyCurrentLarastockOverrides(
  products: LarastockProduct[],
  marginPercent?: number,
): Promise<LarastockProduct[]> {
  await connectDB();
  const defaultMarginPercent = marginPercent ?? await getLarastockDefaultMarginPercent();
  if (!products.length) return [];

  const overrides = await LarastockPriceOverride.find({ _id: { $in: products.map((product) => product.id) } })
    .select("_id sellingPrice imageUrl")
    .lean();
  const overrideById = new Map(overrides.map((override) => [override._id, override]));

  return products.map((product) => {
    const supplierPrice = supplierProductPrice(product);
    const override = overrideById.get(product.id);
    return {
      ...product,
      supplier_price: supplierPrice,
      selling_price: override?.sellingPrice ?? retailPriceWithMarkup(supplierPrice, defaultMarginPercent),
      has_price_override: typeof override?.sellingPrice === "number",
      imageUrl: safeProductImageUrl(
        override?.imageUrl ||
        product.image_url ||
        product.image ||
        product.thumbnail_url ||
        productBrandImageUrl(productDisplayName(product))
      ),
    };
  });
}

async function getLarastockDefaultMarginPercent(): Promise<number> {
  const setting = await Setting.findOne({ key: "general" }).select("defaultMarginPercent").lean();
  const configuredMargin = Number(setting?.defaultMarginPercent);
  return Number.isFinite(configuredMargin) && configuredMargin >= 0
    ? Math.min(configuredMargin, 100)
    : 10;
}

/** Fetch all available products. */
export async function fetchLarastockProducts(): Promise<LarastockProduct[]> {
  return (await fetchLarastockCatalogue()).products;
}

/** Purchase a product */
export async function purchaseLarastock(
  productId: string,
  qty: number,
  buyerInfo: string
): Promise<PurchaseResult> {
  const data = await larastockRequest<PurchaseResult>("POST", "/purchase", {
    product_id: productId,
    qty,
    buyer_info: buyerInfo,
  });
  return data;
}

/** Get reseller account balance */
export async function getLarastockBalance(): Promise<number | null> {
  try {
    const data = await larastockRequest<{ balance?: number }>("GET", "/balance");
    return typeof data.balance === "number" ? data.balance : null;
  } catch {
    return null;
  }
}

/** Get a single order by ID (for polling manual orders) */
export async function getLarastockOrder(orderId: string): Promise<LarastockOrder | null> {
  try {
    const safe = encodeURIComponent(orderId);
    const data = await larastockRequest<Record<string, unknown>>("GET", `/order/${safe}`, undefined, 8000);
    const responseData = data.data && typeof data.data === "object" ? data.data as Record<string, unknown> : data;
    const nested = responseData.order && typeof responseData.order === "object"
      ? responseData.order as Record<string, unknown>
      : null;
    const target = nested ?? responseData;
    if (!target || typeof target.status !== "string") return null;
    return {
      id: String(target.id || target.order_id || orderId),
      product_id: String(target.product_id || ""),
      status: String(target.status),
      codes: Array.isArray(target.codes) ? target.codes.map(String) : [],
      created_at: typeof target.created_at === "string" ? target.created_at : undefined,
    };
  } catch {
    return null;
  }
}

/** Helpers */
export function productDisplayName(p: LarastockProduct): string {
  return (p.name_en || p.name_ar || "Product").trim() || "Product";
}

export function productPrice(p: LarastockProduct): number {
  return Number(p.selling_price ?? p.supplier_price ?? p.your_price ?? p.store_price ?? 0);
}

export function supplierProductPrice(p: LarastockProduct): number {
  return Number(p.your_price ?? p.store_price ?? 0);
}

function safeProductImageUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const image = value.trim();
  if (image.startsWith("/") && !image.startsWith("//")) return image;
  try {
    const url = new URL(image);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
}

export function isProductInStock(p: LarastockProduct): boolean {
  return (
    p.stock === "unlimited" ||
    (typeof p.stock === "number" && !isNaN(p.stock) && p.stock > 0)
  );
}

export function formatStock(p: LarastockProduct): string {
  if (p.stock === "unlimited") return "∞ Unlimited";
  if (typeof p.stock === "number" && p.stock > 0) return `${p.stock}`;
  return "Out of stock";
}
