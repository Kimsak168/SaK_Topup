import { Suspense } from "react";
import { getClientGames } from "@/lib/services/gameService";
import { getPublicBanners, type PublicBanner } from "@/lib/services/bannerService";
import { PromotionalBanner } from "@/components/public/PromotionalBanner";
import { HomeCatalogue } from "@/components/public/HomeCatalogue";
import { HomeFeaturedPackages } from "@/components/public/HomeFeaturedPackages";
import { HomePlatforms } from "@/components/public/HomePlatforms";
import { BannerSkeleton, CatalogueSkeleton, PlatformsSkeleton } from "@/components/public/HomeSkeletons";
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

const pubgBannerImage = "/images/pubgm-banner.webp";
const previousPubgBannerImage = "https://9bzwjnv1fayr5odz.public.blob.vercel-storage.com/banners/banner-6b12fd1e1c9a0ebbec6fc16-395q5oqpwnh.webp";

const previousHomepageBanners = [
  {
    id: "6b12fcc41c9a0ebbec6fc15e",
    title: "Free fire",
    subtitle: "",
    badge: "",
    targetUrl: "/game",
    ctaText: "",
    accentColor: "green",
    imageUrl: "/images/freefire.webp"
  },
  {
    id: "6b12fcdc1c9a0ebbec6fc160",
    title: "Mobile",
    subtitle: "",
    badge: "",
    targetUrl: "/game",
    ctaText: "",
    accentColor: "green",
    imageUrl: "/images/mlbb.webp"
  },
  {
    id: "6b12fd1e1c9a0ebbec6fc164",
    title: "Pubg",
    subtitle: "",
    badge: "",
    targetUrl: "/game",
    ctaText: "",
    accentColor: "green",
    imageUrl: pubgBannerImage
  }
] satisfies PublicBanner[];

const bundledBannerImages = new Map([
  ["https://9bzwjnv1fayr5odz.public.blob.vercel-storage.com/banners/banner-6b12fcc41c9a0ebbec6fc15-sgyx3c89jv.webp", previousHomepageBanners[0].imageUrl],
  ["https://9bzwjnv1fayr5odz.public.blob.vercel-storage.com/banners/12257984_4945797-ka5y18tn2zc.png", previousHomepageBanners[0].imageUrl],
  ["https://9bzwjnv1fayr5odz.public.blob.vercel-storage.com/banners/banner-6b12fcdc1c9a0ebbec6fc16-iws9sv4en9g.webp", previousHomepageBanners[1].imageUrl],
  [previousPubgBannerImage, pubgBannerImage],
]);

async function HomeBanners() {
  const banners = await getPublicBanners().catch(() => previousHomepageBanners);
  const homepageBanners = banners.map((banner) => ({
    ...banner,
    imageUrl: bundledBannerImages.get(banner.imageUrl) ?? banner.imageUrl,
  }));
  return <PromotionalBanner banners={homepageBanners} />;
}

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
        <Suspense fallback={<BannerSkeleton />}>
          <HomeBanners />
        </Suspense>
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
