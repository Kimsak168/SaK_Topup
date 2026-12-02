"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { ImagePlus, Package, RefreshCw, Save, Search, Tag } from "lucide-react";

interface AdminDigitalProduct {
  id: string;
  name: string;
  description: string;
  supplierCost: number;
  sellingPrice: number;
  hasOverride: boolean;
  stock: string;
  available: boolean;
  manualDelivery: boolean;
  imageUrl: string;
}

const money = (value: number) => `$${value.toFixed(2)}`;

export default function AdminDigitalProductsPage() {
  const [products, setProducts] = useState<AdminDigitalProduct[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [catalogueSnapshotAt, setCatalogueSnapshotAt] = useState<string | null>(null);
  const [defaultMarginPercent, setDefaultMarginPercent] = useState(10);
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/admin/products", { cache: "no-store" });
      const data = await response.json() as { success?: boolean; products?: AdminDigitalProduct[]; error?: string; catalogueStale?: boolean; catalogueFetchedAt?: string | null; defaultMarginPercent?: number };
      if (!response.ok || !data.success || !Array.isArray(data.products)) {
        throw new Error(data.error || "Could not load digital products.");
      }
      setProducts(data.products);
      setDefaultMarginPercent(typeof data.defaultMarginPercent === "number" ? data.defaultMarginPercent : 10);
      setCatalogueSnapshotAt(data.catalogueStale && data.catalogueFetchedAt ? data.catalogueFetchedAt : null);
      setPrices(Object.fromEntries(data.products.map((product) => [product.id, product.hasOverride ? product.sellingPrice.toFixed(2) : ""])));
      setImageUrls(Object.fromEntries(data.products.map((product) => [product.id, product.imageUrl || ""])));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load digital products.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadProducts(); }, [loadProducts]);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return products.filter((product) => !query || `${product.name} ${product.description}`.toLocaleLowerCase().includes(query));
  }, [products, search]);
  const customPriceCount = useMemo(() => products.filter((product) => product.hasOverride).length, [products]);

  const savePrice = async (product: AdminDigitalProduct) => {
    const value = prices[product.id]?.trim() || "";
    if (!value) {
      toast.error("Enter a selling price first.");
      return;
    }
    const sellingPrice = Number(value);
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      toast.error("Enter a selling price above zero.");
      return;
    }

    setSavingId(product.id);
    try {
      const response = await fetch("/api/admin/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: product.id, sellingPrice }),
      });
      const data = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !data.success) throw new Error(data.error || "Could not save price.");
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, sellingPrice: Math.round(sellingPrice * 100) / 100, hasOverride: true } : item));
      setPrices((current) => ({ ...current, [product.id]: (Math.round(sellingPrice * 100) / 100).toFixed(2) }));
      toast.success("Selling price saved. This price is used on the store and in Telegram.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save price.");
    } finally {
      setSavingId(null);
    }
  };

  const resetPrice = async (product: AdminDigitalProduct) => {
    setSavingId(product.id);
    try {
      const response = await fetch("/api/admin/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: product.id, sellingPrice: null }),
      });
      const data = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !data.success) throw new Error(data.error || "Could not reset price.");
      const defaultPrice = Math.ceil((product.supplierCost * (1 + defaultMarginPercent / 100) - 1e-9) * 100) / 100;
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, sellingPrice: defaultPrice, hasOverride: false } : item));
      setPrices((current) => ({ ...current, [product.id]: "" }));
      toast.success("Price reset to the default reseller price.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not reset price.");
    } finally {
      setSavingId(null);
    }
  };

  const saveImage = async (product: AdminDigitalProduct) => {
    setSavingId(product.id);
    try {
      const response = await fetch("/api/admin/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: product.id, imageUrl: imageUrls[product.id] || "" }),
      });
      const data = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !data.success) throw new Error(data.error || "Could not save product image.");
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, imageUrl: imageUrls[product.id] || "" } : item));
      toast.success("Product image saved.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save product image.");
    } finally {
      setSavingId(null);
    }
  };

  return (
    <main className="admin-page">
      <header className="admin-page-heading">
        <div>
          <p className="admin-eyebrow">Catalogue &amp; sales</p>
          <h1>Digital Products &amp; Pricing</h1>
          <p className="admin-page-description">Manage customer prices and product images for the store and Telegram.</p>
          <p className="mt-1 text-xs text-slate-500">Default markup: {defaultMarginPercent}% · Custom prices override the default.</p>
        </div>
        <button type="button" onClick={() => void loadProducts()} disabled={loading} className="admin-button admin-button-secondary">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh products
        </button>
      </header>

      <section className="admin-panel overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-4 py-4 dark:border-slate-800 sm:px-5">
          <div className="relative min-w-[240px] flex-1 sm:max-w-lg">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by product name" className="admin-input w-full" style={{ paddingLeft: "2.5rem" }} aria-label="Search digital products" />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-white">{filteredProducts.length}</strong> {search.trim() ? "matching products" : "products"}
            </span>
            <span className="rounded-full border border-pink-200 bg-pink-50 px-3 py-1.5 text-pink-800 dark:border-pink-900/60 dark:bg-pink-950/30 dark:text-pink-200">
              {customPriceCount} custom {customPriceCount === 1 ? "price" : "prices"}
            </span>
          </div>
        </div>

        {loading ? <div className="py-12 text-center text-sm text-slate-500">Loading LaraStock products…</div> : null}
        {!loading && loadError ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-semibold">The product list could not be loaded.</p>
            <p className="mt-1">{loadError}</p>
          </div>
        ) : null}
        {!loading && !loadError && catalogueSnapshotAt ? (
          <div role="status" className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200 sm:mx-5">
            <span className="font-semibold">Saved catalogue in use.</span>
            <span>LaraStock returned an empty 304 response. This saved list was last refreshed {new Date(catalogueSnapshotAt).toLocaleString()}, so stock and supplier costs may be outdated.</span>
          </div>
        ) : null}
        {!loading && !loadError && filteredProducts.length === 0 ? <div className="py-12 text-center text-sm text-slate-500">No products match this search.</div> : null}

        {!loading && !loadError && filteredProducts.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[37%]" />
                <col className="w-[11%]" />
                <col className="w-[17%]" />
                <col className="w-[11%]" />
                <col className="w-[8%]" />
                <col className="w-[16%]" />
              </colgroup>
              <thead className="bg-slate-50/80 dark:bg-slate-900/30">
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800">
                  <th scope="col" className="px-4 py-3 sm:px-5">Product</th>
                  <th scope="col" className="px-2 py-3">Supplier cost</th>
                  <th scope="col" className="px-2 py-3">Customer price</th>
                  <th scope="col" className="px-2 py-3">Gross margin</th>
                  <th scope="col" className="px-2 py-3">Stock</th>
                  <th scope="col" className="px-4 py-3 text-right sm:px-5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const proposed = Number(prices[product.id]);
                  const validPrice = Number.isFinite(proposed) && proposed > 0;
                  const margin = validPrice ? proposed - product.supplierCost : product.sellingPrice - product.supplierCost;
                  return (
                    <tr key={product.id} className="border-b border-slate-100 align-middle transition-colors hover:bg-slate-50/70 dark:border-slate-800/70 dark:hover:bg-slate-800/20">
                      <td className="px-4 py-3.5 sm:px-5">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-white">
                            {product.imageUrl ? (
                              <Image src={product.imageUrl} alt="" width={44} height={44} unoptimized className="h-full w-full object-contain" />
                            ) : <Package className="h-5 w-5 text-slate-400" aria-hidden="true" />}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-900 dark:text-white" title={product.name}>{product.name}</p>
                            <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${product.manualDelivery ? "bg-amber-100 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300"}`}>
                              {product.manualDelivery ? "Manual delivery" : "Instant delivery"}
                            </span>
                          </div>
                        </div>
                        <details className="group mt-2 pl-14">
                          <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-300">
                            <ImagePlus className="h-3.5 w-3.5" /> Edit image
                          </summary>
                          <div className="mt-2 flex max-w-xl items-end gap-2">
                            <label className="min-w-0 flex-1">
                              <span className="mb-1 block text-[11px] font-medium text-slate-500">Product image URL (HTTPS)</span>
                              <input
                                type="url"
                                value={imageUrls[product.id] ?? ""}
                                onChange={(event) => setImageUrls((current) => ({ ...current, [product.id]: event.target.value }))}
                                placeholder="https://example.com/product-image.png"
                                className="admin-input w-full"
                                aria-label={`Image URL for ${product.name}`}
                              />
                            </label>
                            <button type="button" disabled={savingId === product.id} onClick={() => void saveImage(product)} className="admin-button admin-button-secondary shrink-0">
                              <Save className="h-3.5 w-3.5" /> Save image
                            </button>
                          </div>
                        </details>
                      </td>
                      <td className="whitespace-nowrap px-2 py-3.5 font-medium tabular-nums text-slate-600 dark:text-slate-300">{money(product.supplierCost)}</td>
                      <td className="px-2 py-3.5">
                        <div className="max-w-[190px] space-y-1.5">
                          <label className="flex items-center">
                            <span className="inline-flex h-[2.35rem] items-center rounded-l-lg border border-r-0 border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/70">$</span>
                            <input type="number" min="0.01" step="0.01" value={prices[product.id] ?? ""} onChange={(event) => setPrices((current) => ({ ...current, [product.id]: event.target.value }))} placeholder={product.sellingPrice.toFixed(2)} className="admin-input min-w-0 flex-1 rounded-l-none tabular-nums" aria-label={`Customer price for ${product.name}`} />
                          </label>
                          <p className="text-[10px] leading-4 text-slate-500 dark:text-slate-400">
                            {product.hasOverride ? "Custom price active" : `Default price · ${defaultMarginPercent}% markup`}
                          </p>
                        </div>
                      </td>
                      <td className={`whitespace-nowrap px-2 py-3.5 font-semibold tabular-nums ${margin < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                        {margin >= 0 ? "+" : "−"}{money(Math.abs(margin))}
                        {margin < 0 ? <span className="ml-1 text-[10px] font-medium">loss</span> : null}
                      </td>
                      <td className="px-2 py-3.5">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${product.available ? "bg-slate-100 text-slate-700 dark:bg-slate-700/50 dark:text-slate-200" : "bg-rose-100 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300"}`}>
                          {product.available ? product.stock : "Out of stock"}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 sm:px-5">
                        <div className="flex items-center justify-end gap-2">
                          <button type="button" disabled={savingId === product.id} onClick={() => void savePrice(product)} className="admin-button admin-button-primary min-h-9 min-w-[112px] whitespace-nowrap px-3">
                            <Save className="h-3.5 w-3.5" /> Save price
                          </button>
                          {product.hasOverride ? <button type="button" disabled={savingId === product.id} onClick={() => void resetPrice(product)} className="px-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white">Reset</button> : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="flex items-start gap-2 border-t border-slate-200 pt-3 text-xs leading-5 text-slate-500 dark:border-slate-800">
          <Tag className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Supplier cost is private to admins. Gross margin is customer price minus supplier cost, before payment fees. A blank customer price uses the default reseller markup from Admin Settings.
        </p>
      </section>
    </main>
  );
}
