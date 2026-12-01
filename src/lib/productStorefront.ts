import type { ProductMiniShopItem } from "@/components/public/ProductMiniShop";
import { cleanProductDescription } from "@/lib/productDescription";
import {
  fetchLarastockCatalogue,
  formatStock,
  isProductInStock,
  productDisplayName,
  productPrice,
} from "@/lib/larastock";

export const TELEGRAM_BOT_URL = "https://t.me/SakSuuuAdminBot";

export async function loadLarastockShopProducts(): Promise<{
  products: ProductMiniShopItem[];
  catalogueStale: boolean;
}> {
  const catalogue = await fetchLarastockCatalogue();
  const products = catalogue.products.map((product) => {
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

  return { products, catalogueStale: catalogue.stale };
}
