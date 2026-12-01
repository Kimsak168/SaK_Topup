"use client";

import { type MouseEvent, useMemo, useState } from "react";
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

  return (
    <main className={embedded
      ? "mx-auto min-h-[100dvh] w-full max-w-7xl px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 text-white sm:px-5 sm:pt-5"
      : "storefront-container storefront-catalogue-page"}>
      <section className="relative isolate mb-7 overflow-hidden rounded-[28px] border border-white/10 bg-[#190D1B] px-5 py-6 text-white shadow-2xl shadow-fuchsia-950/20 sm:px-8 sm:py-9">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-28 -z-10 h-80 w-80 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-36 left-1/3 -z-10 h-72 w-72 rounded-full bg-violet-500/15 blur-3xl" />
        <div className="relative">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[10px] font-bold tracking-[0.17em] text-fuchsia-200">
              <Sparkles aria-hidden="true" className="size-3.5" /> DIGITAL PRODUCTS
            </p>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-white/65">
              <PackageCheck aria-hidden="true" className="size-4 text-emerald-300" /> Live catalogue
            </span>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-5">
            <div className="max-w-2xl">
              <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl">Your digital shop</h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-white/65 sm:text-base">
                Browse subscriptions, vouchers, and digital tools. Pick a product and finish checkout securely in Telegram.
              </p>
            </div>
            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3">
              <span className="grid size-10 place-items-center rounded-xl bg-fuchsia-400/15 text-fuchsia-200">
                <PackageCheck aria-hidden="true" className="size-5" />
              </span>
              <span>
                <span className="block text-xl font-extrabold tabular-nums">{products.length}</span>
                <span className="block text-[11px] text-white/55">products listed</span>
              </span>
            </div>
          </div>

          <label className="mt-6 flex h-12 max-w-2xl items-center gap-3 rounded-2xl border border-white/10 bg-black/25 px-4 transition focus-within:border-fuchsia-300/60 focus-within:ring-2 focus-within:ring-fuchsia-300/20">
            <Search aria-hidden="true" className="size-[18px] shrink-0 text-fuchsia-200" />
            <span className="sr-only">Search products</span>
            <input
              className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search subscriptions, vouchers, and more"
            />
            <kbd className="hidden rounded-md border border-white/10 px-1.5 py-0.5 text-[10px] text-white/40 sm:inline">⌕</kbd>
          </label>

          <div className="mt-4 flex flex-wrap gap-2" aria-label="Filter products">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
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
        <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-amber-300/20 bg-amber-300/[0.08] px-4 py-3 text-sm text-amber-100">
          <PackageCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p>Showing the latest saved catalogue while the supplier is unavailable. Stock and prices are confirmed in Telegram.</p>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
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
            onChange={(event) => setSort(event.target.value as Sort)}
            aria-label="Sort products"
          >
            <option value="featured">Featured</option>
            <option value="price-low">Price: low to high</option>
            <option value="price-high">Price: high to low</option>
          </select>
        </label>
      </div>

      <p className="mb-4 text-xs text-white/45">Showing {filteredProducts.length} of {products.length} products</p>

      {filteredProducts.length ? (
        <ul className="grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredProducts.map((product) => (
            <li key={product.id} className="group flex min-h-[365px] flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#1A111C] text-white shadow-lg shadow-black/10 transition duration-200 hover:-translate-y-1 hover:border-fuchsia-300/30 hover:shadow-xl hover:shadow-fuchsia-950/20">
              <div className="relative m-3 mb-0 grid h-40 place-items-center overflow-hidden rounded-xl border border-white/[0.06] bg-gradient-to-br from-[#281A2B] to-[#151018]">
                {product.imageUrl ? (
                  <Image src={product.imageUrl} alt={product.name} width={640} height={360} unoptimized className="h-full w-full object-contain p-2 transition duration-300 group-hover:scale-[1.04]" />
                ) : (
                  <span className="grid size-14 place-items-center rounded-2xl border border-white/10 bg-white/[0.05] text-fuchsia-200">
                    <Sparkles aria-hidden="true" className="size-7" />
                  </span>
                )}
                <span className={`absolute left-2.5 top-2.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${product.available ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-200" : "border-white/10 bg-black/30 text-white/50"}`}>
                  {product.available ? "In stock" : "Out of stock"}
                </span>
              </div>

              <div className="flex flex-1 flex-col p-4">
                <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-white/45">
                  {product.manualDelivery ? <Handshake aria-hidden="true" className="size-3.5 text-amber-200" /> : <Zap aria-hidden="true" className="size-3.5 text-sky-200" />}
                  {product.manualDelivery ? "Assisted delivery" : "Instant delivery"}
                </div>
                <h3 className="line-clamp-2 min-h-12 text-sm font-bold leading-6 text-white">{product.name}</h3>
                {product.description ? (
                  <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-xs leading-5 text-white/50">{product.description}</p>
                ) : (
                  <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-white/50">Digital subscription or voucher.</p>
                )}

                <div className="mt-auto pt-5">
                  <div className="mb-3 flex items-end justify-between gap-2">
                    <p className="text-xl font-extrabold tabular-nums">${product.price.toFixed(2)}</p>
                    <p className="text-right text-[10px] text-white/40">{product.available ? `${product.stock} available` : "Currently unavailable"}</p>
                  </div>
                  {product.available ? (
                    <a href={product.botUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => openBotCheckout(event, product.botUrl)} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-400 to-violet-400 px-4 text-sm font-extrabold text-[#251126] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-200">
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
              <button className="mt-4 text-sm font-semibold text-fuchsia-200 underline" type="button" onClick={() => { setQuery(""); setFilter("all"); setSort("featured"); }}>
                Clear filters
              </button>
            </>
          ) : null}
        </div>
      )}

      <aside className="mt-6 flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 text-white sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-300/10 text-emerald-200"><ShieldCheck aria-hidden="true" className="size-5" /></span>
          <div>
            <h2 className="text-sm font-bold">Secure checkout in Telegram</h2>
            <p className="mt-1 text-xs leading-5 text-white/50">Confirm the product and current availability with the shop bot before paying.</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/55"><Zap aria-hidden="true" className="size-3.5 text-sky-200" /> Instant <span className="text-white/25">·</span> <Handshake aria-hidden="true" className="size-3.5 text-amber-200" /> Assisted</span>
      </aside>
    </main>
  );
}
