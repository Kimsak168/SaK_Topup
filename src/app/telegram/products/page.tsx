import { connection } from "next/server";
import { ProductMiniShop } from "@/components/public/ProductMiniShop";
import { loadLarastockShopProducts, TELEGRAM_BOT_URL } from "@/lib/productStorefront";

export const metadata = {
  title: "Products | Riel Topup",
  description: "Browse and buy digital products from Riel Topup in Telegram.",
};

export default async function TelegramProductsPage() {
  await connection();

  const shop = await loadLarastockShopProducts().catch((error) => {
    console.error("[Telegram Products] Could not load the live catalogue:", error instanceof Error ? error.message : "Unknown error");
    return null;
  });

  if (!shop) {
    return (
      <main className="mx-auto flex min-h-[100dvh] w-full max-w-xl items-center px-5 py-8 text-white">
        <section className="w-full rounded-3xl border border-white/10 bg-[#190D1B] p-7 text-center shadow-2xl shadow-fuchsia-950/20">
          <p className="mb-3 text-[10px] font-bold tracking-[0.17em] text-fuchsia-200">RIEL TOPUP DIGITAL SHOP</p>
          <h1 className="text-2xl font-extrabold">Products are temporarily unavailable</h1>
          <p className="mt-2 text-sm leading-6 text-white/60">Please try again shortly. You can also continue in the shop bot.</p>
          <a className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-fuchsia-300 px-5 text-sm font-bold text-[#251126]" href={TELEGRAM_BOT_URL}>
            Open Telegram bot
          </a>
        </section>
      </main>
    );
  }

  return <ProductMiniShop products={shop.products} catalogueStale={shop.catalogueStale} embedded />;
}
