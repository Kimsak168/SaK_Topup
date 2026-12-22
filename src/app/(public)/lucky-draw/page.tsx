import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { FreeFireDraw } from "@/components/public/FreeFireDraw";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Lucky Draw | Riel Topup",
  description: "Choose a Lucky Box, verify your game account, pay with ABA KHQR and reveal your reward.",
};

type DrawCategory = "free-fire" | "mobile-legends" | "vip";

export default async function LuckyDrawPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const query = await searchParams;
  const rawCategory = Array.isArray(query.category) ? query.category[0] : query.category;
  if (rawCategory === "robux" || rawCategory === "robux-vip") redirect("/");
  const category: DrawCategory =
    rawCategory === "mobile-legends" ||
    rawCategory === "vip"
      ? rawCategory
      : "free-fire";

  if (category === "free-fire") return <FreeFireDraw key="standard" paidCheckout />;
  if (category === "mobile-legends") return <FreeFireDraw key="mlbb" paidCheckout game="mobile-legends" />;
  return <FreeFireDraw key="vip" boxType="vip" paidCheckout />;
}
