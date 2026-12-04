import { connection } from "next/server";
import { ProductMiniShop } from "@/components/public/ProductMiniShop";
import { loadLarastockShopProducts, TELEGRAM_BOT_URL } from "@/lib/productStorefront";

export const metadata = {
  title: "Digital Shop | Riel Topup",
  description: "Shop live digital products and vouchers from Riel Topup.",
};

export default async function ProductsPage() {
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
