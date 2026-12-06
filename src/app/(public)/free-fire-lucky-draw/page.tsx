import type { Metadata } from "next";
import { FreeFireDraw } from "@/components/public/FreeFireDraw";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Free Fire Free Lucky Draw | Riel Topup",
  description: "Enter Riel Topup's Free Fire promotional draw at no cost. No purchase is required.",
};

export default function FreeFireLuckyDrawPage() {
  return <FreeFireDraw />;
}
