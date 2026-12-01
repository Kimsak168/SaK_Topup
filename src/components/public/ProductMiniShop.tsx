"use client";

import { useMemo, useState } from "react";
import Image from "next/image";

export interface ProductMiniShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
  stock: string;
  available: boolean;
  manualDelivery: boolean;
  imageUrl: string;
  botUrl: string;
}

type Filter = "all" | "instant" | "manual" | "available";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All products" },
  { id: "instant", label: "Instant delivery" },
  { id: "manual", label: "Manual delivery" },
  { id: "available", label: "In stock" },
];

export function ProductMiniShop({ products }: { products: ProductMiniShopItem[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const filteredProducts = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return products.filter((product) => {
      const matchesQuery = !normalizedQuery || `${product.name} ${product.description}`.toLocaleLowerCase().includes(normalizedQuery);
      const matchesFilter =
        filter === "all" ||
        (filter === "instant" && !product.manualDelivery) ||
        (filter === "manual" && product.manualDelivery) ||
        (filter === "available" && product.available);
      return matchesQuery && matchesFilter;
    });
  }, [filter, products, query]);

  return (
    <main className="storefront-container storefront-catalogue-page">
      <section className="relative mb-6 overflow-hidden rounded-3xl border border-border bg-card p-5 text-card-foreground shadow-sm sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-pink-500/10 blur-3xl" />
        <div className="relative">
          <p className="storefront-eyebrow">ASURA DIGITAL SHOP</p>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Find your next product</h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
                Vouchers and digital products, delivered instantly or by our team. Secure checkout happens in Telegram.
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-background/70 px-4 py-3 text-right">
              <p className="text-2xl font-bold tabular-nums">{products.length}</p>
              <p className="text-xs text-muted-foreground">live products</p>
            </div>
          </div>

          <label className="mt-5 flex h-12 items-center gap-3 rounded-xl border border-border bg-background px-4 focus-within:ring-2 focus-within:ring-primary/30">
            <span aria-hidden="true" className="text-lg text-muted-foreground">⌕</span>
            <span className="sr-only">Search products</span>
            <input
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search products..."
            />
          </label>

          <div className="storefront-category-filters">
            {FILTERS.map((item) => (
              <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="storefront-catalogue-heading">
        <div>
          <h2>Shop products</h2>
          <p>Choose an item to see its live stock and checkout options.</p>
        </div>
        <span className="storefront-game-count">{filteredProducts.length} shown</span>
      </div>

      {filteredProducts.length ? (
        <ul className="grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {filteredProducts.map((product) => (
            <li key={product.id} className="group flex min-h-60 flex-col rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg sm:p-5">
              <div className="relative mb-4 grid h-40 place-items-center overflow-hidden rounded-xl bg-muted/50">
                {product.imageUrl ? (
                  <Image
                    src={product.imageUrl}
                    alt={product.name}
                    width={640}
                    height={360}
                    unoptimized
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <span className="text-4xl" aria-hidden="true">🛍️</span>
                )}
              </div>
              <div className="flex items-start justify-between gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-xl">
                  {product.manualDelivery ? "🤝" : "⚡"}
                </span>
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${product.available ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground"}`}>
                  {product.available ? "In stock" : "Out of stock"}
                </span>
              </div>

              <h3 className="mt-4 line-clamp-2 min-h-12 text-base font-bold leading-6">{product.name}</h3>
              {product.description ? (
                <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm leading-5 text-muted-foreground">{product.description}</p>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">Digital product from Asura Store.</p>
              )}

              <div className="mt-auto pt-5">
                <div className="mb-3 flex items-end justify-between gap-2">
                  <p className="text-xl font-extrabold tabular-nums">${product.price.toFixed(2)}</p>
                  <p className="text-right text-xs text-muted-foreground">
                    {product.available ? `${product.stock} available` : "Currently unavailable"}
                  </p>
                </div>
                {product.available ? (
                  <a
                    href={product.botUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Buy in Telegram <span aria-hidden="true">↗</span>
                  </a>
                ) : (
                  <div className="flex min-h-11 items-center justify-center rounded-xl border border-border text-sm font-semibold text-muted-foreground">
                    Out of stock
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-card-foreground">
          <p className="text-lg font-bold">{products.length ? "No matching products" : "No products available right now"}</p>
          {products.length ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">Try a different search or filter.</p>
              <button className="mt-4 text-sm font-semibold text-primary underline" type="button" onClick={() => { setQuery(""); setFilter("all"); }}>
                Clear filters
              </button>
            </>
          ) : null}
        </div>
      )}

      <aside className="mt-6 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:flex sm:items-center sm:justify-between sm:gap-5 sm:p-5">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="text-xl">🔒</span>
          <div>
            <h2 className="text-sm font-bold">Secure Telegram checkout</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Your selected product opens directly in the Asura bot. Confirm the item there before paying.</p>
          </div>
        </div>
        <span className="mt-3 block shrink-0 text-xs font-semibold text-emerald-600 sm:mt-0">⚡ Instant · 🤝 Admin delivery</span>
      </aside>
    </main>
  );
}
