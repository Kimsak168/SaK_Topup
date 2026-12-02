"use client";

import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { ArrowDownWideNarrow, ArrowUpRight, Handshake, PackageCheck, Search, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { useTelegramMiniApp } from "@/components/TelegramMiniAppProvider";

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
type Sort = "featured" | "price-low" | "price-high";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All products" },
  { id: "instant", label: "Instant delivery" },
  { id: "manual", label: "Manual delivery" },
  { id: "available", label: "In stock" },
];

export function ProductMiniShop({
  products,
  catalogueStale = false,
  embedded = false,
}: {
  products: ProductMiniShopItem[];
  catalogueStale?: boolean;
  embedded?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("featured");
  const [page, setPage] = useState(0);
  const productListStart = useRef<HTMLDivElement>(null);
  const { isTelegramMiniApp } = useTelegramMiniApp();

  const openBotCheckout = (event: MouseEvent<HTMLAnchorElement>, botUrl: string) => {
    const webApp = typeof window !== "undefined" ? window.Telegram?.WebApp : undefined;
    if (webApp?.openTelegramLink && (isTelegramMiniApp || webApp.initData)) {
      event.preventDefault();
      webApp.openTelegramLink(botUrl);
    }
  };

  const filteredProducts = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const matching = products.filter((product) => {
      const matchesQuery = !normalizedQuery || `${product.name} ${product.description}`.toLocaleLowerCase().includes(normalizedQuery);
      const matchesFilter =
        filter === "all" ||
        (filter === "instant" && !product.manualDelivery) ||
        (filter === "manual" && product.manualDelivery) ||
        (filter === "available" && product.available);
      return matchesQuery && matchesFilter;
    });

    if (sort === "price-low") return [...matching].sort((a, b) => a.price - b.price);
    if (sort === "price-high") return [...matching].sort((a, b) => b.price - a.price);
    return matching;
  }, [filter, products, query, sort]);

  const pageSize = embedded ? 2 : filteredProducts.length || 1;
  const pageCount = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleProducts = useMemo(
    () => filteredProducts.slice(currentPage * pageSize, (currentPage + 1) * pageSize),
    [currentPage, filteredProducts, pageSize],
  );

  useEffect(() => {
    if (!embedded || currentPage === 0) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    productListStart.current?.scrollIntoView({ behavior, block: "start" });
  }, [currentPage, embedded]);

  return (
    <main className={embedded
      ? "product-mini-shop product-mini-shop--embedded mx-auto min-h-[100dvh] w-full max-w-2xl px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 text-white sm:px-5 sm:pt-5"
      : "product-mini-shop storefront-container storefront-catalogue-page"}>
      <section className={`product-shop-hero relative isolate overflow-hidden border border-white/10 bg-[#190D1B] text-white shadow-2xl shadow-fuchsia-950/20 ${embedded ? "mb-5 rounded-3xl px-4 py-5 sm:px-6 sm:py-6" : "mb-7 rounded-[28px] px-5 py-6 sm:px-8 sm:py-9"}`}>
        <div className="relative">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="product-shop-eyebrow inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[10px] font-bold tracking-[0.17em] text-fuchsia-200">
              <Sparkles aria-hidden="true" className="size-3.5" /> DIGITAL PRODUCTS
            </p>
            <span className="product-shop-live inline-flex items-center gap-1.5 text-xs font-medium text-white/65">
              <PackageCheck aria-hidden="true" className="size-4 text-emerald-300" /> Live catalogue
            </span>
          </div>

          <div className={`grid grid-cols-1 items-end gap-5 ${embedded ? "" : "lg:grid-cols-[minmax(0,1fr)_minmax(360px,0.78fr)]"}`}>
            <div className="max-w-2xl">
              <h1 className={`font-extrabold tracking-tight ${embedded ? "text-2xl sm:text-4xl" : "text-3xl sm:text-5xl"}`}>Your digital shop</h1>
              <p className={`mt-2 max-w-xl leading-6 text-white/70 ${embedded ? "text-xs sm:text-sm" : "text-sm sm:mt-3 sm:text-base"}`}>
                Browse subscriptions, vouchers, and digital tools. Pick a product and finish checkout securely in Telegram.
              </p>
            </div>
            <div className="space-y-3">
              <div className="flex justify-end">
                <div className="product-shop-count flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-2.5 sm:px-4 sm:py-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-fuchsia-400/15 text-fuchsia-200">
                    <PackageCheck aria-hidden="true" className="size-5" />
                  </span>
                  <span>
                    <span className="block text-xl font-extrabold tabular-nums">{products.length}</span>
                    <span className="product-shop-count-label block text-[11px] text-white/55">products listed</span>
                  </span>
                </div>
              </div>
              <label className={`product-shop-search flex items-center gap-3 rounded-2xl border border-white/10 bg-black/25 px-4 transition focus-within:border-fuchsia-300/60 focus-within:ring-2 focus-within:ring-fuchsia-300/20 ${embedded ? "h-11" : "h-12"}`}>
                <Search aria-hidden="true" className="size-[18px] shrink-0 text-fuchsia-200" />
                <span className="sr-only">Search products</span>
                <input
                  className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
                  type="search"
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setPage(0); }}
                  placeholder="Search subscriptions, vouchers, and more"
                />
                <kbd className="hidden rounded-md border border-white/10 px-1.5 py-0.5 text-[10px] text-white/40 sm:inline">⌕</kbd>
              </label>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2" aria-label="Filter products">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                onClick={() => { setFilter(item.id); setPage(0); }}
                className={`min-h-9 rounded-full border px-3.5 text-xs font-semibold transition ${filter === item.id
                  ? "border-fuchsia-300/40 bg-fuchsia-300 text-[#261326]"
                  : "border-white/10 bg-white/[0.04] text-white/70 hover:border-white/25 hover:text-white"}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {catalogueStale ? (
        <div role="status" className={`mb-5 flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${embedded ? "border-amber-300/20 bg-amber-300/[0.08] text-amber-100" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          <PackageCheck aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${embedded ? "" : "text-amber-700"}`} />
          <p>Showing the latest saved catalogue while the supplier is unavailable. Stock and prices are confirmed in Telegram.</p>
        </div>
      ) : null}

      <div ref={productListStart} className="mb-4 flex scroll-mt-3 flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-[0.15em] text-fuchsia-300">EXPLORE THE CATALOGUE</p>
          <h2 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">Popular digital products</h2>
        </div>
        <label className="flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs text-white/65">
          <ArrowDownWideNarrow aria-hidden="true" className="size-4" />
          <span className="sr-only">Sort products</span>
          <select
            className="max-w-32 bg-transparent text-xs text-white outline-none [&>option]:bg-[#190D1B]"
            value={sort}
            onChange={(event) => { setSort(event.target.value as Sort); setPage(0); }}
            aria-label="Sort products"
          >
            <option value="featured">Featured</option>
            <option value="price-low">Price: low to high</option>
            <option value="price-high">Price: high to low</option>
          </select>
        </label>
      </div>

      <p className={`mb-4 text-xs ${embedded ? "text-white/60" : "text-slate-600"}`}>
        {embedded && filteredProducts.length
          ? `Showing ${currentPage * pageSize + 1}–${Math.min((currentPage + 1) * pageSize, filteredProducts.length)} of ${filteredProducts.length} products`
          : `Showing ${filteredProducts.length} of ${products.length} products`}
      </p>

      {filteredProducts.length ? (
        <ul className={`grid list-none p-0 ${embedded ? "grid-cols-2 gap-2.5" : "grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}`}>
          {visibleProducts.map((product, index) => (
            <li key={product.id} style={embedded ? { animationDelay: `${index * 90}ms` } : undefined} className={`product-shop-card group flex flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#1A111C] text-white shadow-lg shadow-black/10 transition duration-200 hover:-translate-y-1 hover:border-fuchsia-300/30 hover:shadow-xl hover:shadow-fuchsia-950/20 active:scale-[0.995] ${embedded ? "product-card-enter min-h-[290px] sm:min-h-[310px]" : "min-h-[365px] sm:min-h-[390px]"}`}>
              <div className={`relative m-2.5 mb-0 grid place-items-center overflow-hidden rounded-xl border border-white/[0.06] bg-gradient-to-br from-[#281A2B] to-[#151018] ${embedded ? "h-24 sm:h-28" : "h-40"}`}>
                {product.imageUrl ? (
                  product.imageUrl.startsWith("/images/products/brands/") ? (
                    <div className={`grid place-items-center rounded-2xl bg-white shadow-md shadow-black/15 transition duration-300 group-hover:scale-[1.04] ${embedded ? "size-16 p-2 sm:size-20 sm:p-3" : "size-28 p-4"}`}>
                      <Image src={product.imageUrl} alt={product.name} width={256} height={256} unoptimized className="h-full w-full object-contain" />
                    </div>
                  ) : (
                    <Image src={product.imageUrl} alt={product.name} width={640} height={360} unoptimized className="h-full w-full object-contain p-2 transition duration-300 group-hover:scale-[1.04]" />
                  )
                ) : (
                  <span className="grid size-14 place-items-center rounded-2xl border border-white/10 bg-white/[0.05] text-fuchsia-200">
                    <Sparkles aria-hidden="true" className="size-7" />
                  </span>
                )}
                <span className={`product-shop-stock-badge absolute left-2.5 top-2.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${product.available ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-200" : "border-white/10 bg-black/30 text-white/50"}`}>
                  {product.available ? "In stock" : "Out of stock"}
                </span>
              </div>

              <div className={`product-shop-card-content flex flex-1 flex-col ${embedded ? "p-2.5 sm:p-3" : "p-4"}`}>
                <div className="product-shop-delivery mb-1.5 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-white/45 sm:mb-2 sm:gap-1.5 sm:text-[10px]">
                  {product.manualDelivery ? <Handshake aria-hidden="true" className="size-3.5 text-amber-200" /> : <Zap aria-hidden="true" className="size-3.5 text-sky-200" />}
                  {product.manualDelivery ? "Assisted delivery" : "Instant delivery"}
                </div>
                <h3 className={`line-clamp-2 font-bold leading-5 text-white ${embedded ? "min-h-10 text-xs sm:text-sm" : "min-h-12 text-sm leading-6"}`}>{product.name}</h3>
                {product.description ? (
                  <p className={`product-shop-description mt-1 line-clamp-2 whitespace-pre-line text-[10px] leading-4 text-white/50 ${embedded ? "line-clamp-1 sm:line-clamp-2" : "text-xs leading-5"}`}>{product.description}</p>
                ) : (
                  <p className={`product-shop-description mt-1 line-clamp-2 text-[10px] leading-4 text-white/50 ${embedded ? "line-clamp-1 sm:line-clamp-2" : "text-xs leading-5"}`}>Digital subscription or voucher.</p>
                )}

                <div className={`mt-auto ${embedded ? "pt-3" : "pt-5"}`}>
                  <div className={`mb-2 flex items-end justify-between ${embedded ? "gap-1" : "gap-2 sm:mb-3"}`}>
                    <p className={`product-shop-price font-extrabold tabular-nums ${embedded ? "text-base sm:text-lg" : "text-xl"}`}>${product.price.toFixed(2)}</p>
                    <p className="product-shop-stock text-right text-[9px] leading-3 text-white/40 sm:text-[10px]">{product.available ? `${product.stock} available` : "Currently unavailable"}</p>
                  </div>
                  {product.available ? (
                    <a href={product.botUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => openBotCheckout(event, product.botUrl)} className={`flex min-h-10 w-full items-center justify-center rounded-xl bg-gradient-to-r from-fuchsia-300 to-violet-300 font-extrabold text-[#251126] shadow-md shadow-fuchsia-950/20 transition hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-200 ${embedded ? "gap-1 px-1 text-[10px] sm:gap-2 sm:px-2 sm:text-xs" : "gap-2 px-4 text-sm"}`}>
                      Buy in Telegram <ArrowUpRight aria-hidden="true" className="size-4" />
                    </a>
                  ) : (
                    <div className="flex min-h-11 items-center justify-center rounded-xl border border-white/10 text-sm font-semibold text-white/40">Out of stock</div>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.03] p-10 text-center text-white">
          <p className="text-lg font-bold">{products.length ? "No matching products" : "No products available right now"}</p>
          {products.length ? (
            <>
              <p className="mt-1 text-sm text-white/50">Try another search or filter.</p>
              <button className="mt-4 text-sm font-semibold text-fuchsia-200 underline" type="button" onClick={() => { setQuery(""); setFilter("all"); setSort("featured"); setPage(0); }}>
                Clear filters
              </button>
            </>
          ) : null}
        </div>
      )}

      {embedded && pageCount > 1 ? (
        <nav aria-label="Product pages" className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
          <button
            type="button"
            onClick={() => setPage(Math.max(0, currentPage - 1))}
            disabled={currentPage === 0}
            className="min-h-11 rounded-xl border border-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span aria-live="polite" className="text-xs font-medium text-white/65">Page {currentPage + 1} of {pageCount}</span>
          <button
            type="button"
            onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
            disabled={currentPage + 1 >= pageCount}
            className="min-h-11 rounded-xl bg-fuchsia-300 px-4 text-sm font-bold text-[#251126] transition hover:bg-fuchsia-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </nav>
      ) : null}

      <aside className="product-shop-checkout mt-6 flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 text-white sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="product-shop-checkout-copy flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-300/10 text-emerald-200"><ShieldCheck aria-hidden="true" className="size-5" /></span>
          <div>
            <h2 className="product-shop-checkout-title text-sm font-bold">Secure checkout in Telegram</h2>
            <p className="product-shop-checkout-description mt-1 text-xs leading-5 text-white/50">Confirm the product and current availability with the shop bot before paying.</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/55"><Zap aria-hidden="true" className="size-3.5 text-sky-200" /> Instant <span className="text-white/25">·</span> <Handshake aria-hidden="true" className="size-3.5 text-amber-200" /> Assisted</span>
      </aside>
    </main>
  );
}
