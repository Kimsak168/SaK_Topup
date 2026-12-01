import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import {
  fetchLarastockCatalogue,
  formatStock,
  isProductInStock,
  productDisplayName,
  productPrice,
  supplierProductPrice,
} from "@/lib/larastock";
import { LarastockPriceOverride } from "@/models/LarastockPriceOverride";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAdminAuth(request);
  if (!auth.authorized) return auth.response;

  try {
    const catalogue = await fetchLarastockCatalogue();
    return NextResponse.json({
      success: true,
      catalogueStale: catalogue.stale,
      catalogueFetchedAt: catalogue.fetchedAt,
      defaultMarginPercent: catalogue.defaultMarginPercent,
      products: catalogue.products.map((product) => ({
        id: product.id,
        name: productDisplayName(product),
        description: product.desc_en || product.desc_ar || "",
        supplierCost: supplierProductPrice(product),
        sellingPrice: productPrice(product),
        hasOverride: product.has_price_override === true,
        stock: formatStock(product),
        available: isProductInStock(product),
        manualDelivery: product.is_manual,
        imageUrl: product.imageUrl || "",
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[Admin products] Catalogue request failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json(
      { success: false, error: "Could not load LaraStock products. Check the supplier catalogue connection." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdminAuth(request);
  if (!auth.authorized) return auth.response;

  try {
    const body = await request.json();
    const productId = typeof body.productId === "string" ? body.productId.trim() : "";
    const sellingPrice = body.sellingPrice;
    const hasSellingPrice = Object.prototype.hasOwnProperty.call(body, "sellingPrice");
    const hasImageUrl = Object.prototype.hasOwnProperty.call(body, "imageUrl");
    if (!productId || productId.length > 200) {
      return NextResponse.json({ success: false, error: "Invalid product ID." }, { status: 400 });
    }
    if (!hasSellingPrice && !hasImageUrl) {
      return NextResponse.json({ success: false, error: "No product changes were provided." }, { status: 400 });
    }

    let imageUrl: string | undefined;
    if (hasImageUrl) {
      if (typeof body.imageUrl !== "string" || body.imageUrl.trim().length > 2048) {
        return NextResponse.json({ success: false, error: "Enter a valid HTTPS image URL." }, { status: 400 });
      }
      imageUrl = body.imageUrl.trim();
      if (imageUrl) {
        try {
          const parsed = new URL(imageUrl);
          if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) throw new Error("Invalid image URL");
        } catch {
          return NextResponse.json({ success: false, error: "Product image URLs must use HTTPS." }, { status: 400 });
        }
      }
    }

    if (hasSellingPrice && sellingPrice !== null && (typeof sellingPrice !== "number" || !Number.isFinite(sellingPrice) || sellingPrice <= 0 || sellingPrice > 1_000_000)) {
      return NextResponse.json({ success: false, error: "Enter a customer price above zero." }, { status: 400 });
    }

    const update: Record<string, unknown> = {};
    const unset: Record<string, ""> = {};
    if (hasSellingPrice) {
      if (sellingPrice === null) unset.sellingPrice = "";
      else update.sellingPrice = Math.round(sellingPrice * 100) / 100;
    }
    if (hasImageUrl) {
      if (imageUrl) update.imageUrl = imageUrl;
      else unset.imageUrl = "";
    }

    await connectDB();
    await LarastockPriceOverride.findOneAndUpdate(
      { _id: productId },
      { ...(Object.keys(update).length ? { $set: update } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { upsert: true, new: true, runValidators: true }
    );
    return NextResponse.json({ success: true, imageUrl, reset: sellingPrice === null });
  } catch (error) {
    console.error("[Admin products] Price update failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ success: false, error: "Could not save this product price." }, { status: 500 });
  }
}
