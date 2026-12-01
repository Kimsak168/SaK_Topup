import { connection } from "next/server";
import { ProductMiniShop } from "@/components/public/ProductMiniShop";
import { cleanProductDescription } from "@/lib/productDescription";
import { fetchLarastockProducts, formatStock, isProductInStock, productDisplayName, productPrice, type LarastockProduct } from "@/lib/larastock";

export const metadata = {
  title: "Digital Shop | Asura Store",
  description: "Shop live digital products and vouchers from Asura Store.",
};

const TELEGRAM_BOT_URL = "https://t.me/SakSuuuAdminBot";

export default async function ProductsPage() {
  await connection();
  let products: LarastockProduct[] = [];
  try {
    products = await fetchLarastockProducts();
  } catch (error) {
    console.error("[Products] Could not load the live catalogue:", error instanceof Error ? error.message : "Unknown error");
    return (
      <main className="storefront-container storefront-catalogue-page">
        <section className="rounded-3xl border border-border bg-card p-8 text-center text-card-foreground">
          <p className="storefront-eyebrow">ASURA DIGITAL SHOP</p>
          <h1 className="text-2xl font-extrabold">Shop temporarily unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">We could not load the live catalogue. Please try again shortly.</p>
          <a className="mt-5 inline-flex rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground" href={TELEGRAM_BOT_URL}>
            Open Telegram bot
          </a>
        </section>
      </main>
    );
  }

  const shopProducts = products.map((product) => {
    const startPayload = Buffer.from(product.id, "utf8").toString("base64url");
    const botUrl = startPayload.length <= 56
      ? `${TELEGRAM_BOT_URL}?start=product_${startPayload}`
      : TELEGRAM_BOT_URL;

    return {
      id: product.id,
      name: productDisplayName(product),
      description: cleanProductDescription(product.desc_en || product.desc_ar || ""),
      price: productPrice(product),
      stock: formatStock(product),
      available: isProductInStock(product),
      manualDelivery: product.is_manual,
      imageUrl: product.imageUrl || "",
      botUrl,
    };
  });

  return <ProductMiniShop products={shopProducts} />;
}
