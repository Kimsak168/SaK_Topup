import { Suspense } from "react";
import { connection } from "next/server";
import { ProductMiniShop } from "@/components/public/ProductMiniShop";
import { loadLarastockShopProducts, TELEGRAM_BOT_URL } from "@/lib/productStorefront";

export const metadata = {
  title: "Digital Shop | Riel Topup",
  description: "Shop live digital products and vouchers from Riel Topup.",
};

function ProductsLoading() {
  return (
    <main className="storefront-container storefront-catalogue-page">
      <div className="storefront-page-heading">
        <p className="storefront-eyebrow">RIEL TOPUP DIGITAL SHOP</p>
        <h1>Digital products</h1>
        <p>Browse vouchers and digital goods from Riel Topup.</p>
      </div>
      <div role="status" aria-label="Loading digital products" className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} aria-hidden="true" className="h-56 rounded-2xl border border-border bg-card motion-safe:animate-pulse" />
        ))}
      </div>
    </main>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<ProductsLoading />}>
      <ProductsContent />
    </Suspense>
  );
}

async function ProductsContent() {
  await connection();
  const shop = await loadLarastockShopProducts().catch((error) => {
    console.error("[Products] Could not load the live catalogue:", error instanceof Error ? error.message : "Unknown error");
    return null;
  });

  if (!shop) {
    return (
      <main className="storefront-container storefront-catalogue-page">
        <section className="rounded-3xl border border-border bg-card p-8 text-center text-card-foreground">
          <p className="storefront-eyebrow">RIEL TOPUP DIGITAL SHOP</p>
          <h1 className="text-2xl font-extrabold">Shop temporarily unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">We could not load the live catalogue. Please try again shortly.</p>
          <a className="mt-5 inline-flex rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground" href={TELEGRAM_BOT_URL}>
            Open Telegram bot
          </a>
        </section>
      </main>
    );
  }

  return <ProductMiniShop products={shop.products} catalogueStale={shop.catalogueStale} />;
}
