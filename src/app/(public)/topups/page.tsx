import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { cleanProductDescription } from "@/lib/productDescription";
import { fetchLarastockProducts, formatStock, isProductInStock, productDisplayName, productPrice } from "@/lib/larastock";
import { getClientGames, getNormalizedPackages } from "@/lib/services/gameService";

const PAGE_SIZE = 24;

export const metadata = {
  title: "Game Top-Up Packages | Riel Topup",
  description: "Browse available game top-up packages and continue to secure checkout.",
};

function TopupsLoading() {
  return (
    <main className="storefront-container storefront-catalogue-page">
      <div className="storefront-page-heading">
        <p className="storefront-eyebrow">Live game catalogue</p>
        <h1>Game top-up packages</h1>
        <p>Choose a package to continue to the game page and complete checkout.</p>
      </div>
      <div role="status" aria-label="Loading top-up packages" className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: PAGE_SIZE }, (_, index) => (
          <div key={index} aria-hidden="true" className="h-24 rounded-xl border border-border bg-card motion-safe:animate-pulse" />
        ))}
      </div>
    </main>
  );
}

export default function TopupsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  return (
    <Suspense fallback={<TopupsLoading />}>
      <TopupsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function TopupsContent({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await connection();
  const [{ page: pageParam }, games, digitalProducts] = await Promise.all([
    searchParams,
    getClientGames(undefined, undefined, { throwOnError: true }).catch(() => []),
    fetchLarastockProducts().catch(() => []),
  ]);
  const groups = await Promise.all(games
    .filter((game) => game.checkoutSupported !== false)
    .map(async (game) => ({
      game,
      packages: (await getNormalizedPackages(game.supplier, game.code))
        .filter((pkg) => pkg.isAvailable && typeof pkg.sellingPrice === "number" && pkg.sellingPrice > 0),
    })));
  const products = groups.flatMap(({ game, packages }) => packages.map((pkg) => ({ game, pkg })));
  const totalPages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  const requestedPage = Number.parseInt(pageParam || "1", 10);
  const page = Number.isFinite(requestedPage) ? Math.min(Math.max(requestedPage, 1), totalPages) : 1;
  const visibleProducts = products.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const telegramBotUrl = "https://t.me/SakSuuuAdminBot";

  return (
    <main className="storefront-container storefront-catalogue-page">
      <div className="storefront-page-heading">
        <p className="storefront-eyebrow">Live game catalogue</p>
        <h1>Game top-up packages</h1>
        <p>Choose a package to continue to the game page and complete checkout.</p>
      </div>

      {visibleProducts.length ? (
        <>
          <p className="mt-5 text-sm text-muted-foreground">
            {products.length} available packages · Page {page} of {totalPages}
          </p>
          <ul className="mt-4 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {visibleProducts.map(({ game, pkg }) => (
              <li key={`${game.supplier}:${game.code}:${pkg.id}`}>
                <Link
                  href={`${game.path}?package=${encodeURIComponent(pkg.id)}`}
                  className="flex h-full min-h-24 flex-col justify-between rounded-xl border border-border bg-card p-4 text-card-foreground transition-colors hover:border-primary/60 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="text-xs font-medium text-muted-foreground">{game.name}</span>
                  <span className="mt-2 flex items-end justify-between gap-3">
                    <span className="font-semibold">{pkg.diamondsOrPoints || pkg.name}</span>
                    <span className="shrink-0 font-bold">${pkg.sellingPrice!.toFixed(2)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <nav className="mt-6 flex items-center justify-center gap-3" aria-label="Top-up package pages">
              {page > 1 ? (
                <Link className="rounded-lg border border-border px-4 py-2" href={`/topups?page=${page - 1}`} rel="prev">
                  Previous
                </Link>
              ) : <span />}
              {page < totalPages ? (
                <Link className="rounded-lg border border-border px-4 py-2" href={`/topups?page=${page + 1}`} rel="next">
                  Next
                </Link>
              ) : <span />}
            </nav>
          )}
        </>
      ) : (
        <div className="mt-6 rounded-xl border border-border bg-card p-6 text-card-foreground">
          <p>Top-up packages are temporarily unavailable.</p>
          <Link className="mt-3 inline-block font-semibold text-primary underline" href="/games">
            Browse games
          </Link>
        </div>
      )}

      {digitalProducts.length > 0 && (
        <section className="mt-10" aria-labelledby="digital-products-heading">
          <div className="storefront-catalogue-heading">
            <div>
              <p className="storefront-eyebrow">More from Riel Topup</p>
              <h2 id="digital-products-heading">Digital products</h2>
              <p>Browse vouchers and other products, then complete your order in Telegram.</p>
            </div>
            <span className="storefront-game-count">{digitalProducts.length} products</span>
          </div>
          <ul className="mt-4 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {digitalProducts.map((product) => {
              const startPayload = Buffer.from(product.id, "utf8").toString("base64url");
              const botUrl = startPayload.length <= 56
                ? `${telegramBotUrl}?start=product_${startPayload}`
                : telegramBotUrl;
              const available = isProductInStock(product);

              return (
                <li key={product.id} className="flex min-h-52 flex-col rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="line-clamp-2 font-bold">{productDisplayName(product)}</h3>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${available ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground"}`}>
                      {available ? "In stock" : "Out of stock"}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-muted-foreground">
                    {cleanProductDescription(product.desc_en || product.desc_ar || "") || "Digital product from Riel Topup."}
                  </p>
                  <div className="mt-auto pt-5">
                    <div className="mb-3 flex items-end justify-between gap-2">
                      <span className="text-xl font-extrabold">${productPrice(product).toFixed(2)}</span>
                      <span className="text-right text-xs text-muted-foreground">{available ? `${formatStock(product)} available` : "Currently unavailable"}</span>
                    </div>
                    {available ? (
                      <a href={botUrl} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground">
                        Buy in Telegram
                      </a>
                    ) : (
                      <div className="flex min-h-11 items-center justify-center rounded-xl border border-border text-sm font-semibold text-muted-foreground">
                        Out of stock
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}
