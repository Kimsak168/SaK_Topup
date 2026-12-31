import type { Metadata } from "next";
import { FreeFireDraw } from "@/components/public/FreeFireDraw";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Lucky Draw",
  description: "Choose a Lucky Box, verify your game account, pay with ABA KHQR and reveal your reward.",
};

type DrawCategory = "free-fire" | "mobile-legends" | "magic-chess" | "vip" | "lite";

export default async function LuckyDrawPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[]; resume?: string }>;
}) {
  const query = await searchParams;
  const rawCategory = Array.isArray(query.category) ? query.category[0] : query.category;
  const category: DrawCategory =
    rawCategory === "mobile-legends" ||
    rawCategory === "magic-chess" ||
    rawCategory === "lite" || rawCategory === "vip"
      ? rawCategory
      : "free-fire";

  if (query.resume !== undefined) {
    const order = typeof query.resume === "string" ? query.resume.toUpperCase() : "";
    if (/^RIEL-(ML|MC)-[A-F0-9]{8}$/.test(order)) {
      return <FreeFireDraw key={order} paidCheckout game={order.startsWith("RIEL-ML-") ? "mobile-legends" : "magic-chess"} resumeOrder={order} />;
    }
    if (!/^RIEL-(FF|VIP|LITE)-[A-F0-9]{8}$/.test(order) && !/^(FFBOX|VIPBOX)-[A-F0-9-]{36}$/.test(order)) {
      return <p role="alert">Invalid receipt link. Please check your order number.</p>;
    }
    const vip = /^(RIEL-VIP-|VIPBOX-)/.test(order);
    const receipt = order.startsWith("RIEL-") ? order : order.slice(0, order.indexOf("-") + 1) + order.slice(order.indexOf("-") + 1).toLowerCase();
    return <FreeFireDraw key={order} paidCheckout boxType={vip ? "vip" : order.startsWith("RIEL-LITE-") ? "lite" : "standard"} resumeOrder={receipt} />;
  }
  if (category === "free-fire") return <FreeFireDraw key="standard" paidCheckout />;
  if (category === "mobile-legends") return <FreeFireDraw key="mlbb" paidCheckout game="mobile-legends" />;
  if (category === "magic-chess") return <FreeFireDraw key="magic-chess" paidCheckout game="magic-chess" />;
  return <FreeFireDraw key={category} boxType={category} paidCheckout />;
}
