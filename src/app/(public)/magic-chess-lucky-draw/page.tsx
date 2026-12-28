import type { Metadata } from "next";
import { FreeFireDraw } from "@/components/public/FreeFireDraw";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Magic Chess: Go Go Lucky Draw",
  description: "Verify your Magic Chess: Go Go account, pay with ABA KHQR and open your Lucky Box.",
};

export default function MagicChessLuckyDrawPage() {
  return <FreeFireDraw paidCheckout game="magic-chess" />;
}
