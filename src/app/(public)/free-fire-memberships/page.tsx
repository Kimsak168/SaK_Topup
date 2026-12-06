import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GameTopUpClient } from "@/components/public/GameTopUpClient";
import { getGameBySupplierAndCode, getNormalizedPackages } from "@/lib/services/gameService";
import type { ClientPackage } from "@/types/game";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Free Fire Memberships | Riel Topup",
  description: "Choose a Free Fire Weekly, Weekly Lite, Monthly, or 3 in 1 membership and pay securely.",
};

const MEMBERSHIPS = [
  { key: "weekly", label: "Weekly", image: "/images/packages/freefire-weekly-transparent.webp", match: (name: string) => /^weekly(?: membership)?$/i.test(name.trim()) },
  { key: "weekly-lite", label: "Weekly Lite", image: "/images/packages/freefire-weekly-transparent.webp", match: (name: string) => /^weekly lite$/i.test(name.trim()) },
  { key: "monthly", label: "Monthly", image: "/images/packages/freefire-monthly-transparent.webp", match: (name: string) => /^monthly(?: membership)?$/i.test(name.trim()) },
  { key: "3-in-1", label: "3 in 1", image: "/images/packages/freefire-monthly-transparent.webp", match: (name: string) => /^3\s*in\s*1$/i.test(name.trim()) },
] as const;

export default async function FreeFireMembershipsPage() {
  const [gameResult, catalogue] = await Promise.all([
    getGameBySupplierAndCode("webbuilder", "freefire_khsgmy"),
    getNormalizedPackages("webbuilder", "freefire_khsgmy"),
  ]);
  if (!gameResult?.game) notFound();

  const packages: ClientPackage[] = MEMBERSHIPS.map((membership) => {
    const actual = catalogue.find((pkg) => membership.match(pkg.name) && !/[×x]\s*\d+/i.test(pkg.name));
    if (actual) return actual;
    return {
      id: `unconfigured-${membership.key}`,
      supplierProductCode: "",
      name: membership.label,
      diamondsOrPoints: membership.label,
      sellingPrice: null,
      originalPrice: null,
      currency: "USD",
      isFeatured: false,
      isAvailable: false,
      isOutOfStock: false,
      category: "special",
      customImage: membership.image,
    };
  });

  const game = {
    ...gameResult.game,
    name: "Free Fire Membership Shop",
    userIdLabel: "Free Fire Player ID",
    description: "Choose a membership, verify your Free Fire account, and pay with KHQR.",
  };

  return (
    <main className="storefront-container mx-auto max-w-7xl px-3 py-5 sm:px-6 sm:py-8">
      <div className="mx-auto mb-4 max-w-3xl text-center">
        <p className="text-xs font-extrabold uppercase tracking-[.16em] text-emerald-600">Free Fire · Direct delivery</p>
        <h1 className="mt-2 text-2xl font-black tracking-tight text-[#332733] sm:text-4xl">Choose your membership</h1>
        <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-[#705B68]">
          Prices come from the live product catalogue. Verify your Player ID before checkout; never enter your game password.
        </p>
      </div>
      <GameTopUpClient key="free-fire-memberships" game={game} initialPackages={packages} />
    </main>
  );
}
