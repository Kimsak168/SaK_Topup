import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import {
  fetchLarastockProducts,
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
    const products = await fetchLarastockProducts();
    return NextResponse.json({
      success: true,
      products: products.map((product) => ({
        id: product.id,
        name: productDisplayName(product),
        description: product.desc_en || product.desc_ar || "",
        supplierCost: supplierProductPrice(product),
        sellingPrice: productPrice(product),
        hasOverride: typeof product.selling_price === "number",
        stock: formatStock(product),
        available: isProductInStock(product),
        manualDelivery: product.is_manual,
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
    if (!productId || productId.length > 200) {
      return NextResponse.json({ success: false, error: "Invalid product ID." }, { status: 400 });
    }

    await connectDB();
    if (sellingPrice === null) {
      await LarastockPriceOverride.deleteOne({ _id: productId });
      return NextResponse.json({ success: true, reset: true });
    }
    if (typeof sellingPrice !== "number" || !Number.isFinite(sellingPrice) || sellingPrice <= 0 || sellingPrice > 1_000_000) {
      return NextResponse.json({ success: false, error: "Enter a customer price above zero." }, { status: 400 });
    }

    await LarastockPriceOverride.findOneAndUpdate(
      { _id: productId },
      { $set: { sellingPrice: Math.round(sellingPrice * 100) / 100 } },
      { upsert: true, new: true, runValidators: true }
    );
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[Admin products] Price update failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ success: false, error: "Could not save this product price." }, { status: 500 });
  }
}
