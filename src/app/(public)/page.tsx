import { Suspense } from "react";
import { getClientGames } from "@/lib/services/gameService";
import { type PublicBanner } from "@/lib/services/bannerService";
import { PromotionalBanner } from "@/components/public/PromotionalBanner";
import { HomeCatalogue } from "@/components/public/HomeCatalogue";
import { HomeFeaturedPackages } from "@/components/public/HomeFeaturedPackages";
import { HomePlatforms } from "@/components/public/HomePlatforms";
import { CatalogueSkeleton, PlatformsSkeleton } from "@/components/public/HomeSkeletons";
import { Metadata } from "next";

// Cache at Vercel Edge with ISR (Incremental Static Regeneration).
// Fast sub-50ms response from CDN; regenerates in background every 60 seconds.
export const revalidate = 60;

export const metadata: Metadata = {
  title: {
    absolute: "Riel Topup",
  },
  description: "Riel Topup — Game top-up and social media services for Cambodia.",
};

const homepageBanners = [
  {
    id: "riel-welcome",
    title: "Welcome to Riel Topup",
    subtitle: "",
    badge: "",
    imageUrl: "/images/riel-welcome-banner.webp",
    targetUrl: "",
    ctaText: "",
    accentColor: "pink",
  },
  {
    id: "blue-eyes",
    title: "Blue lightning eyes",
    subtitle: "",
    badge: "",
    imageUrl: "/images/blue-eyes-banner.webp",
    targetUrl: "",
    ctaText: "",
    accentColor: "cyan",
  },
  {
    id: "riel-store-gold",
    title: "Riel Store",
    subtitle: "",
    badge: "",
    imageUrl: "/images/riel-store-gold-banner.webp",
    targetUrl: "",
    ctaText: "",
    accentColor: "gold",
  },
] satisfies PublicBanner[];

async function HomeGames() {
  const games = await getClientGames(undefined, undefined, { throwOnError: true }).catch(() => null);
  const catalogue = games || [];
  return (
    <HomeCatalogue
      games={catalogue}
      initialError={games === null ? "The game catalog is temporarily unavailable." : null}
      featuredContent={<HomeFeaturedPackages key="lucky-boxes" />}
    />
  );
}

export default function HomePage() {
  return (
    <div className="storefront-home storefront-container">
      {/* 1. Promotional Banner */}
      <div className="storefront-banner-wrap mb-3 sm:mb-4">
        <PromotionalBanner banners={homepageBanners} />
      </div>

      {/* 2. Games Section with Game Icons */}
      <Suspense fallback={<CatalogueSkeleton />}>
        <HomeGames />
      </Suspense>

      {/* 3. All Platforms (Social Media Growth) */}
      <Suspense fallback={<PlatformsSkeleton />}>
        <HomePlatforms />
      </Suspense>
    </div>
  );
}
