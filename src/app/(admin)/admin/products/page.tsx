"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { RefreshCw, Save, Search, Tag } from "lucide-react";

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
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/admin/products", { cache: "no-store" });
      const data = await response.json() as { success?: boolean; products?: AdminDigitalProduct[]; error?: string };
      if (!response.ok || !data.success || !Array.isArray(data.products)) {
        throw new Error(data.error || "Could not load digital products.");
      }
      setProducts(data.products);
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
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, sellingPrice: item.supplierCost, hasOverride: false } : item));
      setPrices((current) => ({ ...current, [product.id]: "" }));
      toast.success("Price reset to LaraStock's supplier price.");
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
    <main className="admin-page space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-500">Catalogue &amp; sales</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">Digital Products &amp; Pricing</h1>
          <p className="mt-1 text-sm text-slate-500">Set the customer price for LaraStock products. The saved price is used on the website and in Telegram.</p>
        </div>
        <button type="button" onClick={() => void loadProducts()} disabled={loading} className="admin-button admin-button-secondary">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </header>

      <section className="admin-panel space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[220px] flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products" className="admin-input w-full pl-9" />
          </div>
          <span className="text-xs text-slate-500">{filteredProducts.length} products</span>
        </div>

        {loading ? <div className="py-12 text-center text-sm text-slate-500">Loading LaraStock products…</div> : null}
        {!loading && loadError ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-semibold">The product list could not be loaded.</p>
            <p className="mt-1">{loadError}</p>
          </div>
        ) : null}
        {!loading && !loadError && filteredProducts.length === 0 ? <div className="py-12 text-center text-sm text-slate-500">No products match this search.</div> : null}

        {!loading && !loadError && filteredProducts.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[940px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800">
                  <th className="py-3 pr-4">Product</th>
                  <th className="py-3 pr-4">Supplier cost</th>
                  <th className="py-3 pr-4">Customer price</th>
                  <th className="py-3 pr-4">Gross margin</th>
                  <th className="py-3 pr-4">Stock</th>
                  <th className="py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const proposed = Number(prices[product.id]);
                  const validPrice = Number.isFinite(proposed) && proposed > 0;
                  const margin = validPrice ? proposed - product.supplierCost : product.sellingPrice - product.supplierCost;
                  return (
                    <tr key={product.id} className="border-b border-slate-100 align-middle dark:border-slate-800/70">
                      <td className="py-4 pr-4">
                        {product.imageUrl ? (
                          <Image src={product.imageUrl} alt="" width={96} height={64} unoptimized className="mb-2 h-16 w-24 rounded-lg border border-slate-200 object-contain dark:border-slate-800" />
                        ) : null}
                        <p className="font-semibold text-slate-900 dark:text-white">{product.name}</p>
                        <p className="mt-1 text-xs text-slate-500">{product.manualDelivery ? "Manual delivery" : "Instant delivery"}</p>
                        <label className="mt-3 block max-w-sm">
                          <span className="text-xs font-medium text-slate-500">Product image URL (HTTPS)</span>
                          <input
                            type="url"
                            value={imageUrls[product.id] ?? ""}
                            onChange={(event) => setImageUrls((current) => ({ ...current, [product.id]: event.target.value }))}
                            placeholder="https://..."
                            className="admin-input mt-1 w-full"
                            aria-label={`Image URL for ${product.name}`}
                          />
                          <button type="button" disabled={savingId === product.id} onClick={() => void saveImage(product)} className="mt-2 text-xs font-semibold text-primary hover:underline">
                            Save image
                          </button>
                        </label>
                      </td>
                      <td className="py-4 pr-4 tabular-nums">{money(product.supplierCost)}</td>
                      <td className="py-4 pr-4">
                        <label className="relative block max-w-36">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">$</span>
                          <input type="number" min="0.01" step="0.01" value={prices[product.id] ?? ""} onChange={(event) => setPrices((current) => ({ ...current, [product.id]: event.target.value }))} placeholder={product.sellingPrice.toFixed(2)} className="admin-input w-full pl-7" aria-label={`Customer price for ${product.name}`} />
                        </label>
                      </td>
                      <td className={`py-4 pr-4 font-semibold tabular-nums ${margin < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                        {margin >= 0 ? "+" : ""}{money(margin)}
                        {margin < 0 ? <span className="ml-1 text-xs">loss</span> : null}
                      </td>
                      <td className="py-4 pr-4">{product.available ? product.stock : "Out of stock"}</td>
                      <td className="py-4">
                        <div className="flex items-center gap-2">
                          <button type="button" disabled={savingId === product.id} onClick={() => void savePrice(product)} className="admin-button admin-button-primary">
                            <Save className="h-3.5 w-3.5" /> Save
                          </button>
                          {product.hasOverride ? <button type="button" disabled={savingId === product.id} onClick={() => void resetPrice(product)} className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white">Reset</button> : null}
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
          Supplier cost is private to admins. Gross margin is customer price minus supplier cost, before payment fees. A blank customer price uses LaraStock’s supplier price.
        </p>
      </section>
    </main>
  );
}
